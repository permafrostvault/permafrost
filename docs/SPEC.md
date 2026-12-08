# Permafrost specification

Version 1. This document matches `sdk/src/*.ts` and `contracts/src/*.sol`. The SDK and the contracts are cross-tested against each other (`npm test`, `forge test`).

## 1. WOTS+ over keccak256

| Parameter | Value |
|---|---|
| n (hash size) | 32 bytes |
| w (Winternitz) | 16 (4-bit digits) |
| len1 | 64 (message digits) |
| len2 | 3 (checksum digits) |
| len | 67 chains |
| F | keccak256 |

**Digits.** The signed message is a 32-byte digest. Split each byte into a high nibble then a low nibble, in byte order, giving 64 digits d[0..63] (the high nibble of byte 0 is d[0]).

**Checksum.** csum = sum over i in 0..63 of (15 - d[i]). It is at most 960 (0x3C0). Append three digits: d[64] = (csum >> 8) & 15, d[65] = (csum >> 4) & 15, d[66] = csum & 15. All-zero digest gives csum 960 and digits [3, 12, 0]. All-0xFF digest gives [0, 0, 0].

**Mask.** mask(i, j) = keccak256(pubSeed ++ uint256(i * 256 + j)), where i is the chain index (0..66), j is the step (0..14), and the integer is 32 bytes big-endian.

**Chain step.** Step j of chain i maps x to F(pubSeed ++ (x XOR mask(i, j))), a keccak256 over 64 bytes. chain(x, i, from, to) applies steps j = from .. to-1.

**Keys.**
- sk[i] is a 32-byte secret, i in 0..66.
- pk[i] = chain(sk[i], i, 0, 15).
- pkHash = keccak256(pubSeed ++ pk[0] ++ ... ++ pk[66]) (32 + 67*32 bytes).

**Sign.** sig[i] = chain(sk[i], i, 0, d[i]).

**Verify.** Compute e[i] = chain(sig[i], i, d[i], 15), then pkHash' = keccak256(pubSeed ++ e[0] ++ ... ++ e[66]). The signature is valid if and only if pkHash' equals the stored pkHash. The contract never sees the public key at spend time, only its hash. `WotsVerifier.pkHashFromSig` and `wots.ts pkHashFromSig` compute the same thing.

**Why the checksum matters.** Anyone can hash a signature element forward, which raises its digit. Raising a message digit lowers 15 - d[i], so the checksum would have to go down, which needs a hash to be run backwards. The checksum digits therefore stop forgery by raising digits.

**One-time rule.** A WOTS+ key must sign once. Signing two different digests with the same key leaks enough chain elements for a forger to sign a third. The vault enforces this: each action commits the hash of the next key, and the old key is dead after use. The signer must never sign twice with one key index.

## 2. Keys from the seed

The seed is 32 random bytes from `crypto.getRandomValues`.

- pubSeed = keccak256("PFROST-PUB" ++ seed ++ uint32(vaultIndex)) (tag is the ASCII bytes of `PFROST-PUB`, integer is 4 bytes big-endian). Public, fixed for the life of the vault.
- keySeed(k) = keccak256("PFROST-KEY" ++ seed ++ uint32(vaultIndex) ++ uint32(k)).
- sk[i] = keccak256(keySeed(k) ++ uint8(i)).
- Key k signs the action at vault nonce k and commits key k+1. vaultIndex stands in for the vault address, because the address is itself derived from key 0.
- Fingerprint (for humans to compare, not secret enough to expose the seed) = first 4 bytes of keccak256("PFROST-FP" ++ seed).

## 3. 24 words

The 32-byte seed is the BIP-39 entropy encoding with the standard English list (2048 unique words). Append the first 8 bits of sha256(seed), giving 264 bits, and split into 24 groups of 11 bits, each an index into the list. Decoding rejects unknown words, a wrong word count, and any checksum mismatch, so a single wrong or swapped word is caught with probability 255/256. Words are matched case-insensitively and may be separated by any whitespace.

## 4. Typed digests

All integers are 32-byte big-endian, addresses are left-padded to 32 bytes (the same as `abi.encode`). Strings below are hashed as UTF-8.

```
DOMAIN_TYPEHASH         = keccak256("Permafrost.Vault(uint256 chainId,address vault)")
WITHDRAW_TYPEHASH       = keccak256("Permafrost.Withdraw(address asset,address to,uint256 amount,uint256 nonce,bytes32 nextPkHash)")
ROTATE_TYPEHASH         = keccak256("Permafrost.Rotate(uint256 nonce,bytes32 nextPkHash)")
SET_RECOVERY_TYPEHASH   = keccak256("Permafrost.SetRecovery(address recovery,uint256 nonce,bytes32 nextPkHash)")
CANCEL_RECOVERY_TYPEHASH= keccak256("Permafrost.CancelRecovery(uint256 nonce,bytes32 nextPkHash)")

domainSeparator = keccak256(abi.encode(DOMAIN_TYPEHASH, block.chainid, vault))
withdrawDigest  = keccak256(abi.encode(WITHDRAW_TYPEHASH, domainSeparator, asset, to, amount, nonce, nextPkHash))
rotateDigest    = keccak256(abi.encode(ROTATE_TYPEHASH, domainSeparator, nonce, nextPkHash))
setRecoveryDigest    = keccak256(abi.encode(SET_RECOVERY_TYPEHASH, domainSeparator, recovery, nonce, nextPkHash))
cancelRecoveryDigest = keccak256(abi.encode(CANCEL_RECOVERY_TYPEHASH, domainSeparator, nonce, nextPkHash))
```

