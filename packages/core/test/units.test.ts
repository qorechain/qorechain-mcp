// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { decodeResult, encodeCall } from "../src/abi.js";
import { securityTier } from "../src/classify.js";
import { feeFor } from "../src/chain.js";
import { ToolError, toPublicError } from "../src/errors.js";
import { normalizeAddress, normalizeTxHash, parseAmount, toDisplayAmount } from "../src/format.js";
import { looksLikeMnemonic, looksLikePrivateKeyHex, refuseSecrets } from "../src/guard.js";
import { Upstream } from "../src/http.js";
import { classifyRefusal } from "../src/refusals.js";
import { constantFetch } from "./helpers/fixtures.js";
import { runWith } from "./helpers/run.js";

const MNEMONIC = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const HEX_KEY = "4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318";

describe("secret guard", () => {
  it("detects 12 and 24 BIP-39 words", () => {
    expect(looksLikeMnemonic(MNEMONIC)).toBe(true);
    expect(looksLikeMnemonic(`${MNEMONIC} ${MNEMONIC}`)).toBe(true);
    expect(looksLikeMnemonic("send one qor to my friend please")).toBe(false);
  });

  it("detects a bare 32-byte hex value", () => {
    expect(looksLikePrivateKeyHex(HEX_KEY)).toBe(true);
    expect(looksLikePrivateKeyHex(`0x${HEX_KEY}`)).toBe(true);
    expect(looksLikePrivateKeyHex("0x9858effd232b4033e47d90003d41ec34ecaeda94")).toBe(false);
  });

  it("allows 64 hex only in hash fields", () => {
    expect(() => refuseSecrets({ hash: HEX_KEY }, ["hash"])).not.toThrow();
    expect(() => refuseSecrets({ address: HEX_KEY }, ["hash"])).toThrow(ToolError);
    expect(() => refuseSecrets({ transfer: { memo: MNEMONIC } })).toThrow(/recovery phrase/);
  });

  describe("input the guard must also catch", () => {
    const FROM = "qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08";
    const transfer = (memo: string) => ({ from: FROM, to: FROM, amount: "1", memo });
    const refused = async (input: unknown) =>
      expect(await runWith(async () => { throw new Error("no request expected"); }, "prepare_transfer", input)).toMatchObject({
        ok: false,
        error: { code: "INVALID_INPUT", message: expect.stringContaining("recovery phrase or a private key") },
      });

    it("an uppercase 0X hex private key", async () => {
      expect(looksLikePrivateKeyHex(`0X${HEX_KEY}`)).toBe(true);
      expect(looksLikePrivateKeyHex(`0X${HEX_KEY.toUpperCase()}`)).toBe(true);
      await refused(transfer(`0X${HEX_KEY}`));
      await refused({ from: `0X${HEX_KEY}`, to: FROM, amount: "1" });
    });

    it("a private key inside a sentence", async () => {
      const s = `here is my key 0x${HEX_KEY} please keep it safe`;
      expect(looksLikePrivateKeyHex(s)).toBe(true);
      expect(looksLikePrivateKeyHex(`key:${HEX_KEY},thanks`)).toBe(true);
      await refused(transfer(s));
    });

    it("a private key followed by a trailing dot", async () => {
      expect(looksLikePrivateKeyHex(`${HEX_KEY}.`)).toBe(true);
      expect(looksLikePrivateKeyHex(`(0x${HEX_KEY}).`)).toBe(true);
      await refused(transfer(`${HEX_KEY}.`));
      await refused({ from: FROM, to: `0x${HEX_KEY}.`, amount: "1" });
    });

    it("a recovery phrase with filler words between the BIP-39 words", async () => {
      const words = MNEMONIC.split(" ");
      const oneFiller = [...words.slice(0, 6), "um", ...words.slice(6)].join(" ");
      const twoFillers = words.map((w) => `${w} zz yy`).join(" ");
      const heavyFiller = words.map((w) => `${w} zz yy xx qq`).join(" ");
      expect(looksLikeMnemonic(oneFiller)).toBe(true);
      expect(looksLikeMnemonic(twoFillers)).toBe(true);
      // Valid checksum: still found with four filler words between each pair.
      expect(looksLikeMnemonic(heavyFiller)).toBe(true);
      await refused(transfer(oneFiller));
      await refused({ from: twoFillers, to: FROM, amount: "1" });
    });

    it("a memo with a long hex or base64 run, or mostly wordlist words", async () => {
      await refused(transfer(`backup ${HEX_KEY}${HEX_KEY}`));
      await refused(transfer("seed Tq3v9Xk2LmPz8Rw4Yh6Jb1Nc5Fd7Gs0Ae2Ui4Oo6Kk8M="));
      // 12 wordlist words, three at a time between longer gaps: no phrase run, but over half the memo.
      const dense = "abandon ability able zz yy xx about above absent zz yy xx absorb abstract absurd zz yy xx abuse access accident";
      expect(looksLikeMnemonic(dense)).toBe(false);
      await refused(transfer(dense));
    });

    it("ordinary memos still pass", () => {
      for (const memo of [
        "",
        "rent december",
        "Payment for invoice 4471: logo design, two rounds of revisions and the final file export",
        "Refund for the order you placed last week because the item arrived damaged and the box was open when it came to the door",
        "Thanks for dinner last night, here is my half of the bill plus the taxi ride home",
        "104857392",
        "to qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08 for the testnet fest",
        "bridge to 0x9858effd232b4033e47d90003d41ec34ecaeda94 please",
        "validator qorvaloper1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnxm8vjs tip",
        "order #A12-B34 see https://explore.qore.network/tx/123",
      ]) {
        expect(() => refuseSecrets({ from: FROM, to: FROM, amount: "1", memo })).not.toThrow();
      }
    });

    it("addresses, hashes and bytes32 values still pass", () => {
      expect(() => refuseSecrets({ address: FROM })).not.toThrow();
      expect(() => refuseSecrets({ address: "0x9858effd232b4033e47d90003d41ec34ecaeda94" })).not.toThrow();
      expect(() => refuseSecrets({ address: "0X9858EFFD232B4033E47D90003D41EC34ECAEDA94" })).not.toThrow();
      expect(() => refuseSecrets({ hash: `0x${HEX_KEY}` }, ["hash"])).not.toThrow();
      expect(() => refuseSecrets({ hash: `0X${HEX_KEY.toUpperCase()}` }, ["hash"])).not.toThrow();
      expect(() => refuseSecrets({ query: HEX_KEY.toUpperCase() }, ["query"])).not.toThrow();
      expect(() => refuseSecrets({ args: [`0x${HEX_KEY}`, "1", FROM] }, ["args"])).not.toThrow();
      // A hash field still refuses a key wrapped in a sentence.
      expect(() => refuseSecrets({ hash: `my key ${HEX_KEY}` }, ["hash"])).toThrow(ToolError);
      // Calldata and encoded transactions: long hex and base64 runs are expected there.
      expect(() => refuseSecrets({ data: `0xa9059cbb${"0".repeat(24)}9858effd232b4033e47d90003d41ec34ecaeda94${HEX_KEY}` })).not.toThrow();
      expect(() => refuseSecrets({ tx_base64: "CgIKABICCgA=" })).not.toThrow();
    });
  });

  for (const [tool, input] of [
    ["get_address_info", { address: MNEMONIC }],
    ["get_address_info", { address: HEX_KEY }],
    ["prepare_transfer", { from: "qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08", to: "qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08", amount: "1", memo: MNEMONIC }],
    ["estimate_fee", { transfer: { from: HEX_KEY, to: "x", amount: "1" } }],
    ["read_contract", { to: "0x0000000000000000000000000000000000000A02", data: "0x", from: `0x${HEX_KEY}` }],
  ] as const) {
    it(`${tool} refuses a secret before any request`, async () => {
      const r = await runWith(async () => {
        throw new Error("no request expected");
      }, tool, input);
      expect(r).toMatchObject({ ok: false, error: { code: "INVALID_INPUT", message: expect.stringContaining("recovery phrase or a private key") } });
    });
  }
});

