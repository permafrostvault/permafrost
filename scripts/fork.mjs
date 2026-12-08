// npm run fork: read-only mainnet proxy (:8581) + anvil fork of Robinhood Chain mainnet (:8580), then
//   - first run: deploy PermafrostReserve + PermafrostFactory and record a "fork run": a public demo vault is created,
//     funded, and spends with real WOTS+ signatures from the SDK (withdraw ETH, rotate, withdraw USDG). The numbers on
//     the site (pkHash before/after, nonce, gas, tx hashes) come from data/fork-run.json written here.
//   - later runs: re-fork at the newest mainnet block and replay data/journal.jsonl (same addresses, same history).
// Never touches mainnet state. `--fresh` wipes the journal and deploys again.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { encodeFunctionData, formatEther } from "viem";
import { startMainnetProxy } from "./rpc-proxy.mjs";
import { ABI, ERC20_ABI, writeBrowserAbi } from "../server/abi.mjs";
import * as F from "../server/fork.mjs";
import { fromHex, keyInfo, signAction, withdrawDigest, rotateDigest, predictVault, ETH } from "../sdk/src/index.ts";

const ANVIL = process.env.ANVIL || "anvil";
const fresh = process.argv.includes("--fresh");
const log = (m) => console.log(`[fork] ${m}`);

await startMainnetProxy(8581);
log("mainnet proxy (read-only) on :8581");
const anvil = spawn(ANVIL, ["--fork-url", F.MAINNET_PROXY, "--port", "8580", "--chain-id", "4663", "--auto-impersonate", "--silent", "--timeout", "60000", ...(process.env.ANVIL_ARGS || "").split(" ").filter(Boolean)], { stdio: "inherit" });
process.on("SIGINT", () => { anvil.kill(); process.exit(0); });
process.on("exit", () => anvil.kill());
for (let i = 0; ; i++) {
  try { await F.rpc("eth_chainId"); break; } catch { if (i > 120) throw new Error("anvil did not start"); await new Promise((t) => setTimeout(t, 500)); }
}
log(`anvil fork on :8580 at block ${Number(await F.rpc("eth_blockNumber"))}`);
writeBrowserAbi();

if (fresh) for (const f of [F.JOURNAL, F.FORK_RUN_FILE]) if (fs.existsSync(f)) fs.rmSync(f);
if (fs.existsSync(F.JOURNAL) && F.deployment() && F.forkRun()) {
  await F.refresh(log);
} else {
  if (fs.existsSync(F.JOURNAL)) fs.rmSync(F.JOURNAL);
  await seed();
}
log(`ready: PermafrostFactory ${F.deployment().PermafrostFactory.address}`);
fs.writeFileSync(F.DATA + "/fork.pid", String(process.pid));

