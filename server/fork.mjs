// The local fork of Robinhood Chain mainnet (anvil on 127.0.0.1:8580). Everything that writes goes through here, and
// it refuses any URL that is not a local fork. Every write is journaled (data/journal.jsonl) so `npm run fork` can re-fork
// a newer mainnet block and replay the same history at the same addresses. Adapted from the Clapper build.
import fs from "node:fs";
import path from "node:path";
import { encodeFunctionData, decodeFunctionResult, encodeDeployData, keccak256, toHex, pad, numberToHex } from "viem";
import { ABI, BYTECODE } from "./abi.mjs";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
export const DATA = path.join(ROOT, "data");
export const FORK_URL = process.env.FORK_URL || "http://127.0.0.1:8580";
export const MAINNET_PROXY = process.env.MAINNET_PROXY || "http://127.0.0.1:8581";
export const JOURNAL = path.join(DATA, "journal.jsonl");
export const DEPLOY_FILE = path.join(ROOT, "config", "fork.json");
export const FORK_RUN_FILE = path.join(DATA, "fork-run.json");
export const TOKENS = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "tokens.json"), "utf8"));
export const tokenBySymbol = Object.fromEntries(TOKENS.tokens.map((t) => [t.symbol, t]));
export const USDG = tokenBySymbol.USDG.address;
export const WETH = tokenBySymbol.WETH.address;
export const ROUTER = "0xCaf681a66D020601342297493863E78C959E5cb2"; // Uniswap SwapRouter02 on Robinhood Chain

// Per-vault deposit caps while the contracts are unaudited (fixed in the factory constructor, see docs/SPEC.md).
export const CAPS = [
  ["ETH", "0x0000000000000000000000000000000000000000", 10n * 10n ** 18n],
  ["WETH", WETH, 10n * 10n ** 18n],
  ["USDG", USDG, 25_000n * 10n ** 6n],
  ...TOKENS.tokens.filter((t) => t.kind === "stock").map((t) => [t.symbol, t.address, 100n * 10n ** BigInt(t.decimals)]),
];

// Fork-only actors: deterministic addresses with no mainnet history (auto-impersonated by anvil).
const actor = (label) => "0x" + keccak256(toHex("permafrost.fork." + label)).slice(-40);
export const DEPLOYER = actor("deployer");
export const RELAYER = actor("relayer");
export const DEPOSITOR = actor("depositor");
export const RECIPIENT = actor("recipient");
/** Seed of the public demo vault used for the "fork run" numbers. Public on purpose: fork only, never on mainnet. */
export const DEMO_SEED = keccak256(toHex("permafrost.fork.demo-seed.public"));

if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(FORK_URL)) throw new Error("FORK_URL must be a local anvil fork");
fs.mkdirSync(DATA, { recursive: true });

let id = 0;
export async function rpc(method, params = [], url = FORK_URL) {
  let j;
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    const text = await r.text();
    try { j = JSON.parse(text); break; } catch {
      // an empty or cut body (busy node or proxy) is retried a few times before it counts as a failure
      if (attempt >= 3) throw new Error(`${method}: bad rpc response (HTTP ${r.status}, ${text.length} bytes)`);
      await new Promise((t) => setTimeout(t, 400 * (attempt + 1)));
    }
  }
  if (j.error) {
    const e = new Error(j.error.message || "rpc error");
    e.code = j.error.code;
    e.data = j.error.data;
    throw e;
  }
  return j.result;
}

export const now = async () => Number((await rpc("eth_getBlockByNumber", ["latest", false])).timestamp);