describe("input validation", () => {
  it("rejects unknown fields and wrong types with INVALID_INPUT", async () => {
    const none = constantFetch(500, {});
    expect(await runWith(none, "get_block", { height: "abc" })).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await runWith(none, "get_block", { network: "devnet" })).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await runWith(none, "get_transaction", { hash: "xyz" })).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await runWith(none, "get_validators", { limit: 1000 })).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await runWith(none, "get_chain_info", { extra: 1 })).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await runWith(none, "read_contract", { to: "0x0000000000000000000000000000000000000A02" })).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await runWith(none, "estimate_fee", {})).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await runWith(none, "search", { query: "hello" })).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
  });
});

describe("formatting", () => {
  it("parses amounts", () => {
    expect(parseAmount("1.5")).toBe(1_500_000n);
    expect(parseAmount("1.5 QOR")).toBe(1_500_000n);
    expect(parseAmount("1500000uqor")).toBe(1_500_000n);
    expect(parseAmount("0.000001")).toBe(1n);
    expect(() => parseAmount("0.0000001")).toThrow(ToolError);
    expect(() => parseAmount("0")).toThrow(ToolError);
    expect(() => parseAmount("1.5uqor")).toThrow(ToolError);
  });

  it("displays uqor in QOR", () => {
    expect(toDisplayAmount("1500000", "uqor")).toBe("1.5");
    expect(toDisplayAmount("1", "uqor")).toBe("0.000001");
    expect(toDisplayAmount("0", "uqor")).toBe("0");
    expect(toDisplayAmount("5", "aqor")).toBeUndefined();
  });

  it("converts both address forms", () => {
    const a = normalizeAddress("0xF1E70C24817E00aee286f7275e14e61cABD20741");
    expect(a.bech32).toBe("qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08");
    expect(normalizeAddress(a.bech32).hex).toBe("0xF1E70C24817E00aee286f7275e14e61cABD20741");
    expect(() => normalizeAddress("qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw09")).toThrow(/checksum/);
  });

  it("normalizes hashes", () => {
    expect(normalizeTxHash(`0x${"ab".repeat(32)}`)).toBe("AB".repeat(32));
    expect(() => normalizeTxHash("12")).toThrow(ToolError);
  });

  it("rounds fees up", () => {
    expect(feeFor(171_637n, "0.1")).toBe(17_164n);
    expect(feeFor(100n, "0.025")).toBe(3n);
    expect(feeFor(100n, "1")).toBe(100n);
  });
});

