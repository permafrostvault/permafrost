// WOTS+ over keccak256, n = 32, w = 16, 67 chains. Byte-for-byte the scheme in docs/SPEC.md and
// contracts/src/WotsVerifier.sol.
import { concat, keccak, toHex, fromHex, u256, type Hex } from "./bytes.ts";

export const N = 32;
export const W = 16;
export const LEN1 = 64;
export const LEN2 = 3;
export const LEN = 67;

export interface WotsKey {
  pubSeed: Uint8Array; // 32 bytes, public
  sk: Uint8Array[]; // 67 x 32 bytes, secret
}

/** The 67 base-16 digits: 64 message nibbles (high first) + 3 checksum nibbles. */
export function digits(msgHash: Uint8Array): number[] {
  if (msgHash.length !== 32) throw new Error("message hash must be 32 bytes");
  const d: number[] = [];
  let csum = 0;
  for (let i = 0; i < 32; i++) { d.push(msgHash[i] >> 4, msgHash[i] & 15); }
  for (let i = 0; i < LEN1; i++) csum += 15 - d[i];
  d.push((csum >> 8) & 15, (csum >> 4) & 15, csum & 15);
  return d;
}

/** mask(i, j) = keccak256(pubSeed ++ uint256(i << 8 | j)) */
export function mask(pubSeed: Uint8Array, i: number, j: number): Uint8Array {
  return keccak(concat(pubSeed, u256((i << 8) | j)));
}

/** Walk chain i of value x from position `from` to `to` (to <= 15). */
export function chain(x: Uint8Array, i: number, from: number, to: number, pubSeed: Uint8Array): Uint8Array {
  const buf = new Uint8Array(64);
  buf.set(pubSeed, 0);
  let cur = x;
  for (let j = from; j < to; j++) {
    const m = mask(pubSeed, i, j);
    for (let k = 0; k < 32; k++) buf[32 + k] = cur[k] ^ m[k];
    cur = keccak(buf);
  }
  return cur;
}

export function publicKey(key: WotsKey): Uint8Array[] {
  return key.sk.map((s, i) => chain(s, i, 0, 15, key.pubSeed));
}

export function pkHashOf(pubSeed: Uint8Array, pk: Uint8Array[]): Hex {
  if (pk.length !== LEN) throw new Error("public key must have 67 elements");
  return toHex(keccak(concat(pubSeed, ...pk)));
}

export type Progress = (chainIndex: number, digit: number) => void;

/** Sign a 32-byte digest. `onChain` fires after each of the 67 chains (for progress UIs). */
export function sign(msgHash: Uint8Array, key: WotsKey, onChain?: Progress): Hex[] {
  const d = digits(msgHash);
  return key.sk.map((s, i) => {
    const v = toHex(chain(s, i, 0, d[i], key.pubSeed));
    onChain?.(i, d[i]);
    return v;
  });
}

/** Recompute the public key hash a signature implies. Valid iff it equals the signer's pkHash. */
export function pkHashFromSig(msgHash: Uint8Array, sig: (Hex | Uint8Array)[], pubSeed: Uint8Array): Hex {
  if (sig.length !== LEN) throw new Error("signature must have 67 elements");
  const d = digits(msgHash);
  const ends = sig.map((s, i) => chain(typeof s === "string" ? fromHex(s) : s, i, d[i], 15, pubSeed));
  return pkHashOf(pubSeed, ends);
}

export function verify(msgHash: Uint8Array, sig: (Hex | Uint8Array)[], pubSeed: Uint8Array, pkHash: Hex): boolean {
  return pkHashFromSig(msgHash, sig, pubSeed).toLowerCase() === pkHash.toLowerCase();
}
