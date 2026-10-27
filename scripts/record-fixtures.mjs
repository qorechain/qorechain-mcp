#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
//
// Re-record the upstream fixtures used by the unit tests, from the public
// testnet and mainnet endpoints. Fixtures hold public chain data only.
// Usage: node scripts/record-fixtures.mjs

import { spawnSync } from "node:child_process";

const r = spawnSync("pnpm", ["--filter", "@qorechain/mcp-core", "exec", "vitest", "run", "test/record-fixtures.test.ts"], {
  stdio: "inherit",
  env: { ...process.env, QORE_RECORD_FIXTURES: "1" },
});
process.exit(r.status ?? 1);