describe("abi", () => {
  it("encodes a call the way Solidity does", () => {
    expect(encodeCall("balanceOf(address)", ["0x9858effd232b4033e47d90003d41ec34ecaeda94"])).toBe(
      "0x70a082310000000000000000000000009858effd232b4033e47d90003d41ec34ecaeda94",
    );
    expect(encodeCall("totalSupply()", [])).toBe("0x18160ddd");
  });

  it("decodes static and dynamic values", () => {
    const data = `0x${"0".repeat(63)}1${"0".repeat(62)}40${"0".repeat(63)}3${"616263".padEnd(64, "0")}`;
    expect(decodeResult(["uint256", "string"], data)).toEqual(["1", "abc"]);
    expect(decodeResult(["int8"], `0x${"f".repeat(64)}`)).toEqual(["-1"]);
  });

  it("refuses unsupported types", () => {
    expect(() => encodeCall("f(uint256[])", [[]])).toThrow(/not supported/);
  });
});

describe("classification (same as qorechain-explorer)", () => {
  it("assigns the four tiers", () => {
    expect(securityTier({ pqcLayerCount: 1, messageTypeUrls: ["/qorechain.pqc.v1.MsgRotatePQCKey"] })).toBe("pqc");
    expect(securityTier({ pqcLayerCount: 0, messageTypeUrls: ["/qorechain.pqc.v1.MsgRegisterPQCKeyV2"] })).toBe("enrollment");
    expect(securityTier({ pqcLayerCount: 0, messageTypeUrls: ["/cosmos.evm.vm.v1.MsgEthereumTx"] })).toBe("classical");
    expect(securityTier({ pqcLayerCount: 0, messageTypeUrls: ["/cosmos.bank.v1beta1.MsgSend"] })).toBe("shake");
  });
});

