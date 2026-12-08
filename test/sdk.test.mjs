import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as S from "../sdk/src/index.ts";
import * as F from "../server/fork.mjs";
import { ABI } from "../server/abi.mjs";

const seed = new Uint8Array(32).map((_, i) => i + 1);
const digest = S.keccak(S.utf8("permafrost test digest"));
const key0 = S.deriveKey(seed, 0, 0);
const pk0 = S.publicKey(key0);
const pkHash0 = S.pkHashOf(key0.pubSeed, pk0);
const sig0 = S.sign(digest, key0);
const dep = JSON.parse(fs.readFileSync(new URL("../config/fork.json", import.meta.url), "utf8"));
const factory = dep.PermafrostFactory.address, impl = dep.implementation;
const forkUp = await F.rpc("eth_chainId").then((c) => c === "0x1237", () => false);

test("sign/verify roundtrip", () => {
  assert.equal(S.verify(digest, sig0, key0.pubSeed, pkHash0), true);
});

test("fixed vectors are pinned", () => {
  assert.equal(pkHash0, "0xe06b79c61a493867f3d04544983cd2aa78fbeed3c1759884c538a1629c96e360");
  assert.equal(S.toHex(digest), "0xfe7d90b65655e42fbc0f4958652c7963dacec6bb5f50b1349065317f1bd452c5");
  assert.equal(sig0[0], "0xd6f65cfc294f5451f3749cad59d002d1fa692c6ffe9b9ac3d6bb1db8ad6771e6");
  assert.equal(sig0[66], "0xaba5894d42c88cad40a333a5f881a0d05218daf4ce0153f32c118fcbb95131b9");
  assert.equal(S.predictVault(factory, impl, pkHash0), "0x441E47B12E6279802f8636c18f0Eb7E31Dd40550");
  assert.equal(S.seedToWords(seed).join(" "), "absurd avoid scissors anxiety gather lottery category door army half long cage bachelor another expect people blade school educate curtain scrub monitor lady beyond");
});

const flip = (hex, bit) => {
  const b = S.fromHex(hex);
  b[bit >> 3] ^= 1 << (bit & 7);
  return S.toHex(b);
};

test("every bit flip in 3 elements, plus a random bit in every element, fails", () => {
  const check = (i, bit) => {
    const s = sig0.slice();
    s[i] = flip(s[i], bit);
    assert.equal(S.verify(digest, s, key0.pubSeed, pkHash0), false, `element ${i} bit ${bit}`);
  };
  for (const i of [0, 33, 66]) for (let bit = 0; bit < 256; bit++) check(i, bit);
  for (let i = 0; i < 67; i++) check(i, S.randomBytes(1)[0]);
});

test("message flip, pk flip, wrong pubSeed fail", () => {
  const m = digest.slice(); m[5] ^= 1;
  assert.equal(S.verify(m, sig0, key0.pubSeed, pkHash0), false);
  assert.equal(S.verify(digest, sig0, key0.pubSeed, flip(pkHash0, 7)), false);
  assert.equal(S.verify(digest, sig0, S.keccak(key0.pubSeed), pkHash0), false);
  const bad = pk0.slice(); bad[10] = S.fromHex(flip(S.toHex(bad[10]), 1));
  assert.notEqual(S.pkHashOf(key0.pubSeed, bad), pkHash0);
});

test("digits checksum math", () => {
  assert.deepEqual(S.digits(new Uint8Array(32)).slice(64), [3, 12, 0]);
  assert.deepEqual(S.digits(new Uint8Array(32).fill(255)).slice(64), [0, 0, 0]);
  assert.equal(S.digits(new Uint8Array(32)).length, 67);
  assert.throws(() => S.digits(new Uint8Array(31)));
  const d = S.digits(digest);
  const sum = d.slice(0, 64).reduce((a, x) => a + 15 - x, 0);
  assert.equal((d[64] << 8) | (d[65] << 4) | d[66], sum);
});

