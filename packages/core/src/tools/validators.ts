// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { asArray, asRecord, asString } from "../chain.js";
import { toDisplayAmount } from "../format.js";
import { BASE_DENOM } from "../networks.js";
import { contextNetwork, defineTool, networkField, READ_ONLY } from "../tool.js";

const STATUS: Record<string, string> = {
  bonded: "BOND_STATUS_BONDED",
  unbonding: "BOND_STATUS_UNBONDING",
  unbonded: "BOND_STATUS_UNBONDED",
};

const SHORT: Record<string, string> = {
  BOND_STATUS_BONDED: "bonded",
  BOND_STATUS_UNBONDING: "unbonding",
  BOND_STATUS_UNBONDED: "unbonded",
};

export const validatorItem = z.object({
  operator_address: z.string(),
  moniker: z.string(),
  status: z.string(),
  jailed: z.boolean(),
  tokens: z.string().describe("Bonded stake in uqor."),
  tokens_display: z.string(),
  voting_power_percent: z.string().nullable().describe("Share of all bonded stake, for bonded validators."),
  commission_rate_percent: z.string(),
});

const output = z.object({
  network: z.string(),
  status: z.string(),
  count: z.number(),
  total_bonded: z.string().describe("All bonded stake on the network, in uqor."),
  validators: z.array(validatorItem),
  truncated: z.boolean(),
});

/** "0.050000000000000000" -> "5". */
export function decimalToPercent(dec: string): string {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(dec);
  if (!m) return "";
  const frac = (m[2] ?? "").padEnd(18, "0").slice(0, 18);
  const scaled = BigInt(m[1]!) * 10n ** 18n + BigInt(frac);
  const hundredths = (scaled * 10000n) / 10n ** 18n;
  const whole = hundredths / 100n;
  const rest = (hundredths % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return rest ? `${whole}.${rest}` : `${whole}`;
}

export function shareOf(part: string, total: string): string | null {
  if (!/^\d+$/.test(part) || !/^\d+$/.test(total) || BigInt(total) === 0n) return null;
  const bp = (BigInt(part) * 10000n) / BigInt(total);
  return `${bp / 100n}.${(bp % 100n).toString().padStart(2, "0")}`;
}

export function toValidatorItem(v: Record<string, unknown>, totalBonded: string): z.infer<typeof validatorItem> {
  const tokens = asString(v.tokens).split(".")[0] ?? "0";
  const status = SHORT[asString(v.status)] ?? asString(v.status);
  const rates = asRecord(asRecord(v.commission).commission_rates);
  return {
    operator_address: asString(v.operator_address),
    moniker: asString(asRecord(v.description).moniker).slice(0, 70),
    status,
    jailed: v.jailed === true,
    tokens,
    tokens_display: `${toDisplayAmount(tokens, BASE_DENOM) ?? "0"} QOR`,
    voting_power_percent: status === "bonded" ? shareOf(tokens, totalBonded) : null,
    commission_rate_percent: decimalToPercent(asString(rates.rate)),
  };
}

export const getValidators = defineTool({
  name: "get_validators",
  title: "Validators",
  description:
    "List validators of a QoreChain network (mainnet or testnet), sorted by stake: operator address, moniker, status, jailed flag, " +
    "stake in uqor and QOR, voting power share and commission. Default: bonded validators, at most 50 (limit up to 200). Read-only.",
  inputShape: {
    network: networkField,
    status: z.enum(["bonded", "unbonding", "unbonded", "all"]).optional().describe("Default: bonded."),
    limit: z.number().int().min(1).max(200).optional().describe("Default 50, at most 200."),
  },
  outputSchema: output,
  annotations: { ...READ_ONLY, title: "Validators" },
  handler: async (input, ctx) => {
    const net = contextNetwork(ctx, input.network);
    const status = input.status ?? "bonded";
    const limit = input.limit ?? 50;
    const q = status === "all" ? "" : `status=${STATUS[status]}&`;
    const [list, pool] = await Promise.all([
      ctx.upstream.getJson(`${net.rest}/cosmos/staking/v1beta1/validators?${q}pagination.limit=500`),
      ctx.upstream.getJson(`${net.rest}/cosmos/staking/v1beta1/pool`),
    ]);
    const totalBonded = asString(asRecord(asRecord(pool.body).pool).bonded_tokens);
    const all = asArray(asRecord(list.body).validators)
      .map((v) => toValidatorItem(asRecord(v), totalBonded))
      .sort((a, b) => (BigInt(b.tokens || "0") > BigInt(a.tokens || "0") ? 1 : BigInt(b.tokens || "0") < BigInt(a.tokens || "0") ? -1 : 0));
    return {
      network: net.name,
      status,
      count: all.length,
      total_bonded: /^\d+$/.test(totalBonded) ? totalBonded : "0",
      validators: all.slice(0, limit),
      truncated: all.length > limit,
    };
  },
});