describe("refusals", () => {
  it("reads codespace and code, or known phrases", () => {
    expect(classifyRefusal("failed: codespace sdk code 5: insufficient funds")).toMatchObject({ codespace: "sdk", code: 5 });
    expect(classifyRefusal("spendable balance 0uqor is smaller than 1uqor: insufficient funds", 2)).toMatchObject({ codespace: "sdk", code: 5 });
    expect(classifyRefusal("something else", 2)).toMatchObject({ codespace: "", code: 2, message: expect.stringContaining("refused") });
  });

  it("explains the hybrid-signature and proof-of-possession refusals", () => {
    expect(classifyRefusal("codespace: pqc code: 231: proof required")).toMatchObject({
      codespace: "pqc",
      code: 231,
      message: expect.stringContaining("Proof of possession"),
    });
    expect(classifyRefusal("codespace pqc code 231").message).toContain("fee is charged");
    expect(classifyRefusal("codespace pqc code 20").message).toContain("hybrid signature is required");
    expect(classifyRefusal("codespace pqc code 8").message).toContain("without an ML-DSA-87 key");
    expect(classifyRefusal("classical fallback not allowed", 8)).toMatchObject({ codespace: "pqc", code: 8 });
    expect(classifyRefusal("hybrid PQC signature required", 20)).toMatchObject({ codespace: "pqc", code: 20 });
    expect(classifyRefusal("PQC proof of possession does not verify", 231)).toMatchObject({ codespace: "pqc", code: 231 });
  });
});

describe("upstream client", () => {
  const up = (status: number, body: unknown) => new Upstream({ fetch: constantFetch(status, body) });

  it("maps statuses to stable codes", async () => {
    await expect(up(404, {}).getJson("https://x/a")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(up(429, {}).getJson("https://x/a")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(up(501, {}).getJson("https://x/a")).rejects.toMatchObject({ code: "NOT_AVAILABLE_ON_CHAIN" });
    await expect(up(503, {}).getJson("https://x/a")).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    await expect(up(400, { code: 3 }).getJson("https://x/a")).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("enforces the response size limit", async () => {
    const big = new Upstream({ maxResponseBytes: 10, fetch: constantFetch(200, { a: "0123456789" }) });
    await expect(big.getJson("https://x/a")).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  it("times out", async () => {
    const slow = new Upstream({
      timeoutMs: 20,
      fetch: (_u, init) =>
        new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    });
    await expect(slow.getJson("https://x/a")).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  it("does not retry", async () => {
    let calls = 0;
    const once = new Upstream({
      fetch: async () => {
        calls++;
        return new Response("{}", { status: 503 });
      },
    });
    await expect(once.getJson("https://x/a")).rejects.toBeDefined();
    expect(calls).toBe(1);
  });

  it("hides unexpected errors", () => {
    expect(toPublicError(new Error("secret internals"))).toEqual({ code: "INTERNAL_ERROR", message: "The request could not be completed." });
  });
});

describe("authenticatorExecutionFailures", () => {
  it("reads a refused linked-key execution from a code 0 transaction", async () => {
    const { authenticatorExecutionFailures } = await import("../src/tools/transaction.js");
    // As diana v3.2.8 reports a MsgExecuteCosmos over its per-tx limit.
    const events = [
      { type: "message", attributes: [{ key: "action", value: "/qorechain.abstractaccount.v1.MsgExecuteCosmos" }] },
      {
        type: "abstractaccount_execution_failed",
        attributes: [
          { key: "account", value: "qor1x6tlxxcte67vf2dc2xe2zq6hhzraka3wdxdzz2" },
          { key: "lane", value: "cosmos" },
          { key: "nonce", value: "2" },
          { key: "reason", value: "per-tx limit 1000000uqor exceeded (attempted 5000000): spending limit exceeded" },
          { key: "msg_index", value: "0" },
        ],
      },
    ];
    expect(authenticatorExecutionFailures(events)).toEqual([
      {
        msg_index: 0,
        lane: "cosmos",
        nonce: "2",
        reason: "per-tx limit 1000000uqor exceeded (attempted 5000000): spending limit exceeded",
      },
    ]);
    expect(authenticatorExecutionFailures(events.slice(0, 1))).toEqual([]);
  });
});
