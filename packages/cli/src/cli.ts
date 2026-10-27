// SPDX-License-Identifier: Apache-2.0
//
// `qore`: QoreChain reads from the terminal. Each command runs one tool of
// @qorechain/mcp; --json prints exactly what the MCP tool returns.

import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  createContext,
  findTool,
  NETWORK_NAMES,
  runTool,
  toPublicError,
  Upstream,
  type NetworkName,
} from "@qorechain/mcp-core";
import { renderHuman } from "./human.js";
import { VERSION } from "./version.js";

export const HELP = `qore ${VERSION}: read QoreChain from the terminal

Usage: qore <command> [arguments] [--network testnet|mainnet] [--json]

Commands:
  chain                                 chain info (get_chain_info)
  features                              protocol feature switches (get_chain_info)
  block [height]                        a block, latest by default (get_block)
  tx get <hash>                         a transaction (get_transaction)
  account <address>                     balances and account state (get_address_info)
  pq status <address|txhash>            ML-DSA-87 key or transaction layer status (get_pq_status)
  validators [--status S] [--limit N]   validators by stake (get_validators)
  staking-tiers [--holder ADDRESS]      staking tier params, pool and locks (get_staking_tiers)
  search <query>                        height, hash, address or validator (search)
  read-contract --to 0x.. (--data 0x.. | --function "f(address)" [--arg V]...) [--returns T]...
                                        eth_call only (read_contract)
  simulate <txfile.json|base64> [--no-pqc-placeholder]
                                        simulate an encoded transaction (simulate_tx)
  estimate-fee (<txfile.json|base64> | --from A --to B --amount X)
                                        fee estimate (estimate_fee)
  prepare-transfer --from A --to B --amount X [--memo M] [--gas-limit N]
                                        unsigned transfer for your wallet to sign (prepare_transfer)

Options:
  --network   testnet (default) or mainnet
  --json      machine output: the same JSON object the MCP tool returns
  --timeout   upstream timeout in ms (default 10000)
  --help, --version

Amounts: "1.5" or "1.5 QOR" (QOR), or "1500000uqor". Nothing is ever signed or broadcast.
`;

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
  readFile: (path: string) => string;
  fileExists: (path: string) => boolean;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

const defaultIo: Io = {
  out: (s) => process.stdout.write(s),
  err: (s) => process.stderr.write(s),
  readFile: (p) => readFileSync(p, "utf8"),
  fileExists: (p) => existsSync(p),
};

class UsageError extends Error {}

function txInput(arg: string | undefined, io: Io): string {
  if (!arg) throw new UsageError("expected a transaction file or base64 string");
  if (!io.fileExists(arg)) return arg.trim();
  const text = io.readFile(arg).trim();
  if (!text.startsWith("{")) return text;
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new UsageError("the transaction file is not valid JSON");
  }
  for (const k of ["tx_bytes", "tx_base64", "unsigned_tx_base64"]) {
    if (typeof doc[k] === "string") return doc[k] as string;
  }
  throw new UsageError('the JSON file needs a "tx_bytes", "tx_base64" or "unsigned_tx_base64" field (base64 TxRaw)');
}

interface Plan {
  tool: string;
  input: Record<string, unknown>;
  view?: (out: Record<string, unknown>) => unknown;
}

