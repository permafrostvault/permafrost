#!/usr/bin/env node
// permafrost CLI: create, inspect, withdraw from and rotate a Permafrost vault. FORK ONLY: refuses any rpc that is not
// 127.0.0.1 / localhost. Transactions are sent from the fork relayer account (auto-impersonated by anvil).
import fs from "node:fs";
import { encodeFunctionData, decodeFunctionResult, parseAbi, parseUnits, formatUnits, numberToHex } from "viem";
import * as S from "../src/index.ts";

const ROOT = new URL("../../", import.meta.url);
const HELP = `permafrost - post-quantum vault CLI (local fork only, never mainnet)

  permafrost new                                   make a seed: 24 words, fingerprint, vault address
  permafrost address  --words "..."                vault address for these words
  permafrost create   --words "..."                deploy the vault on the fork
  permafrost status   --vault 0x..                 nonce, pkHash, balances
  permafrost withdraw --words "..." --vault 0x.. --asset eth|0x.. --to 0x.. --amount 0.1
  permafrost rotate   --words "..." --vault 0x..   move to the next one-time key without spending

Words: --words "w1 ... w24", or --words-file path, or env PERMAFROST_WORDS.
Options: --rpc http://127.0.0.1:8580 (only localhost/127.0.0.1 accepted), --index N (vault index, default 0), --help
Each one-time key signs once. Write the 24 words on paper; they are the only way back in.`;

const ABI = parseAbi([
  "function createVault(bytes32 pubSeed, bytes32[67] pk) returns (address)",
  "function predict(bytes32 pkHash) view returns (address)",
  "function withdraw(address asset, address to, uint256 amount, bytes32 nextPkHash, bytes32[67] sig)",
  "function rotate(bytes32 nextPkHash, bytes32[67] sig)",
  "function nonce() view returns (uint256)",
  "function pkHash() view returns (bytes32)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function balanceOf(address) view returns (uint256)",
]);

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const k = argv[i].slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) out[k] = true;
      else { out[k] = next; i++; }
    } else out._.push(argv[i]);
  }
  return out;
}

const fail = (m) => { process.stderr.write("error: " + m + "\n"); process.exit(1); };

