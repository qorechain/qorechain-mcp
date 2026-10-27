// SPDX-License-Identifier: Apache-2.0

import { decodeTxRaw, pqcLayers, verifyPqLayer, fromBase64 } from "@qorechain/qoresign";
import { fetchPqKeyStatus } from "@qorechain/qoresign/network";
import { z } from "zod";
import { asRecord, asString, qoresignFetch } from "../chain.js";
import { securityTier, TIER_DESCRIPTIONS } from "../classify.js";
import { ToolError } from "../errors.js";
import { normalizeAddress, normalizeTxHash } from "../format.js";
import type { NetworkConfig } from "../networks.js";
import { contextNetwork, defineTool, networkField, READ_ONLY, type ToolContext } from "../tool.js";
import { fetchCommittedTx, pqcVerifyEventAddress, signersOf } from "../tx.js";

const ALGORITHMS: Record<number, string> = { 1: "ML-DSA-87" };

const evmWindow = z.object({
  found: z.boolean(),
  live: z.boolean().describe("Whether the window admits at least one more transaction now."),
  opened_height: z.string(),
  expiry_height: z.string(),
  max_txs: z.string(),
  used_txs: z.string(),
  remaining_txs: z.string(),
  remaining_blocks: z.string(),
  max_value_uqor: z.string(),
  used_value_uqor: z.string(),
  remaining_value_uqor: z.string(),
  native_only: z.boolean(),
  allowed_targets: z.array(z.string()),
});

const addressResult = z.object({
  address: z.object({ bech32: z.string(), hex: z.string() }),
  registered: z.boolean(),
  algorithm: z.string().nullable(),
  algorithm_id: z.number().nullable(),
  key_type: z.string().nullable().describe("hybrid, pqc_only or classical_only."),
  possession_proven: z.boolean().describe("True when the key was registered with a proof of possession."),
  evm_window: evmWindow.describe("EVM authorization window opened from the native lane (/qorechain/pqc/v1/evm_window)."),
});

const txResult = z.object({
  hash: z.string(),
  height: z.string(),
  tier: z.enum(["pqc", "enrollment", "shake", "classical"]),
  tier_description: z.string(),
  pqc_layer_count: z.number(),
  has_exactly_one_pqc_layer: z.boolean(),
  signer: z.string().nullable(),
  signer_source: z.enum(["public_key", "pqc_verify_event", "evm_message"]).nullable(),
  verification: z.object({
    checked: z.boolean(),
    verified: z.boolean().nullable(),
    sign_bytes_version: z.enum(["v1", "v2"]).nullable(),
    reason: z.string().nullable(),
  }),
});

const output = z.object({
  network: z.string(),
  kind: z.enum(["address", "transaction"]),
  address_status: addressResult.nullable(),
  transaction_status: txResult.nullable(),
  notes: z.array(z.string()),
});

type Output = z.infer<typeof output>;
type Verification = z.infer<typeof txResult>["verification"];

const big = (v: unknown) => {
  const s = asString(v);
  return /^\d+$/.test(s) ? s : "0";
};

async function addressStatus(ctx: ToolContext, net: NetworkConfig, input: string): Promise<Output> {
  const addr = normalizeAddress(input);
  const up = ctx.upstream;
  const [key, win] = await Promise.all([
    fetchPqKeyStatus({ rest: net.rest, address: addr.bech32, fetch: qoresignFetch(up) }).catch(() => {
      throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint is unavailable. Try again later.");
    }),
    up.getJson(`${net.rest}/qorechain/pqc/v1/evm_window/${addr.bech32}`, [404, 501]),
  ]);
  const w = win.status === 200 ? asRecord(win.body) : {};
  const notes: string[] = [];
  if (!key.registered) {
    notes.push(
      "No ML-DSA-87 key is registered. Native-lane transactions need the hybrid signature by default, so register a key first (MsgRegisterPQCKeyV2, signed classically).",
    );
  }
  if (win.status === 501) notes.push("This network does not serve the EVM window query.");
  notes.push(
    net.name === "testnet"
      ? "On testnet the EVM precompile 0x...0A02 also returns the key status to contracts."
      : "The EVM precompiles 0x...0A01 and 0x...0A02 are active on testnet only; on mainnet a call to them returns empty data.",
  );
  return {
    network: net.name,
    kind: "address",
    address_status: {
      address: addr,
      registered: key.registered,
      algorithm: key.registered && key.algorithmId !== undefined ? (ALGORITHMS[key.algorithmId] ?? null) : null,
      algorithm_id: key.registered && Number.isFinite(key.algorithmId) ? (key.algorithmId ?? null) : null,
      key_type: key.registered ? (key.keyType ?? null) : null,
      possession_proven: key.possessionProven === true,
      evm_window: {
        found: w.found === true,
        live: w.live === true,
        opened_height: big(w.opened_height),
        expiry_height: big(w.expiry_height),
        max_txs: big(w.max_txs),
        used_txs: big(w.used_txs),
        remaining_txs: big(w.remaining_txs),
        remaining_blocks: big(w.remaining_blocks),
        max_value_uqor: big(w.max_value),
        used_value_uqor: big(w.used_value),
        remaining_value_uqor: big(w.remaining_value),
        native_only: w.native_only === true,
        allowed_targets: Array.isArray(w.allowed_targets) ? w.allowed_targets.filter((t): t is string => typeof t === "string").slice(0, 50) : [],
      },
    },
    transaction_status: null,
    notes,
  };
}

