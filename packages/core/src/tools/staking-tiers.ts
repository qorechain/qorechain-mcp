// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { asArray, asRecord, asString } from "../chain.js";
import { ToolError } from "../errors.js";
import { normalizeAddress } from "../format.js";
import { contextNetwork, defineTool, networkField, READ_ONLY } from "../tool.js";

const int = (v: unknown) => {
  const s = asString(v);
  return /^-?\d+$/.test(s) ? s : "0";
};
const num = (v: unknown) => (typeof v === "number" ? v : Number(asString(v)) || 0);

const lock = z.object({
  id: z.string(),
  validator: z.string(),
  locked_amount: z.string(),
  months: z.number(),
  tier_bonus_bps: z.number(),
  start_height: z.string(),
  start_time: z.string().describe("Unix seconds."),
  end_time: z.string().describe("Unix seconds; the lock is released at this block time."),
  accrued_bonus: z.string(),
  released: z.boolean(),
  light_node_bonus_bps: z.number(),
  validator_bonus_bps: z.number(),
  projected_bonus_bps: z.string(),
});

const output = z.object({
  network: z.string(),
  params: z.object({
    enabled: z.boolean(),
    lock_tiers: z.array(z.object({ months: z.number(), bonus_bps: z.number() })),
    light_node_bonus_bps: z.number(),
    validator_bonus_bps: z.number(),
    max_total_apy_bps: z.number(),
    early_unlock_penalty_bps: z.number(),
    min_lock_amount: z.string().describe("uqor."),
  }),
  pool: z.object({
    balance: z.string(),
    outstanding: z.string(),
    surplus: z.string(),
    total_minted: z.string(),
    total_paid: z.string(),
    total_forfeited: z.string(),
    total_penalty_burned: z.string(),
    last_base_apy_bps: z.string(),
    lock_count: z.string(),
  }),
  holder: z
    .object({ address: z.string(), locks: z.array(lock), claimable: z.string(), total_claimable: z.string() })
    .nullable(),
});

export const getStakingTiers = defineTool({
  name: "get_staking_tiers",
  title: "Staking tiers",
  description:
    "Read the staking tier module of a QoreChain network (mainnet or testnet, chain v3.2.4 and later): lock terms (3, 6 or 12 " +
    "months) and their bonus in basis points, light node and validator bonuses, the yield cap, the early unlock penalty, the " +
    "bonus pool, and optionally one holder's locks and claimable bonus. Amounts in uqor. Read-only.",
  inputShape: {
    network: networkField,
    holder: z.string().max(512).optional().describe("qor1... or 0x... address whose locks to read."),
  },
  outputSchema: output,
  annotations: { ...READ_ONLY, title: "Staking tiers" },
  handler: async (input, ctx) => {
    const net = contextNetwork(ctx, input.network);
    const holder = input.holder ? normalizeAddress(input.holder, "holder") : undefined;
    const base = `${net.rest}/qorechain/stakingtier/v1`;
    const [params, pool, locks] = await Promise.all([
      ctx.upstream.getJson(`${base}/params`, [404, 501]),
      ctx.upstream.getJson(`${base}/pool`, [404, 501]),
      holder ? ctx.upstream.getJson(`${base}/locks/${holder.bech32}`, [404]) : Promise.resolve(undefined),
    ]);
    if (params.status !== 200 || pool.status !== 200) {
      throw new ToolError("NOT_AVAILABLE_ON_CHAIN", "This network does not run the staking tier module (chain v3.2.4 and later).");
    }
    const p = asRecord(params.body);
    const pl = asRecord(pool.body);
    const l = locks && locks.status === 200 ? asRecord(locks.body) : {};
    return {
      network: net.name,
      params: {
        enabled: p.enabled === true,
        lock_tiers: asArray(p.lock_tiers).map((t) => ({ months: num(asRecord(t).months), bonus_bps: num(asRecord(t).bonus_bps) })),
        light_node_bonus_bps: num(p.light_node_bonus_bps),
        validator_bonus_bps: num(p.validator_bonus_bps),
        max_total_apy_bps: num(p.max_total_apy_bps),
        early_unlock_penalty_bps: num(p.early_unlock_penalty_bps),
        min_lock_amount: int(p.min_lock_amount),
      },
      pool: {
        balance: int(pl.balance),
        outstanding: int(pl.outstanding),
        surplus: int(pl.surplus),
        total_minted: int(pl.total_minted),
        total_paid: int(pl.total_paid),
        total_forfeited: int(pl.total_forfeited),
        total_penalty_burned: int(pl.total_penalty_burned),
        last_base_apy_bps: /^\d+(\.\d+)?$/.test(asString(pl.last_base_apy_bps)) ? asString(pl.last_base_apy_bps) : "0",
        lock_count: int(pl.lock_count),
      },
      holder: holder
        ? {
            address: holder.bech32,
            locks: asArray(l.locks).slice(0, 100).map((x) => {
              const r = asRecord(x);
              return {
                id: int(r.id),
                validator: asString(r.validator),
                locked_amount: int(r.locked_amount),
                months: num(r.months),
                tier_bonus_bps: num(r.tier_bonus_bps),
                start_height: int(r.start_height),
                start_time: int(r.start_time),
                end_time: int(r.end_time),
                accrued_bonus: int(r.accrued_bonus),
                released: r.released === true,
                light_node_bonus_bps: num(r.light_node_bonus_bps),
                validator_bonus_bps: num(r.validator_bonus_bps),
                projected_bonus_bps: /^\d+(\.\d+)?$/.test(asString(r.projected_bonus_bps)) ? asString(r.projected_bonus_bps) : "0",
              };
            }),
            claimable: int(l.claimable),
            total_claimable: int(l.total_claimable),
          }
        : null,
    };
  },
});