let rpcUrl = "http://127.0.0.1:8580";
let reqId = 0;
async function rpc(method, params = []) {
  const r = await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++reqId, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
async function view(to, fn, args = []) {
  const data = await rpc("eth_call", [{ to, data: encodeFunctionData({ abi: ABI, functionName: fn, args }) }, "latest"]);
  return decodeFunctionResult({ abi: ABI, functionName: fn, data });
}
async function sendTx(from, to, fn, args) {
  const hash = await rpc("eth_sendTransaction", [{ from, to, data: encodeFunctionData({ abi: ABI, functionName: fn, args }), gas: numberToHex(8_000_000n) }]);
  for (let i = 0; i < 400; i++) {
    const rc = await rpc("eth_getTransactionReceipt", [hash]);
    if (rc) {
      if (rc.status !== "0x1") throw new Error("transaction reverted: " + hash);
      return { hash, gasUsed: Number(BigInt(rc.gasUsed)) };
    }
    await new Promise((t) => setTimeout(t, 50));
  }
  throw new Error("no receipt for " + hash);
}

function loadSeed(a) {
  let w = a.words && a.words !== true ? a.words : null;
  if (!w && a["words-file"]) w = fs.readFileSync(a["words-file"], "utf8");
  if (!w) w = process.env.PERMAFROST_WORDS;
  if (!w) fail("no words: use --words, --words-file or PERMAFROST_WORDS");
  try { return S.wordsToSeed(w); } catch (e) { fail(e.message); }
}

const addrOk = (x) => /^0x[0-9a-fA-F]{40}$/.test(x || "");
const deployment = () => JSON.parse(fs.readFileSync(new URL("config/fork.json", ROOT), "utf8"));
const vaultOf = (seed, idx, dep) => {
  const k = S.keyInfo(seed, idx, 0);
  return { k, vault: S.predictVault(dep.PermafrostFactory.address, dep.implementation, k.pkHash) };
};

async function cmdNew(a, dep, idx) {
  const seed = S.newSeed();
  const { vault } = vaultOf(seed, idx, dep);
  console.log("WRITE THESE 24 WORDS DOWN ON PAPER. They are the only way to open your vault. Anyone who sees them can spend from it.\n");
  const w = S.seedToWords(seed);
  for (let i = 0; i < 24; i += 6) console.log(w.slice(i, i + 6).map((x, j) => String(i + j + 1).padStart(2) + ". " + x.padEnd(10)).join(" "));
  console.log("\nfingerprint:     " + S.fingerprint(seed));
  console.log("vault address:   " + vault);
  console.log("\n(fork only. Nothing was sent. Run `permafrost create --words ...` to deploy the vault on the local fork.)");
}

async function cmdAddress(a, dep, idx) {
  const seed = loadSeed(a);
  const { vault } = vaultOf(seed, idx, dep);
  console.log("fingerprint:   " + S.fingerprint(seed));
  console.log("vault address: " + vault);
}

async function cmdCreate(a, dep, idx) {
  const seed = loadSeed(a);
  const { k, vault } = vaultOf(seed, idx, dep);
  const factory = dep.PermafrostFactory.address;
  const predicted = await view(factory, "predict", [k.pkHash]);
  if (predicted.toLowerCase() !== vault.toLowerCase()) fail("SDK and factory disagree on the vault address");
  const code = await rpc("eth_getCode", [vault, "latest"]);
  if (code !== "0x") fail("vault already exists at " + vault);
  const r = await sendTx(dep.relayer, factory, "createVault", [k.pubSeed, k.pk]);
  console.log("created vault " + vault + "\ntx " + r.hash + "  gas " + r.gasUsed + "\nfirst pkHash " + k.pkHash);
}

async function cmdStatus(a, dep) {
  if (!addrOk(a.vault)) fail("--vault 0x... required");
  const v = a.vault;
  if ((await rpc("eth_getCode", [v, "latest"])) === "0x") fail("no contract at " + v);
  console.log("vault:   " + v);
  console.log("nonce:   " + (await view(v, "nonce")) + "  (one-time keys used)");
  console.log("pkHash:  " + (await view(v, "pkHash")));
  console.log("ETH:     " + formatUnits(BigInt(await rpc("eth_getBalance", [v, "latest"])), 18));
  for (const c of dep.caps) {
    if (/^0x0{40}$/.test(c.address)) continue;
    try {
      const b = await view(c.address, "balanceOf", [v]);
      if (b > 0n) console.log(c.symbol.padEnd(8) + formatUnits(b, await view(c.address, "decimals")));
    } catch { /* token not readable on this fork */ }
  }
}

async function loadVault(a, seed, idx) {
  if (!addrOk(a.vault)) fail("--vault 0x... required");
  const nonce = await view(a.vault, "nonce");
  const onchain = await view(a.vault, "pkHash");
  const mine = S.keyInfo(seed, idx, Number(nonce)).pkHash;
  if (onchain.toLowerCase() !== mine.toLowerCase()) fail("these words (index " + idx + ") do not own this vault at nonce " + nonce);
  return nonce;
}

async function cmdWithdraw(a, dep, idx) {
  const seed = loadSeed(a);
  if (!addrOk(a.to)) fail("--to 0x... required");
  if (!a.asset || a.asset === true) fail("--asset eth|0x... required");
  if (!a.amount) fail("--amount required");
  const eth = String(a.asset).toLowerCase() === "eth";
  if (!eth && !addrOk(a.asset)) fail("bad --asset");
  const asset = eth ? S.ETH : a.asset;
  const decimals = eth ? 18 : await view(asset, "decimals");
  const amount = parseUnits(String(a.amount), decimals);
  const nonce = await loadVault(a, seed, idx);
  const signed = S.signAction(seed, idx, nonce, (next) => S.withdrawDigest(4663, a.vault, { asset, to: a.to, amount, nonce, nextPkHash: next }));
  const fee = S.feeOf(amount);
  const r = await sendTx(dep.relayer, a.vault, "withdraw", [asset, a.to, amount, signed.nextPkHash, signed.sig]);
  console.log(`withdrew ${formatUnits(amount, decimals)} (fee ${formatUnits(fee, decimals)}, recipient gets ${formatUnits(amount - fee, decimals)}) to ${a.to}`);
  console.log(`key ${nonce} used and burned; next pkHash ${signed.nextPkHash}\ntx ${r.hash}  gas ${r.gasUsed}`);
}

async function cmdRotate(a, dep, idx) {
  const seed = loadSeed(a);
  const nonce = await loadVault(a, seed, idx);
  const signed = S.signAction(seed, idx, nonce, (next) => S.rotateDigest(4663, a.vault, nonce, next));
  const r = await sendTx(dep.relayer, a.vault, "rotate", [signed.nextPkHash, signed.sig]);
  console.log(`rotated: key ${nonce} burned, next pkHash ${signed.nextPkHash}\ntx ${r.hash}  gas ${r.gasUsed}`);
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const cmd = a._[0];
  if (a.help || a.h || !cmd || cmd === "help") { console.log(HELP); return; }
  if (a.rpc && a.rpc !== true) rpcUrl = a.rpc;
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(rpcUrl)) fail("refused: this CLI only talks to a local fork (127.0.0.1 or localhost), never a public rpc");
  const idx = a.index ? Number(a.index) : 0;
  const dep = deployment();
  const cmds = { new: cmdNew, address: cmdAddress, create: cmdCreate, status: cmdStatus, withdraw: cmdWithdraw, rotate: cmdRotate };
  if (!cmds[cmd]) fail("unknown command " + cmd + "\n\n" + HELP);
  if (cmd !== "new" && cmd !== "address") {
    const id = await rpc("eth_chainId").catch(() => fail("fork not reachable at " + rpcUrl));
    if (id !== "0x1237") fail("rpc is not chain 4663 (got " + id + ")");
  }
  await cmds[cmd](a, dep, idx);
}

main().catch((e) => fail(e.message));