asset = address(0) means ETH. The digest binds chain, vault, recipient, amount, nonce and the next key, so a signature cannot be replayed on another chain, another vault, or another nonce, and a relayer cannot change any field. `nextPkHash` must be non-zero and different from the current pkHash.

## 5. Vault address (CREATE2 clone)

The factory deploys an EIP-1167 minimal proxy of the vault implementation with CREATE2.

```
initCode = 0x3d602d80600a3d3981f3363d3d373d3d3d363d73 ++ implementation(20 bytes) ++ 0x5af43d82803e903d91602b57fd5bf3
salt     = pkHash of the first one-time key (key 0)
vault    = last 20 bytes of keccak256(0xff ++ factory ++ salt ++ keccak256(initCode))
```

`createVault(pubSeed, pk[67])` computes the salt itself from the full first public key, so a front-runner can only create the identical vault. The address is known before deployment, so funds can be sent to it first. The vault address never changes when keys rotate. `PermafrostFactory.predict(pkHash)` and `predictVault` in the SDK agree.

## 6. Deposits, caps, fee

- ETH is accepted by a plain transfer. `depositToken(asset, amount)` pulls a listed ERC-20 (approve first). Any ERC-20 can also be sent directly and withdrawn the same way, but direct sends are not capped or announced.
- While the code is unaudited, each vault has a per-asset balance cap, fixed in the factory constructor (no admin can change it). On the fork:
  - ETH 10, WETH 10, USDG 25,000.
  - 12 stock tokens (TSLA, NVDA, AAPL, GOOGL, AMZN, META, MSFT, AMD, COIN, MSTR, PLTR, SPY): 100 each.
  - The authoritative list is `caps` in `config/fork.json`. A deposit that pushes the balance over the cap reverts (`CapExceeded`). Unlisted assets cannot use `depositToken`.
- Fee: 20 bps (0.20 percent) of each withdrawal, `fee = amount * 20 / 10000` rounded down, sent to `PermafrostReserve`. The recipient gets amount minus fee. Recovery payouts carry no fee.

## 7. Actions

- `withdraw(asset, to, amount, nextPkHash, sig)`: spend, consume key, commit next key.
- `rotate(nextPkHash, sig)`: consume key and commit the next one without spending (use after a possible key leak).
- `setRecovery`, `cancelRecovery`: see below.
- Anyone may submit the transaction. The submitting ECDSA account has no power over the funds.
- There is no `execute`, no arbitrary call, no admin, no upgrade.

## 8. Optional recovery (off by default)

- Default: no recovery address. Lose the 24 words and the funds are gone.
- `setRecovery(address, nextPkHash, sig)` sets (or clears with address(0)) an ECDSA recovery address, authorised by a WOTS+ signature.
- The recovery address calls `startRecovery()`. After 30 days (`RECOVERY_DELAY`) it calls `finishRecovery(asset)` and takes the whole balance of that asset.
- Any valid WOTS+ action (withdraw, rotate, setRecovery, cancelRecovery) during the delay cancels the pending recovery.
- Trade-off: the recovery address is an ECDSA key, so while it is set, the vault is only as quantum-safe as that key during a recovery window. Leave it off unless you accept that.

## 9. Reserve, buy and burn

`PermafrostReserve` collects the fees. `buyAndBurn(i, amountIn, minOut)` reverts (`BuyAndBurnNotLive`) until the deployer calls `setToken(token, paths)` once; a second call reverts (`TokenAlreadySet`). After that, anyone may call it to swap reserve funds along a fixed Uniswap v3 path into the token and send the result to the dead address. Before launch the fees just accumulate.

## 10. Backup file

Optional, never required. JSON, version 1:

```
{
  "format": "permafrost-seed",
  "version": 1,
  "kdf": { "name": "PBKDF2-SHA256", "iterations": 600000, "salt": "0x<16 bytes>" },
  "cipher": { "name": "AES-256-GCM", "iv": "0x<12 bytes>" },
  "data": "0x<32 byte seed encrypted, plus 16 byte GCM tag>",
  "fingerprint": "0x<4 bytes>"
}
```

The key is PBKDF2-SHA256 of the password (UTF-8, at least 10 characters) with the salt and the stored iteration count. Encryption uses WebCrypto and runs on the device. A wrong password or a damaged file fails the GCM tag check.

## 11. Security scope

- Vault spend authority is post-quantum: spending needs a WOTS+ signature, whose security rests on keccak256 preimage and second-preimage resistance.
- Not covered: Robinhood Chain consensus, the sequencer and the bridge stay ECDSA-based and are outside this project. The ECDSA key that pays gas for a transaction has no authority over the vault. The optional recovery address is ECDSA by design.
- A one-time key must never sign twice. Do not sign two different actions at the same nonce. The SDK derives key k from the vault nonce and the vault consumes it on use.
- The 24 words are the only secret. Anyone who has them can spend. Write them on paper, offline.
- The contracts are unaudited and deposit-capped. Use small amounts.