test("words roundtrip, wrong word fails, wordlist is 2048 unique", () => {
  const s = S.newSeed();
  const w = S.seedToWords(s);
  assert.equal(w.length, 24);
  assert.deepEqual(S.wordsToSeed(w.join(" ")), s);
  const bad = w.slice(); bad[3] = bad[3] === "abandon" ? "ability" : "abandon";
  assert.throws(() => S.wordsToSeed(bad), /checksum/);
  assert.throws(() => S.wordsToSeed(["notaword", ...w.slice(1)]), /word list/);
  assert.throws(() => S.wordsToSeed(w.slice(1)), /24/);
  assert.equal(S.WORDLIST.length, 2048);
  assert.equal(new Set(S.WORDLIST).size, 2048);
});

test("deriveKey is deterministic and differs per vault and key index", () => {
  const a = S.deriveKey(seed, 0, 0), a2 = S.deriveKey(seed, 0, 0), b = S.deriveKey(seed, 1, 0), c = S.deriveKey(seed, 0, 1);
  assert.deepEqual(a.sk, a2.sk);
  assert.notEqual(S.toHex(a.sk[0]), S.toHex(b.sk[0]));
  assert.notEqual(S.toHex(a.sk[0]), S.toHex(c.sk[0]));
  assert.notEqual(S.toHex(a.pubSeed), S.toHex(b.pubSeed));
  assert.equal(S.toHex(a.pubSeed), S.toHex(c.pubSeed));
});

test("feeOf", () => {
  assert.equal(S.feeOf(10000n), 20n);
  assert.equal(S.feeOf(99n), 0n);
});

test("backup encrypt/decrypt roundtrip, wrong password fails", async () => {
  const f = await S.encryptSeed(seed, "correct horse battery", S.fingerprint(seed), 1000);
  assert.deepEqual(await S.decryptSeed(f, "correct horse battery"), seed);
  await assert.rejects(S.decryptSeed(f, "wrong password!!"), /wrong password/);
  await assert.rejects(S.encryptSeed(seed, "short", "x", 1000), /10 characters/);
});

test("predictVault matches factory.predict and the fork demo vault", { skip: !forkUp && "fork not reachable" }, async () => {
  const onchain = await F.call(factory, ABI.factory, "predict", [pkHash0]);
  assert.equal(onchain.toLowerCase(), S.predictVault(factory, impl, pkHash0).toLowerCase());
  const run = JSON.parse(fs.readFileSync(new URL("../data/fork-run.json", import.meta.url), "utf8"));
  const k = S.keyInfo(S.fromHex(F.DEMO_SEED), 0, 0);
  assert.equal(k.pkHash, run.create.firstPkHash);
  assert.equal(S.predictVault(factory, impl, k.pkHash), run.vault);
});

test("typed digests match the on-chain views", { skip: !forkUp && "fork not reachable" }, async () => {
  const run = JSON.parse(fs.readFileSync(new URL("../data/fork-run.json", import.meta.url), "utf8"));
  const v = run.vault, to = F.RECIPIENT, next = pkHash0;
  const req = { asset: S.ETH, to, amount: 12345n, nonce: 7n, nextPkHash: next };
  const hx = (u) => S.toHex(u);
  assert.equal(await F.call(v, ABI.vault, "withdrawDigest", [req.asset, to, req.amount, req.nonce, next]), hx(S.withdrawDigest(4663, v, req)));
  assert.equal(await F.call(v, ABI.vault, "rotateDigest", [7n, next]), hx(S.rotateDigest(4663, v, 7n, next)));
  assert.equal(await F.call(v, ABI.vault, "setRecoveryDigest", [to, 7n, next]), hx(S.setRecoveryDigest(4663, v, to, 7n, next)));
  assert.equal(await F.call(v, ABI.vault, "cancelRecoveryDigest", [7n, next]), hx(S.cancelRecoveryDigest(4663, v, 7n, next)));
});
