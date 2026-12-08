// Vault-side math the SDK needs without a node: the CREATE2 address of a vault, and the digests the vault checks.
// Must match PermafrostFactory.predict and PermafrostVault.*Digest exactly (cross-tested against the fork).
import { addr32, b32, concat, fromHex, keccak, toHex, u256, utf8, checksumAddress, type Hex } from "./bytes.ts";
import { chain, digits, pkHashOf, publicKey, sign, type Progress, type WotsKey } from "./wots.ts";
import { deriveKey } from "./seed.ts";

const th = (s: string): Uint8Array => keccak(utf8(s));
export const DOMAIN_TYPEHASH = th("Permafrost.Vault(uint256 chainId,address vault)");
export const WITHDRAW_TYPEHASH = th("Permafrost.Withdraw(address asset,address to,uint256 amount,uint256 nonce,bytes32 nextPkHash)");
export const ROTATE_TYPEHASH = th("Permafrost.Rotate(uint256 nonce,bytes32 nextPkHash)");
export const SET_RECOVERY_TYPEHASH = th("Permafrost.SetRecovery(address recovery,uint256 nonce,bytes32 nextPkHash)");
export const CANCEL_RECOVERY_TYPEHASH = th("Permafrost.CancelRecovery(uint256 nonce,bytes32 nextPkHash)");
export const ETH: Hex = "0x0000000000000000000000000000000000000000";
export const FEE_BPS = 20n;

/** Address of the EIP-1167 clone the factory creates for first-key hash `pkHash`. */
export function predictVault(factory: string, implementation: string, pkHash: string): Hex {
  const init = concat(fromHex("0x3d602d80600a3d3981f3363d3d373d3d3d363d73"), fromHex(implementation), fromHex("0x5af43d82803e903d91602b57fd5bf3"));
  const h = keccak(concat(fromHex("0xff"), fromHex(factory), b32(pkHash), keccak(init)));
  return checksumAddress(toHex(h.slice(12)));
}

export function domainSeparator(chainId: number | bigint, vault: string): Uint8Array {
  return keccak(concat(DOMAIN_TYPEHASH, u256(BigInt(chainId)), addr32(vault)));
}

export interface WithdrawReq { asset: string; to: string; amount: bigint; nonce: bigint; nextPkHash: string }

export function withdrawDigest(chainId: number | bigint, vault: string, r: WithdrawReq): Uint8Array {
  return keccak(concat(WITHDRAW_TYPEHASH, domainSeparator(chainId, vault), addr32(r.asset), addr32(r.to), u256(r.amount), u256(r.nonce), b32(r.nextPkHash)));
}

export function rotateDigest(chainId: number | bigint, vault: string, nonce: bigint, nextPkHash: string): Uint8Array {
  return keccak(concat(ROTATE_TYPEHASH, domainSeparator(chainId, vault), u256(nonce), b32(nextPkHash)));
}

export function setRecoveryDigest(chainId: number | bigint, vault: string, recovery: string, nonce: bigint, nextPkHash: string): Uint8Array {
  return keccak(concat(SET_RECOVERY_TYPEHASH, domainSeparator(chainId, vault), addr32(recovery), u256(nonce), b32(nextPkHash)));
}

export function cancelRecoveryDigest(chainId: number | bigint, vault: string, nonce: bigint, nextPkHash: string): Uint8Array {
  return keccak(concat(CANCEL_RECOVERY_TYPEHASH, domainSeparator(chainId, vault), u256(nonce), b32(nextPkHash)));
}

export const feeOf = (amount: bigint): bigint => (amount * FEE_BPS) / 10_000n;

export interface KeyInfo { index: number; pubSeed: Hex; pk: Hex[]; pkHash: Hex }

/** Public half of key k (what createVault needs for k = 0). */
export function keyInfo(seed: Uint8Array, vaultIndex: number, k: number): KeyInfo {
  const key = deriveKey(seed, vaultIndex, k);
  const pk = publicKey(key);
  const out = { index: k, pubSeed: toHex(key.pubSeed), pk: pk.map(toHex), pkHash: pkHashOf(key.pubSeed, pk) };
  key.sk.forEach((s) => s.fill(0));
  return out;
}

export interface SignedAction { digest: Hex; nextPkHash: Hex; sig: Hex[]; keyIndex: number; digits: number[] }

/**
 * Sign the action at vault nonce `nonce` with key `nonce`, committing key `nonce + 1`.
 * `digestFor(nextPkHash)` builds the digest once the next key hash is known.
 */
export function signAction(seed: Uint8Array, vaultIndex: number, nonce: bigint, digestFor: (next: Hex) => Uint8Array, onChain?: Progress): SignedAction {
  const k = Number(nonce);
  const next = keyInfo(seed, vaultIndex, k + 1).pkHash;
  const digest = digestFor(next);
  const key: WotsKey = deriveKey(seed, vaultIndex, k);
  const sig = sign(digest, key, onChain);
  key.sk.forEach((s) => s.fill(0));
  return { digest: toHex(digest), nextPkHash: next, sig, keyIndex: k, digits: digits(digest) };
}

export { chain };
