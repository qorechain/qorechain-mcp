// SPDX-License-Identifier: Apache-2.0
//
// Tool definition shared by the MCP server and the CLI. A tool is a pure
// async function of its input and a context that holds the upstream client.

import { z } from "zod";
import { ToolError } from "./errors.js";
import { refuseSecrets } from "./guard.js";
import { Upstream } from "./http.js";
import { NETWORK_NAMES, resolveNetwork, type NetworkConfig, type NetworkName } from "./networks.js";

export interface ToolContext {
  upstream: Upstream;
  /** Network used when the input names none. Default `testnet`. */
  defaultNetwork: NetworkName;
  /** Replace endpoints, e.g. to read from your own nodes. */
  endpoints?: Partial<Record<NetworkName, Partial<Omit<NetworkConfig, "name">>>>;
}

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDefinition<Shape extends z.ZodRawShape = z.ZodRawShape, Out = unknown> {
  name: string;
  title: string;
  description: string;
  inputShape: Shape;
  outputSchema?: z.ZodObject<z.ZodRawShape>;
  /** Input keys whose value is a 32-byte hash, so 64 hex characters are expected there. */
  hashFields?: readonly string[];
  annotations: ToolAnnotations;
  handler: (input: z.infer<z.ZodObject<Shape>>, ctx: ToolContext) => Promise<Out>;
}

export function defineTool<Shape extends z.ZodRawShape, Out>(def: ToolDefinition<Shape, Out>): ToolDefinition<Shape, Out> {
  return def;
}

export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

/** `network` input field shared by every tool. */
export const networkField = z
  .enum(NETWORK_NAMES as [NetworkName, ...NetworkName[]])
  .optional()
  .describe('"mainnet" (chain qorechain-vladi) or "testnet" (chain qorechain-diana). Default: testnet, unless the server is configured otherwise.');

export function contextNetwork(ctx: ToolContext, name: NetworkName | undefined): NetworkConfig {
  return resolveNetwork(name, ctx.defaultNetwork, ctx.endpoints);
}

export function createContext(opts: Partial<ToolContext> & { upstream?: Upstream } = {}): ToolContext {
  return {
    upstream: opts.upstream ?? new Upstream(),
    defaultNetwork: opts.defaultNetwork ?? "testnet",
    endpoints: opts.endpoints,
  };
}

/**
 * Run a tool: refuse secret-looking input, validate it, call the handler.
 * Throws ToolError on every expected failure.
 */
export async function runTool<Shape extends z.ZodRawShape, Out>(
  def: ToolDefinition<Shape, Out>,
  input: unknown,
  ctx: ToolContext,
): Promise<Out> {
  refuseSecrets(input, def.hashFields ?? []);
  const parsed = z.object(def.inputShape).strict().safeParse(input ?? {});
  if (!parsed.success) throw new ToolError("INVALID_INPUT", describeIssues(parsed.error));
  return def.handler(parsed.data, ctx);
}

function describeIssues(err: z.ZodError): string {
  const parts = err.issues.slice(0, 5).map((i) => {
    const where = i.path.length ? `"${i.path.join(".")}"` : "input";
    if (i.code === "unrecognized_keys") return `unknown field(s) ${i.keys.map((k) => `"${k}"`).join(", ")}`;
    if (i.code === "invalid_type") return `${where} has the wrong type or is missing`;
    if (i.code === "too_big") return `${where} is too long or too large`;
    if (i.code === "too_small") return `${where} is too short or too small`;
    if (i.code === "invalid_value") return `${where} has a value that is not allowed`;
    return `${where} is not valid`;
  });
  return `Invalid input: ${parts.join("; ")}.`;
}
