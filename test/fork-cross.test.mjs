import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { keccak256, toHex } from "viem";
import * as S from "../sdk/src/index.ts";
import * as F from "../server/fork.mjs";
import { ABI } from "../server/abi.mjs";

const dep = JSON.parse(fs.readFileSync(new URL("../config/fork.json", import.meta.url), "utf8"));
const factory = dep.PermafrostFactory.address;
const up = await F.rpc("eth_chainId").then((c) => c === "0x1237", () => false);
const bal = async (a) => BigInt(await F.rpc("eth_getBalance", [a, "latest"]));

test("SDK signature spends from a fresh vault on the fork", async (t) => {
  if (!up) return t.skip("fork not reachable");
  const seed = S.newSeed();
  const actor = "0x" + keccak256(toHex("permafrost.test." + S.toHex(seed))).slice(-40);
  await F.fund(actor);
  const k0 = S.keyInfo(seed, 0, 0);
  const vault = S.predictVault(factory, dep.implementation, k0.pkHash);
  await F.write(actor, factory, ABI.factory, "createVault", [k0.pubSeed, k0.pk], "test createVault");
  assert.equal(await F.call(vault, ABI.vault, "pkHash"), k0.pkHash);
  await F.send(actor, vault, "0x", { value: 10n ** 17n, label: "test deposit" });
  assert.equal(await bal(vault), 10n ** 17n);

  const to = "0x" + keccak256(toHex("recipient" + S.toHex(seed))).slice(-40);
  const amount = 10n ** 17n / 2n;
  const mk = (chainId) => S.signAction(seed, 0, 0n, (next) => S.withdrawDigest(chainId, vault, { asset: S.ETH, to, amount, nonce: 0n, nextPkHash: next }));

  const wrong = mk(1);
  await assert.rejects(F.write(actor, vault, ABI.vault, "withdraw", [S.ETH, to, amount, wrong.nextPkHash, wrong.sig], "wrong chain"), /reverted|revert/);
  assert.equal(await F.call(vault, ABI.vault, "nonce"), 0n);

  const good = mk(4663);
  await F.write(actor, vault, ABI.vault, "withdraw", [S.ETH, to, amount, good.nextPkHash, good.sig], "test withdraw");
  assert.equal(await F.call(vault, ABI.vault, "nonce"), 1n);
  assert.equal(await F.call(vault, ABI.vault, "pkHash"), good.nextPkHash);
  assert.equal(await bal(to), amount - S.feeOf(amount));
  assert.equal(await bal(vault), 10n ** 17n - amount);

  await assert.rejects(F.write(actor, vault, ABI.vault, "withdraw", [S.ETH, to, amount, good.nextPkHash, good.sig], "replay"), /reverted|revert/);
  assert.equal(await F.call(vault, ABI.vault, "nonce"), 1n);

  const rot = S.signAction(seed, 0, 1n, (next) => S.rotateDigest(4663, vault, 1n, next));
  await F.write(actor, vault, ABI.vault, "rotate", [rot.nextPkHash, rot.sig], "test rotate");
  assert.equal(await F.call(vault, ABI.vault, "nonce"), 2n);
});
