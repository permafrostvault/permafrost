// Seed (32 random bytes) <-> 24 words with an 8-bit checksum (BIP-39 encoding, English list included), and the
// keccak KDF that turns the seed into per-vault, per-key WOTS+ secrets. Spec: docs/SPEC.md section "Keys".
import { WORDLIST } from "./wordlist.ts";
import { concat, keccak, sha256, uN, utf8, randomBytes, toHex, type Hex } from "./bytes.ts";
import type { WotsKey } from "./wots.ts";

export function newSeed(): Uint8Array {
  return randomBytes(32);
}

/** 32 bytes -> 24 words: 256 entropy bits + first 8 bits of sha256(entropy), split into 11-bit indexes. */
export function seedToWords(seed: Uint8Array): string[] {
  if (seed.length !== 32) throw new Error("seed must be 32 bytes");
  const cs = sha256(seed)[0];
  let bits = "";
  for (const b of seed) bits += b.toString(2).padStart(8, "0");
  bits += cs.toString(2).padStart(8, "0");
  const words: string[] = [];
  for (let i = 0; i < 24; i++) words.push(WORDLIST[parseInt(bits.slice(i * 11, i * 11 + 11), 2)]);
  return words;
}

/** 24 words -> 32 bytes. Throws on an unknown word or a checksum mismatch (one wrong word is caught). */
export function wordsToSeed(input: string | string[]): Uint8Array {
  const words = (Array.isArray(input) ? input : input.trim().split(/\s+/)).map((w) => w.toLowerCase());
  if (words.length !== 24) throw new Error("expected 24 words, got " + words.length);
  let bits = "";
  for (const w of words) {
    const i = WORDLIST.indexOf(w);
    if (i < 0) throw new Error(`"${w}" is not in the word list`);
    bits += i.toString(2).padStart(11, "0");
  }
  const seed = new Uint8Array(32);
  for (let i = 0; i < 32; i++) seed[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  if (parseInt(bits.slice(256), 2) !== sha256(seed)[0]) throw new Error("checksum mismatch: a word is wrong or out of order");
  return seed;
}

const TAG_PUB = utf8("PFROST-PUB");
const TAG_KEY = utf8("PFROST-KEY");

/** pubSeed = keccak256("PFROST-PUB" ++ seed ++ uint32 vaultIndex). Public, fixed for the life of a vault. */
export function pubSeedOf(seed: Uint8Array, vaultIndex = 0): Uint8Array {
  return keccak(concat(TAG_PUB, seed, uN(vaultIndex, 4)));
}

/**
 * One-time key k of vault `vaultIndex`:
 *   keySeed = keccak256("PFROST-KEY" ++ seed ++ uint32 vaultIndex ++ uint32 k)
 *   sk[i]   = keccak256(keySeed ++ uint8 i)
 * The vault index stands in for the vault address because the address itself is derived from key 0 (CREATE2).
 * Key k signs the action at vault nonce k and commits key k + 1.
 */
export function deriveKey(seed: Uint8Array, vaultIndex: number, k: number): WotsKey {
  const keySeed = keccak(concat(TAG_KEY, seed, uN(vaultIndex, 4), uN(k, 4)));
  const sk: Uint8Array[] = [];
  for (let i = 0; i < 67; i++) sk.push(keccak(concat(keySeed, uN(i, 1))));
  keySeed.fill(0);
  return { pubSeed: pubSeedOf(seed, vaultIndex), sk };
}

export function fingerprint(seed: Uint8Array): Hex {
  return toHex(keccak(concat(utf8("PFROST-FP"), seed)).slice(0, 4));
}