async function fetchRawTx(ctx: ToolContext, net: NetworkConfig, hash: string): Promise<Uint8Array | undefined> {
  try {
    const res = await ctx.upstream.getJson(`${net.rpc}/tx?hash=0x${hash}`, [400, 404, 500]);
    const b64 = asString(asRecord(asRecord(res.body).result).tx);
    return b64 ? fromBase64(b64) : undefined;
  } catch (err) {
    if (err instanceof ToolError) return undefined;
    throw err;
  }
}

async function txStatus(ctx: ToolContext, net: NetworkConfig, input: string): Promise<Output> {
  const hash = normalizeTxHash(input);
  const tx = await fetchCommittedTx(ctx.upstream, net, hash, /^0x/i.test(input.trim()));
  const tier = securityTier({ pqcLayerCount: tx.pqcLayers.length, messageTypeUrls: tx.messageTypeUrls });
  const notes: string[] = [];
  const signers = signersOf(tx);
  let signer: string | null = null;
  let source: "public_key" | "pqc_verify_event" | "evm_message" | null = null;
  if (tx.signerInfos.length === 0 && signers.length === 1 && signers[0]!.address) {
    signer = signers[0]!.address;
    source = "evm_message";
  } else if (signers.length === 1 && signers[0]!.address) {
    signer = signers[0]!.address;
    source = "public_key";
  } else if (signers.length === 1) {
    const ev = pqcVerifyEventAddress(tx);
    if (ev) {
      signer = ev;
      source = "pqc_verify_event";
    }
  }

  const verification: Verification = {
    checked: false,
    verified: null,
    sign_bytes_version: null,
    reason: null,
  };
  let layerCount = tx.pqcLayers.length;

  if (tier === "classical") {
    verification.reason = "evm_lane";
    notes.push("EVM-lane transactions carry no ML-DSA-87 layer. An account protects its EVM lane by registering a key and opening a bounded EVM window from the native lane.");
  } else if (signers.length > 1) {
    verification.reason = "multiple_signers";
    notes.push("The transaction has more than one signer; the layer check here covers single-signer transactions only.");
  } else if (layerCount === 0) {
    verification.reason = "missing";
  } else if (!signer) {
    verification.reason = "signer_unknown";
    notes.push("The signer could not be determined from the transaction, so the layer was not checked against a registered key.");
  } else {
    const raw = await fetchRawTx(ctx, net, tx.hash);
    if (!raw) {
      verification.reason = "raw_transaction_unavailable";
      notes.push("The node did not return the encoded transaction (it may be pruned), so the layer was not verified.");
    } else {
      const parts = decodeTxRaw(raw);
      layerCount = pqcLayers(parts.bodyBytes).length;
      const key = await fetchPqKeyStatus({ rest: net.rest, address: signer, fetch: qoresignFetch(ctx.upstream) }).catch(() => {
        throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint is unavailable. Try again later.");
      });
      if (!key.registered || !key.publicKey) {
        verification.reason = "key_not_registered";
      } else {
        const r = verifyPqLayer({
          chainId: net.chainId,
          bodyBytes: parts.bodyBytes,
          authInfoBytes: parts.authInfoBytes,
          pqPublicKey: key.publicKey,
          signBytesVersion: "either",
        });
        verification.checked = true;
        verification.verified = r.valid;
        verification.sign_bytes_version = r.signBytesVersion ?? null;
        verification.reason = r.valid ? null : (r.reason ?? "invalid_signature");
        if (!r.valid) {
          notes.push("Checked against the key registered now. If the account rotated its key after this transaction, an older layer no longer matches.");
        }
      }
    }
  }
  return {
    network: net.name,
    kind: "transaction",
    address_status: null,
    transaction_status: {
      hash: tx.hash,
      height: tx.height,
      tier,
      tier_description: TIER_DESCRIPTIONS[tier],
      pqc_layer_count: layerCount,
      has_exactly_one_pqc_layer: layerCount === 1,
      signer,
      signer_source: source,
      verification,
    },
    notes,
  };
}

export const getPqStatus = defineTool({
  name: "get_pq_status",
  title: "ML-DSA-87 status",
  description:
    "Hybrid ML-DSA-87 (FIPS 204) status on QoreChain (mainnet or testnet). For an address (qor1... or 0x...): whether a key is " +
    "registered, its algorithm and key type, whether possession was proven, and the EVM authorization window. For a transaction " +
    "hash: whether the body carries exactly one /qorechain.pqc.v1.PQCHybridSignature layer, the signature tier, and whether the " +
    "layer verifies locally against the signer's registered key (sign-bytes v1 or v2). The EVM precompiles 0x...0A01 and " +
    "0x...0A02 are active on testnet only. Read-only.",
  inputShape: {
    network: networkField,
    target: z.string().max(512).describe("qor1... or 0x... address (40 hex), or a transaction hash (64 hex, or 0x + 64 hex for an EVM hash)."),
  },
  hashFields: ["target"],
  outputSchema: output,
  annotations: { ...READ_ONLY, title: "ML-DSA-87 status" },
  handler: async (input, ctx) => {
    const net = contextNetwork(ctx, input.network);
    const t = input.target.trim();
    if (/^(0x)?[0-9a-fA-F]{64}$/.test(t)) return txStatus(ctx, net, t);
    return addressStatus(ctx, net, t);
  },
});
