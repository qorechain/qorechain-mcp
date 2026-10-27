// SPDX-License-Identifier: Apache-2.0

import { createContext, findTool, runTool, toPublicError, Upstream, type ToolErrorBody } from "../../src/index.js";
import type { FetchFn } from "../../src/http.js";
import { loadFixture, replayFetch } from "./fixtures.js";

export type Outcome = { ok: true; output: Record<string, unknown> } | { ok: false; error: ToolErrorBody };

export async function runWith(fetch: FetchFn, tool: string, input: unknown): Promise<Outcome> {
  const ctx = createContext({ upstream: new Upstream({ fetch }) });
  const def = findTool(tool);
  if (!def) throw new Error(`unknown tool ${tool}`);
  try {
    return { ok: true, output: (await runTool(def, input, ctx)) as Record<string, unknown> };
  } catch (err) {
    return { ok: false, error: toPublicError(err) };
  }
}

export function runScenario(scenario: string, tool: string, input: unknown): Promise<Outcome> {
  return runWith(replayFetch(loadFixture(scenario)), tool, input);
}
