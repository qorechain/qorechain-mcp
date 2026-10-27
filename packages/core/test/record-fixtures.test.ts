// SPDX-License-Identifier: Apache-2.0
//
// Records the fixtures from the public endpoints. Runs only with
// QORE_RECORD_FIXTURES=1 (scripts/record-fixtures.mjs).

import { describe, it } from "vitest";
import { createContext, findTool, runTool, Upstream } from "../src/index.js";
import { recordingFetch, saveFixture, type RecordedExchange } from "./helpers/fixtures.js";
import { SCENARIOS, SIMULATE_SCENARIO_ID } from "./helpers/scenarios.js";

describe.runIf(process.env.QORE_RECORD_FIXTURES === "1")("record fixtures", () => {
  it("records every scenario", async () => {
    let prepared: Record<string, unknown> | undefined;
    for (const s of SCENARIOS) {
      const log: RecordedExchange[] = [];
      const ctx = createContext({ upstream: new Upstream({ fetch: recordingFetch(log) }) });
      try {
        const out = await runTool(findTool(s.tool)!, s.input, ctx);
        if (s.id === "prepare-transfer") prepared = out as Record<string, unknown>;
      } catch {
        // error scenarios are recorded too
      }
      saveFixture({ scenario: s.id, recorded_at: new Date().toISOString(), exchanges: log });
    }
    if (prepared) {
      const log: RecordedExchange[] = [];
      const ctx = createContext({ upstream: new Upstream({ fetch: recordingFetch(log) }) });
      await runTool(findTool("simulate_tx")!, { network: "testnet", tx_base64: prepared.unsigned_tx_base64 }, ctx);
      saveFixture({ scenario: SIMULATE_SCENARIO_ID, recorded_at: new Date().toISOString(), exchanges: log });
    }
  }, 180_000);
});