// ------------------------------------------------------------------ journal
let replaying = false;
export function journal(entry) {
  if (!replaying) fs.appendFileSync(JOURNAL, JSON.stringify(entry) + "\n");
}
export function readJournal() {
  if (!fs.existsSync(JOURNAL)) return [];
  return fs.readFileSync(JOURNAL, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

// ------------------------------------------------------------------ writes
export async function waitReceipt(hash) {
  for (let i = 0; i < 400; i++) {
    const r = await rpc("eth_getTransactionReceipt", [hash]);
    if (r) return r;
    await new Promise((t) => setTimeout(t, 50));
  }
  throw new Error("no receipt for " + hash);
}

/** Send from a fork actor (auto-impersonated). Returns the receipt; throws on revert. */
export async function send(from, to, data, { value = 0n, label = "", gas = 8_000_000n } = {}) {
  const ts = await now();
  const tx = { from, to: to || undefined, data, value: numberToHex(value), gas: numberToHex(gas) };
  const hash = await rpc("eth_sendTransaction", [tx]);
  const rc = await waitReceipt(hash);
  journal({ op: "send", ts, tx, label });
  if (rc.status !== "0x1") throw new Error(`fork tx reverted: ${label || data.slice(0, 10)}`);
  return rc;
}

export async function call(to, abi, functionName, args = [], url = FORK_URL) {
  const data = await rpc("eth_call", [{ to, data: encodeFunctionData({ abi, functionName, args }) }, "latest"], url);
  return decodeFunctionResult({ abi, functionName, data });
}

export const write = (from, to, abi, functionName, args, label, value = 0n) =>
  send(from, to, encodeFunctionData({ abi, functionName, args }), { label: label || functionName, value });

export async function fund(who, wei = 10n ** 20n) {
  await rpc("anvil_setBalance", [who, numberToHex(wei)]);
  journal({ op: "fund", ts: await now(), who, wei: wei.toString() });
}

/** Find the ERC-20 balance mapping slot by probing (fork only). */
const slots = {};
async function balanceSlot(token) {
  if (slots[token] !== undefined) return slots[token];
  const probe = "0x00000000000000000000000000000000c1a99e01";
  const erc = [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }];
  for (let slot = 0; slot < 256; slot++) {
    const key = keccak256("0x" + pad(probe).slice(2) + pad(numberToHex(slot)).slice(2));
    const before = await rpc("eth_getStorageAt", [token, key, "latest"]);
    await rpc("anvil_setStorageAt", [token, key, pad(numberToHex(123456789n))]);
    const bal = await call(token, erc, "balanceOf", [probe]);
    await rpc("anvil_setStorageAt", [token, key, before]);
    if (bal === 123456789n) return (slots[token] = slot);
  }
  throw new Error("balance slot not found for " + token);
}

/** Fork faucet: write a token balance straight into storage. Fork only. */
export async function faucetToken(token, to, amount) {
  const slot = await balanceSlot(token);
  const key = keccak256("0x" + pad(to).slice(2) + pad(numberToHex(slot)).slice(2));
  const cur = BigInt(await rpc("eth_getStorageAt", [token, key, "latest"]));
  await rpc("anvil_setStorageAt", [token, key, pad(numberToHex(cur + amount))]);
  journal({ op: "faucet", ts: await now(), token, to, amount: amount.toString() });
}

// ------------------------------------------------------------------ deploy
export async function deploy() {
  await fund(DEPLOYER);
  const r1 = await send(DEPLOYER, null, encodeDeployData({ abi: ABI.reserve, bytecode: BYTECODE.reserve, args: [ROUTER, WETH] }), { label: "deploy PermafrostReserve" });
  const reserve = r1.contractAddress;
  const r2 = await send(DEPLOYER, null, encodeDeployData({ abi: ABI.factory, bytecode: BYTECODE.factory, args: [reserve, CAPS.map((c) => c[1]), CAPS.map((c) => c[2])] }), { label: "deploy PermafrostFactory", gas: 15_000_000n });
  const factory = r2.contractAddress;
  const implementation = await call(factory, ABI.factory, "implementation");
  const out = {
    network: "local fork of Robinhood Chain mainnet (anvil)", chainId: 4663, rpc: FORK_URL, deployer: DEPLOYER, relayer: RELAYER,
    PermafrostReserve: { address: reserve, tx: r1.transactionHash, block: Number(BigInt(r1.blockNumber)), gasUsed: Number(BigInt(r1.gasUsed)) },
    PermafrostFactory: { address: factory, tx: r2.transactionHash, block: Number(BigInt(r2.blockNumber)), gasUsed: Number(BigInt(r2.gasUsed)) },
    implementation, router: ROUTER, weth: WETH,
    caps: CAPS.map(([symbol, address, cap]) => ({ symbol, address, cap: cap.toString() })),
    deployedAt: await now(),
  };
  fs.writeFileSync(DEPLOY_FILE, JSON.stringify(out, null, 2));
  return out;
}

export function deployment() {
  return fs.existsSync(DEPLOY_FILE) ? JSON.parse(fs.readFileSync(DEPLOY_FILE, "utf8")) : null;
}
export function forkRun() {
  return fs.existsSync(FORK_RUN_FILE) ? JSON.parse(fs.readFileSync(FORK_RUN_FILE, "utf8")) : null;
}

export const FORK_STATE = path.join(DATA, "fork-state.json");
export function readForkState() { return fs.existsSync(FORK_STATE) ? JSON.parse(fs.readFileSync(FORK_STATE, "utf8")) : {}; }
export function writeForkState(o) { fs.writeFileSync(FORK_STATE, JSON.stringify({ ...readForkState(), ...o }, null, 2)); }

// ------------------------------------------------------------------ refresh (re-fork + replay)
export async function refresh(log = () => {}) {
  const entries = readJournal();
  const block = Number(await rpc("eth_blockNumber", [], MAINNET_PROXY));
  await rpc("anvil_reset", [{ forking: { jsonRpcUrl: MAINNET_PROXY, blockNumber: block } }]);
  const wall = Math.floor(Date.now() / 1000);
  replaying = true;
  try {
    for (const e of entries) {
      if (e.ts) await rpc("anvil_setTime", [e.ts]);
      if (e.op === "fund") await rpc("anvil_setBalance", [e.who, numberToHex(BigInt(e.wei))]);
      else if (e.op === "faucet") await faucetToken(e.token, e.to, BigInt(e.amount));
      else if (e.op === "send") {
        await rpc("anvil_setNextBlockBaseFeePerGas", ["0x0"]);
        const hash = await rpc("eth_sendTransaction", [{ ...e.tx, gasPrice: undefined, maxFeePerGas: undefined, maxPriorityFeePerGas: undefined }]);
        const rc = await waitReceipt(hash);
        if (rc.status !== "0x1") log(`replay: ${e.label || "tx"} reverted on the new fork`);
      } else if (e.op === "raw") {
        try { await waitReceipt(await rpc("eth_sendRawTransaction", [e.raw])); } catch (err) { log(`replay raw failed: ${err.message}`); }
      }
    }
  } finally {
    replaying = false;
  }
  await rpc("anvil_setTime", [Math.max(wall, (await now()) + 1)]);
  await rpc("evm_mine", []);
  writeForkState({ forkBlock: block, refreshedAt: wall, replayed: entries.length });
  log(`refreshed fork at mainnet block ${block}, replayed ${entries.length} journal entries`);
  return { block, entries: entries.length };
}