async function seed() {
  F.writeForkState({ forkBlock: Number(await F.rpc("eth_blockNumber")), seededAt: Math.floor(Date.now() / 1000), replayed: 0 });
  const dep = await F.deploy();
  const factory = dep.PermafrostFactory.address;
  log(`deployed: factory ${factory}, reserve ${dep.PermafrostReserve.address}, implementation ${dep.implementation}`);
  await F.fund(F.RELAYER);
  await F.fund(F.DEPOSITOR);

  const seedBytes = fromHex(F.DEMO_SEED);
  const k0 = keyInfo(seedBytes, 0, 0);
  const predicted = predictVault(factory, dep.implementation, k0.pkHash);
  const rcCreate = await F.write(F.RELAYER, factory, ABI.factory, "createVault", [k0.pubSeed, k0.pk], "createVault (demo)");
  const vault = (await F.call(factory, ABI.factory, "vaults", [0n]));
  if (vault.toLowerCase() !== predicted.toLowerCase()) throw new Error("SDK predicted address differs from the factory");
  log(`demo vault ${vault} (SDK predicted the same address before deployment), gas ${Number(BigInt(rcCreate.gasUsed))}`);

  const rcDep = await F.send(F.DEPOSITOR, vault, "0x", { value: 10n ** 18n, label: "deposit 1 ETH (demo)" });
  await F.faucetToken(F.USDG, F.DEPOSITOR, 1_000n * 10n ** 6n);
  await F.write(F.DEPOSITOR, F.USDG, ERC20_ABI, "approve", [vault, 500n * 10n ** 6n], "approve USDG (demo)");
  const rcDepT = await F.write(F.DEPOSITOR, vault, ABI.vault, "depositToken", [F.USDG, 500n * 10n ** 6n], "depositToken 500 USDG (demo)");

  const steps = [];
  async function spend(kind, asset, amount) {
    const nonce = await F.call(vault, ABI.vault, "nonce");
    const pkBefore = await F.call(vault, ABI.vault, "pkHash");
    const t0 = performance.now();
    const s = kind === "withdraw"
      ? signAction(seedBytes, 0, nonce, (next) => withdrawDigest(4663, vault, { asset, to: F.RECIPIENT, amount, nonce, nextPkHash: next }))
      : signAction(seedBytes, 0, nonce, (next) => rotateDigest(4663, vault, nonce, next));
    const signMs = performance.now() - t0;
    const data = kind === "withdraw"
      ? encodeFunctionData({ abi: ABI.vault, functionName: "withdraw", args: [asset, F.RECIPIENT, amount, s.nextPkHash, s.sig] })
      : encodeFunctionData({ abi: ABI.vault, functionName: "rotate", args: [s.nextPkHash, s.sig] });
    const rc = await F.send(F.RELAYER, vault, data, { label: `${kind} nonce ${nonce} (demo)` });
    const pkAfter = await F.call(vault, ABI.vault, "pkHash");
    const step = {
      kind, asset: asset ?? null, amount: (amount ?? 0n).toString(), to: F.RECIPIENT, nonceBefore: Number(nonce), nonceAfter: Number(await F.call(vault, ABI.vault, "nonce")),
      pkHashBefore: pkBefore, pkHashAfter: pkAfter, committedNext: s.nextPkHash, digest: s.digest, digits: s.digits,
      sigFirst: s.sig.slice(0, 3), gasUsed: Number(BigInt(rc.gasUsed)), tx: rc.transactionHash, block: Number(BigInt(rc.blockNumber)),
      calldataBytes: (data.length - 2) / 2, signMsNode: Math.round(signMs), submittedBy: F.RELAYER,
    };
    steps.push(step);
    log(`${kind} nonce ${step.nonceBefore} -> ${step.nonceAfter}, gas ${step.gasUsed}, pkHash ${pkBefore.slice(0, 10)} -> ${pkAfter.slice(0, 10)}`);
  }
  await spend("withdraw", ETH, 25n * 10n ** 16n);
  await spend("rotate");
  await spend("withdraw", F.USDG, 100n * 10n ** 6n);

  const run = {
    label: "fork run", note: "Local anvil fork of Robinhood Chain mainnet. Demo vault from a PUBLIC fork-only seed. Not mainnet.",
    at: new Date().toISOString(), forkBlock: F.readForkState().forkBlock, vault, factory, predicted,
    create: { tx: rcCreate.transactionHash, gasUsed: Number(BigInt(rcCreate.gasUsed)), firstPkHash: k0.pkHash, pubSeed: k0.pubSeed },
    deposits: [{ asset: "ETH", amount: "1000000000000000000", tx: rcDep.transactionHash }, { asset: "USDG", amount: "500000000", tx: rcDepT.transactionHash, gasUsed: Number(BigInt(rcDepT.gasUsed)) }],
    steps,
    reserveEth: formatEther(BigInt(await F.rpc("eth_getBalance", [dep.PermafrostReserve.address, "latest"]))),
  };
  fs.writeFileSync(F.FORK_RUN_FILE, JSON.stringify(run, null, 2));
  log("fork run written to data/fork-run.json");
}
