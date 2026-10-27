// SPDX-License-Identifier: Apache-2.0
//
// Minimal Solidity ABI encoding and decoding for read_contract: static types
// (address, bool, uintN, intN, bytesN) plus string and bytes. Arrays and
// tuples are not supported; pass raw calldata for those.

import { keccak_256 } from "@noble/hashes/sha3.js";
import { ToolError } from "./errors.js";

const enc = new TextEncoder();
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

function fromHexStrict(s: string, what: string): Uint8Array {
  const clean = s.replace(/^0x/i, "");
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) throw new ToolError("INVALID_INPUT", `${what} must be hex.`);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const TYPE_RE = /^(address|bool|string|bytes|bytes([1-9]|[12]\d|3[0-2])|u?int(8|16|24|32|40|48|56|64|72|80|88|96|104|112|120|128|136|144|152|160|168|176|184|192|200|208|216|224|232|240|248|256)?)$/;

export function parseSignature(sig: string): { name: string; types: string[] } {
  const m = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^()]*)\)\s*$/.exec(sig);
  if (!m) throw new ToolError("INVALID_INPUT", 'function must look like "balanceOf(address)".');
  const types = m[2]!.trim() === "" ? [] : m[2]!.split(",").map((t) => canonicalType(t.trim()));
  return { name: m[1]!, types };
}

export function canonicalType(t: string): string {
  const c = t === "uint" ? "uint256" : t === "int" ? "int256" : t;
  if (!TYPE_RE.test(c)) {
    throw new ToolError("INVALID_INPUT", `ABI type "${t.slice(0, 40)}" is not supported here; pass raw calldata in "data" instead.`);
  }
  return c;
}

export function selector(name: string, types: string[]): string {
  return hex(keccak_256(enc.encode(`${name}(${types.join(",")})`)).subarray(0, 4));
}

function word(n: bigint): string {
  return (n & ((1n << 256n) - 1n)).toString(16).padStart(64, "0");
}

function padRight(b: Uint8Array): string {
  const h = hex(b);
  const len = Math.ceil(b.length / 32) * 32 * 2;
  return h.padEnd(len, "0");
}

function encodeStatic(type: string, value: unknown): string {
  if (type === "address") {
    if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value)) throw new ToolError("INVALID_INPUT", "address arguments must be 0x followed by 40 hex characters.");
    return value.slice(2).toLowerCase().padStart(64, "0");
  }
  if (type === "bool") {
    if (value === true || value === "true") return word(1n);
    if (value === false || value === "false") return word(0n);
    throw new ToolError("INVALID_INPUT", "bool arguments must be true or false.");
  }
  if (type.startsWith("bytes")) {
    const size = Number(type.slice(5));
    const b = fromHexStrict(String(value), `${type} argument`);
    if (b.length !== size) throw new ToolError("INVALID_INPUT", `${type} arguments must be exactly ${size} bytes.`);
    return padRight(b);
  }
  const bits = BigInt(type.replace(/^u?int/, "") || "256");
  let n: bigint;
  try {
    n = BigInt(typeof value === "number" ? Math.trunc(value) : String(value));
  } catch {
    throw new ToolError("INVALID_INPUT", `${type} arguments must be integers (decimal or 0x hex string).`);
  }
  if (type.startsWith("u")) {
    if (n < 0n || n >= 1n << bits) throw new ToolError("INVALID_INPUT", `${type} argument out of range.`);
  } else if (n < -(1n << (bits - 1n)) || n >= 1n << (bits - 1n)) {
    throw new ToolError("INVALID_INPUT", `${type} argument out of range.`);
  }
  return word(n);
}

/** Calldata for `sig` with `args`. */
export function encodeCall(sig: string, args: unknown[]): string {
  const { name, types } = parseSignature(sig);
  if (args.length !== types.length) throw new ToolError("INVALID_INPUT", `${name} takes ${types.length} argument(s), got ${args.length}.`);
  const head: string[] = [];
  const tail: string[] = [];
  let tailOffset = types.length * 32;
  types.forEach((t, i) => {
    if (t === "string" || t === "bytes") {
      const b = t === "string" ? enc.encode(String(args[i])) : fromHexStrict(String(args[i]), "bytes argument");
      head.push(word(BigInt(tailOffset)));
      const chunk = word(BigInt(b.length)) + padRight(b);
      tail.push(chunk);
      tailOffset += chunk.length / 2;
    } else {
      head.push(encodeStatic(t, args[i]));
    }
  });
  return `0x${selector(name, types)}${head.join("")}${tail.join("")}`;
}

/** Decode return data for `types`. Values are strings (numbers as decimal). */
export function decodeResult(types: string[], data: string): (string | boolean)[] {
  const b = fromHexStrict(data, "return data");
  const ct = types.map(canonicalType);
  if (b.length < ct.length * 32) throw new ToolError("INVALID_INPUT", "The return data is shorter than the declared return types.");
  const readWord = (off: number) => {
    if (off + 32 > b.length) throw new ToolError("INVALID_INPUT", "The return data does not match the declared return types.");
    return b.subarray(off, off + 32);
  };
  const toBig = (w: Uint8Array) => BigInt(`0x${hex(w) || "0"}`);
  return ct.map((t, i) => {
    const w = readWord(i * 32);
    if (t === "address") return `0x${hex(w.subarray(12))}`;
    if (t === "bool") return toBig(w) !== 0n;
    if (t === "string" || t === "bytes") {
      const off = Number(toBig(w));
      const len = Number(toBig(readWord(off)));
      if (off + 32 + len > b.length) throw new ToolError("INVALID_INPUT", "The return data does not match the declared return types.");
      const body = b.subarray(off + 32, off + 32 + len);
      return t === "string" ? new TextDecoder().decode(body) : `0x${hex(body)}`;
    }
    if (t.startsWith("bytes")) return `0x${hex(w.subarray(0, Number(t.slice(5))))}`;
    let n = toBig(w);
    if (t.startsWith("int")) {
      const bits = BigInt(t.slice(3) || "256");
      n = BigInt.asIntN(Number(bits), n);
    }
    return n.toString();
  });
}
