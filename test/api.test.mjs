// API + exposure-method tests. The exposure test runs on a mocked RPC (no network); the API tests need `npm start`
// on :5380 and skip when it is not running.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodeFunctionResult, decodeFunctionData, parseAbi, encodeAbiParameters } from "viem";
import { createExposure } from "../server/exposure.mjs";

const BASE = "http://127.0.0.1:5380";
const up = await fetch(BASE + "/api/v1/status").then((r) => r.ok).catch(() => false);
const get = async (p) => (await fetch(BASE + p)).json();
const ADDR = /0x[0-9a-fA-F]{40}/;

test("exposure method: counts exposed ECDSA wallets in the top-50 sample and returns aggregates only", async () => {
  // 60 recipients: balance = index; even = EOA with nonce 1 (exposed), multiple of 3 = contract, others EOA nonce 0
  const holders = Array.from({ length: 60 }, (_, i) => "0x" + (i + 1).toString(16).padStart(40, "0"));
  const MC = parseAbi(["struct Call3 { address target; bool allowFailure; bytes callData; }", "struct Result { bool success; bytes returnData; }", "function aggregate3(Call3[] calls) payable returns (Result[] returnData)"]);
  const FEED = parseAbi(["function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)"]);
  const idx = (a) => parseInt(a.slice(2), 16) - 1;
  const rpc = async (method, params) => {
    if (method === "eth_blockNumber") return "0x" + (5_000_000).toString(16);
    if (method === "eth_getLogs") return holders.map((h) => ({ topics: ["0xddf2", "0x" + "0".repeat(64), "0x" + h.slice(2).padStart(64, "0")] }));
    if (method === "eth_call" && params[0].to.toLowerCase() === "0xca11bde05977b3631167028862be2a173976ca11") {
      const { args } = decodeFunctionData({ abi: MC, data: params[0].data });
      const out = args[0].map((c) => ({ success: true, returnData: encodeAbiParameters([{ type: "uint256" }], [BigInt(idx("0x" + c.callData.slice(-40)) + 1) * 10n ** 18n]) }));
      return encodeFunctionResult({ abi: MC, functionName: "aggregate3", result: out });
    }
    if (method === "eth_call") return encodeFunctionResult({ abi: FEED, functionName: "latestRoundData", result: [1n, 200n * 10n ** 8n, 0n, 0n, 1n] });
    if (method === "eth_getCode") return (idx(params[0]) + 1) % 3 === 0 ? "0x6080" : "0x";
    if (method === "eth_getTransactionCount") return (idx(params[0]) + 1) % 2 === 0 ? "0x1" : "0x0";
    throw new Error("unexpected " + method);
  };
  const file = path.join(os.tmpdir(), `pf-exposure-${process.pid}.json`);
  const ex = createExposure({ rpc, tokens: [{ symbol: "NVDA", address: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", decimals: 18 }], feeds: [{ symbol: "NVDA", address: "0x" + "1".repeat(40), decimals: 8 }], file });
  const s = await ex.refresh();
  const r = s.tokens[0];
  // top 50 by balance = holders 11..60
  const top = Array.from({ length: 50 }, (_, i) => i + 11);
  const contracts = top.filter((n) => n % 3 === 0), eoas = top.filter((n) => n % 3 !== 0), exposed = eoas.filter((n) => n % 2 === 0);
  assert.equal(r.sampled, 50);
  assert.equal(r.contracts, contracts.length);
  assert.equal(r.eoa, eoas.length);
  assert.equal(r.exposed, exposed.length);
  assert.equal(r.exposedValueUsd, exposed.reduce((a, n) => a + n, 0) * 200);
  assert.ok(!ADDR.test(JSON.stringify(s)), "no address in the exposure output");
  fs.rmSync(file, { force: true });
});

test("API: status, contracts, fork-run", { skip: !up && "server not running" }, async () => {
  const s = await get("/api/v1/status");
  assert.equal(s.ok, true);
  assert.equal(s.data.mainnet.chainId, 4663);
  assert.ok(s.data.mainnet.block > 129_000_000);
  assert.equal(s.data.vaults.label, "local fork");
  assert.match(s.data.reserve.note, /buy & burn|live/);
  // v2: recent vault events (Vault Watch) and the gas of the newest withdraw, read from its receipt
  assert.equal(s.data.events.label, "local fork");
  assert.ok(Array.isArray(s.data.events.last) && s.data.events.last.length <= 6);
  for (let i = 1; i < s.data.events.last.length; i++) assert.ok(s.data.events.last[i - 1].block >= s.data.events.last[i].block, "newest first");
  if (s.data.events.lastWithdraw) assert.ok(s.data.events.lastWithdraw.gasUsed > 100_000 && /^0x[0-9a-f]{64}$/.test(s.data.events.lastWithdraw.tx));
  const c = await get("/api/v1/contracts");
  assert.ok(c.data.caps.length >= 15);
  const fr = await get("/api/v1/fork-run");
  assert.equal(fr.data.label, "fork run");
  assert.equal(fr.data.steps[0].nonceAfter, fr.data.steps[0].nonceBefore + 1);
});

test("API: gas endpoint reads the live mainnet gas price, ETH/USD and the L1 data gas", { skip: !up && "server not running" }, async () => {
  const g = await get("/api/v1/gas");
  assert.equal(g.ok, true);
  assert.equal(g.data.chainId, 4663);
  assert.ok(BigInt(g.data.gasPriceWei) > 0n && g.data.ethUsd > 100);
  assert.ok(Number.isInteger(g.data.l1.gasForL1) && g.data.l1.calldataBytes === 2276);
});

test("API: vaults endpoint reports created:false for a non-vault and state for a vault", { skip: !up && "server not running" }, async () => {
  const none = await get("/api/v1/vaults/0x000000000000000000000000000000000000dEaD");
  assert.equal(none.data.created, false);
  const fr = await get("/api/v1/fork-run");
  const v = await get("/api/v1/vaults/" + fr.data.vault);
  assert.equal(v.data.created, true);
  assert.ok(v.data.nonce >= 3);
  assert.ok(v.data.events.some((e) => e.type === "Withdrawn"));
  const bad = await fetch(BASE + "/api/v1/vaults/nope");
  assert.equal(bad.status, 404);
});

test("API: exposure never returns an address", { skip: !up && "server not running" }, async () => {
  const x = await get("/api/v1/exposure");
  if (!x.ok) return; // first sample still measuring
  assert.equal(x.data.label, "sample, refreshed every 10 min");
  assert.ok(!ADDR.test(JSON.stringify(x.data)));
});

test("API: relay only forwards Permafrost calls; /rpc refuses eth_sendTransaction", { skip: !up && "server not running" }, async () => {
  const fr = await get("/api/v1/fork-run");
  const post = (p, b) => fetch(BASE + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  const r1 = await post("/api/v1/relay", { to: fr.data.vault, data: "0xa9059cbb" + "0".repeat(128) });
  assert.equal(r1.status, 400);
  const r2 = await post("/api/v1/relay", { to: "0x000000000000000000000000000000000000dEaD", data: "0x" });
  assert.ok([400, 403].includes(r2.status));
  const r3 = await (await post("/rpc", { jsonrpc: "2.0", id: 1, method: "eth_sendTransaction", params: [{}] })).json();
  assert.match(r3.error.message, /not available/);
  const r4 = await (await post("/rpc", { jsonrpc: "2.0", id: 1, method: "anvil_setBalance", params: [] })).json();
  assert.match(r4.error.message, /not available/);
});

test("API: SSE stream answers with text/event-stream", { skip: !up && "server not running" }, async () => {
  const ac = new AbortController();
  const r = await fetch(BASE + "/api/v1/events", { signal: ac.signal });
  assert.equal(r.headers.get("content-type"), "text/event-stream");
  ac.abort();
});
