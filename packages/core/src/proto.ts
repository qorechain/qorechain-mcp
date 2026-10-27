// SPDX-License-Identifier: Apache-2.0
//
// Protobuf encoding for the messages prepare_transfer builds: MsgSend, TxBody,
// AuthInfo. TxRaw, Any and SignDoc come from QoreSign.

import { encodeAny } from "@qorechain/qoresign";

function varint(value: bigint | number): number[] {
  let v = BigInt(value);
  const out: number[] = [];
  while (v > 0x7fn) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

const tag = (field: number, wire: number) => Uint8Array.from(varint((field << 3) | wire));

function bytesField(field: number, value: Uint8Array): Uint8Array {
  return concat([tag(field, 2), Uint8Array.from(varint(value.length)), value]);
}

function stringField(field: number, value: string): Uint8Array {
  if (value === "") return new Uint8Array();
  return bytesField(field, new TextEncoder().encode(value));
}

function uintField(field: number, value: bigint | number): Uint8Array {
  if (BigInt(value) === 0n) return new Uint8Array();
  return concat([tag(field, 0), Uint8Array.from(varint(value))]);
}

export interface Coin {
  denom: string;
  amount: string;
}

function encodeCoin(c: Coin): Uint8Array {
  return concat([stringField(1, c.denom), stringField(2, c.amount)]);
}

export const MSG_SEND_TYPE_URL = "/cosmos.bank.v1beta1.MsgSend";

export function encodeMsgSend(m: { fromAddress: string; toAddress: string; amount: Coin[] }): Uint8Array {
  return concat([
    stringField(1, m.fromAddress),
    stringField(2, m.toAddress),
    ...m.amount.map((c) => bytesField(3, encodeCoin(c))),
  ]);
}

export function encodeTxBody(b: { messages: { typeUrl: string; value: Uint8Array }[]; memo?: string; timeoutHeight?: bigint }): Uint8Array {
  return concat([
    ...b.messages.map((m) => bytesField(1, encodeAny(m))),
    stringField(2, b.memo ?? ""),
    uintField(3, b.timeoutHeight ?? 0n),
  ]);
}

export const SIGN_MODE_DIRECT = 1;

export function encodeAuthInfo(a: {
  publicKey?: { typeUrl: string; key: Uint8Array };
  sequence: bigint;
  fee: { amount: Coin[]; gasLimit: bigint };
}): Uint8Array {
  const pk = a.publicKey ? bytesField(1, encodeAny({ typeUrl: a.publicKey.typeUrl, value: bytesField(1, a.publicKey.key) })) : new Uint8Array();
  const modeInfo = bytesField(2, bytesField(1, uintField(1, SIGN_MODE_DIRECT)));
  const signerInfo = concat([pk, modeInfo, uintField(3, a.sequence)]);
  const fee = concat([...a.fee.amount.map((c) => bytesField(1, encodeCoin(c))), uintField(2, a.fee.gasLimit)]);
  return concat([bytesField(1, signerInfo), bytesField(2, fee)]);
}