function plan(positionals: string[], v: Record<string, unknown>, io: Io): Plan {
  const [cmd, ...args] = positionals;
  const str = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : undefined);
  switch (cmd) {
    case "chain":
      return { tool: "get_chain_info", input: {} };
    case "features":
      return { tool: "get_chain_info", input: {}, view: (o) => ({ network: o.network, protocol_features: o.protocol_features }) };
    case "block":
      return { tool: "get_block", input: args[0] !== undefined ? { height: args[0] } : {} };
    case "tx":
      if (args[0] !== "get" || !args[1]) throw new UsageError("usage: qore tx get <hash>");
      return { tool: "get_transaction", input: { hash: args[1] } };
    case "account":
      if (!args[0]) throw new UsageError("usage: qore account <address>");
      return { tool: "get_address_info", input: { address: args[0] } };
    case "pq":
      if (args[0] !== "status" || !args[1]) throw new UsageError("usage: qore pq status <address|txhash>");
      return { tool: "get_pq_status", input: { target: args[1] } };
    case "validators": {
      const input: Record<string, unknown> = {};
      if (str("status")) input.status = str("status");
      if (str("limit")) input.limit = Number(str("limit"));
      return { tool: "get_validators", input };
    }
    case "staking-tiers":
      return { tool: "get_staking_tiers", input: str("holder") ? { holder: str("holder") } : {} };
    case "search":
      if (!args[0]) throw new UsageError("usage: qore search <query>");
      return { tool: "search", input: { query: args.join(" ") } };
    case "read-contract": {
      if (!str("to")) throw new UsageError("usage: qore read-contract --to 0x... (--data 0x... | --function \"f(type)\" [--arg value]...)");
      const input: Record<string, unknown> = { to: str("to") };
      if (str("data")) input.data = str("data");
      if (str("function")) input.function = str("function");
      if (Array.isArray(v.arg)) input.args = v.arg;
      if (Array.isArray(v.returns)) input.returns = v.returns;
      if (str("from")) input.from = str("from");
      return { tool: "read_contract", input };
    }
    case "simulate":
      return {
        tool: "simulate_tx",
        input: { tx_base64: txInput(args[0], io), ...(v["no-pqc-placeholder"] ? { assume_pqc_layer: false } : {}) },
      };
    case "estimate-fee":
      if (args[0]) return { tool: "estimate_fee", input: { tx_base64: txInput(args[0], io) } };
      if (!str("from") || !str("to") || !str("amount")) throw new UsageError("usage: qore estimate-fee <txfile|base64> | --from A --to B --amount X");
      return { tool: "estimate_fee", input: { transfer: { from: str("from"), to: str("to"), amount: str("amount") } } };
    case "prepare-transfer": {
      if (!str("from") || !str("to") || !str("amount")) throw new UsageError("usage: qore prepare-transfer --from A --to B --amount X");
      const input: Record<string, unknown> = { from: str("from"), to: str("to"), amount: str("amount") };
      if (str("memo") !== undefined) input.memo = str("memo");
      if (str("gas-limit")) input.gas_limit = Number(str("gas-limit"));
      return { tool: "prepare_transfer", input };
    }
    default:
      throw new UsageError(cmd ? `unknown command "${cmd}"` : "no command");
  }
}

/** Run the CLI. Returns the process exit code: 0 ok, 1 tool error, 2 usage error. */
export async function run(argv: string[], io: Io = defaultIo): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        network: { type: "string" },
        json: { type: "boolean" },
        timeout: { type: "string" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
        status: { type: "string" },
        limit: { type: "string" },
        holder: { type: "string" },
        to: { type: "string" },
        from: { type: "string" },
        amount: { type: "string" },
        memo: { type: "string" },
        "gas-limit": { type: "string" },
        data: { type: "string" },
        function: { type: "string" },
        arg: { type: "string", multiple: true },
        returns: { type: "string", multiple: true },
        "no-pqc-placeholder": { type: "boolean" },
      },
    });
  } catch (err) {
    io.err(`qore: ${err instanceof Error ? err.message : "invalid arguments"}\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.version) {
    io.out(`${VERSION}\n`);
    return 0;
  }
  if (values.help || positionals.length === 0) {
    io.out(HELP);
    return values.help ? 0 : 2;
  }
  const network = values.network ?? "testnet";
  if (!(NETWORK_NAMES as readonly string[]).includes(network)) {
    io.err("qore: --network must be mainnet or testnet\n");
    return 2;
  }
  const timeout = values.timeout === undefined ? undefined : Number(values.timeout);
  if (timeout !== undefined && (!Number.isInteger(timeout) || timeout < 100 || timeout > 120_000)) {
    io.err("qore: --timeout must be 100-120000 ms\n");
    return 2;
  }

  let p: Plan;
  try {
    p = plan(positionals, values as Record<string, unknown>, io);
  } catch (err) {
    if (err instanceof UsageError) {
      io.err(`qore: ${err.message}\n`);
      return 2;
    }
    throw err;
  }
  const tool = findTool(p.tool);
  if (!tool) {
    io.err("qore: internal error\n");
    return 1;
  }
  const ctx = createContext({
    defaultNetwork: network as NetworkName,
    upstream: new Upstream({ timeoutMs: timeout, userAgent: `qore-cli/${VERSION}`, fetch: io.fetch }),
  });
  try {
    const out = (await runTool(tool, { ...p.input, network }, ctx)) as Record<string, unknown>;
    if (values.json) io.out(`${JSON.stringify(out, null, 2)}\n`);
    else io.out(`${renderHuman(p.view ? p.view(out) : out)}\n`);
    return 0;
  } catch (err) {
    const error = toPublicError(err);
    if (values.json) io.out(`${JSON.stringify({ error }, null, 2)}\n`);
    else io.err(`error [${error.code}]: ${error.message}\n`);
    return 1;
  }
}
