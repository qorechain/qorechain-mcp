// SPDX-License-Identifier: Apache-2.0
//
// Recorded upstream answers. `recordingFetch` captures real requests (see
// scripts/record-fixtures.mjs); `replayFetch` serves them back offline and
// fails on any request that was not recorded.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FetchFn } from "../../src/http.js";

export interface RecordedExchange {
  method: string;
  url: string;
  body?: string;
  status: number;
  response: unknown;
}

export interface Fixture {
  scenario: string;
  recorded_at: string;
  exchanges: RecordedExchange[];
}

const dir = fileURLToPath(new URL("../fixtures/", import.meta.url));

const keyOf = (method: string, url: string, body?: string) => `${method} ${url} ${body ?? ""}`;

export function fixturePath(scenario: string): string {
  return `${dir}${scenario}.json`;
}

export function loadFixture(scenario: string): Fixture {
  return JSON.parse(readFileSync(fixturePath(scenario), "utf8")) as Fixture;
}

export function saveFixture(f: Fixture): void {
  writeFileSync(fixturePath(f.scenario), `${JSON.stringify(f, null, 1)}\n`);
}

function toResponse(status: number, body: unknown): Response {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(status === 204 ? null : text, { status, headers: { "content-type": "application/json" } });
}

export function replayFetch(f: Fixture, onMissing?: (key: string) => void): FetchFn {
  const map = new Map<string, RecordedExchange>();
  for (const e of f.exchanges) map.set(keyOf(e.method, e.url, e.body), e);
  return async (url, init) => {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    const e = map.get(keyOf(method, url, body));
    if (!e) {
      onMissing?.(keyOf(method, url, body));
      throw new Error(`no recorded answer for ${method} ${url}`);
    }
    return toResponse(e.status, e.response);
  };
}

// Drop parts of upstream answers the tools never read (node identity data).
function scrub(url: string, response: unknown): unknown {
  if (!/\/status$/.test(new URL(url).pathname) || !response || typeof response !== "object") return response;
  const r = response as { result?: Record<string, unknown> };
  if (r.result) {
    const network = (r.result.node_info as { network?: string } | undefined)?.network;
    delete r.result.validator_info;
    r.result.node_info = { network };
  }
  return response;
}

export function recordingFetch(log: RecordedExchange[]): FetchFn {
  return async (url, init) => {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    const res = await globalThis.fetch(url, init);
    const text = await res.text();
    let response: unknown = text;
    try {
      response = JSON.parse(text);
    } catch {
      // keep text
    }
    response = scrub(url, response);
    log.push({ method, url, ...(body !== undefined ? { body } : {}), status: res.status, response });
    return toResponse(res.status, response);
  };
}

/** A fetch that answers every request with the same status and body. */
export function constantFetch(status: number, body: unknown): FetchFn {
  return async () => toResponse(status, body);
}
