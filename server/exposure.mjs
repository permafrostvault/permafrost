// Exposure meter: a SAMPLE of large holders of each verified stock token + USDG on Robinhood Chain mainnet, and how many
// of them are ordinary ECDSA accounts whose public key is already on chain (they have sent at least one transaction, so
// the key can be recovered from any of their signatures). Read-only mainnet RPC; refreshed every 10 minutes.
//
// Method (also served in /api/v1/exposure so the site can print it):
//   1. Walk Transfer logs of the token backwards from the head in 100k-block chunks until 1,000 distinct recipients are
//      seen or 2,000,000 blocks are covered.
//   2. Read balanceOf for every recipient (Multicall3) and keep the 50 largest balances = the sample.
//   3. For each sampled address: eth_getCode. Empty code or an EIP-7702 delegation (0xef0100...) = an ECDSA account.
//      eth_getTransactionCount > 0 = the account has signed a transaction = its public key is exposed.
//   4. Value = balance x Chainlink price (latestRoundData on Robinhood Chain; USDG counted at 1.00).
// Only aggregates leave this module. Individual addresses are never returned or stored.
import fs from "node:fs";
import path from "node:path";
import { encodeFunctionData, decodeFunctionResult, parseAbi } from "viem";
import { FEED_ABI } from "./abi.mjs";

const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const MC_ABI = parseAbi(["struct Call3 { address target; bool allowFailure; bytes callData; }", "struct Result { bool success; bytes returnData; }", "function aggregate3(Call3[] calls) payable returns (Result[] returnData)"]);
const BAL_ABI = parseAbi(["function balanceOf(address) view returns (uint256)"]);
export const METHOD = {
  sample: "top 50 balances among addresses that received the token in recent Transfer logs",
  window: "logs walked back from the head until 1,000 distinct recipients or 2,000,000 blocks",
  exposed: "ECDSA account (no code, or an EIP-7702 delegation) with nonce > 0: it has signed a transaction, so its public key can be recovered from chain data",
  value: "balance x Chainlink price on Robinhood Chain (USDG = 1.00)",
  privacy: "aggregates only; no address is stored or returned",
  refresh: "every 10 minutes",
};
const CHUNK = 100_000, MAX_SPAN = 2_000_000, WANT_RECIPIENTS = 1_000, SAMPLE = 50;

export function createExposure({ rpc, tokens, feeds, file, log = () => {} }) {
  let state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  let running = false;

  async function multicall(calls) {
    const out = [];
    for (let i = 0; i < calls.length; i += 300) {
      const slice = calls.slice(i, i + 300);
      const data = await rpc("eth_call", [{ to: MULTICALL3, data: encodeFunctionData({ abi: MC_ABI, functionName: "aggregate3", args: [slice.map((c) => ({ target: c.target, allowFailure: true, callData: c.data }))] }) }, "latest"]);
      out.push(...decodeFunctionResult({ abi: MC_ABI, functionName: "aggregate3", data }));
    }
    return out;
  }

  async function price(symbol) {
    if (symbol === "USDG") return 1;
    const f = feeds.find((x) => x.symbol === symbol);
    if (!f) return null;
    const data = await rpc("eth_call", [{ to: f.address, data: encodeFunctionData({ abi: FEED_ABI, functionName: "latestRoundData" }) }, "latest"]);
    const r = decodeFunctionResult({ abi: FEED_ABI, functionName: "latestRoundData", data });
    return Number(r[1]) / 10 ** f.decimals;
  }

  async function recipients(token, head) {
    const seen = new Set();
    let to = head, span = 0, chunk = CHUNK;
    while (seen.size < WANT_RECIPIENTS && span < MAX_SPAN) {
      const from = Math.max(0, to - chunk + 1);
      let logs;
      try {
        logs = await rpc("eth_getLogs", [{ address: token, topics: [TRANSFER], fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16) }]);
      } catch (e) {
        if (/exceeds limit|too many|narrow/i.test(e.message) && chunk > 2_000) { chunk = Math.floor(chunk / 4); continue; }
        throw e;
      }
      if (process.env.EXPOSURE_DEBUG) console.log(`  ${token.slice(0, 8)} ${from}-${to} chunk ${chunk} logs ${logs.length} seen ${seen.size}`);
      for (const l of logs) if (l.topics[2]) seen.add("0x" + l.topics[2].slice(26));
      span += to - from + 1;
      to = from - 1;
      if (to <= 0) break;
    }
    seen.delete("0x0000000000000000000000000000000000000000");
    return { list: [...seen], blocks: span, fromBlock: to + 1 };
  }

  async function measureToken(t, head) {
    const { list, blocks, fromBlock } = await recipients(t.address, head);
    const bals = await multicall(list.map((a) => ({ target: t.address, data: encodeFunctionData({ abi: BAL_ABI, functionName: "balanceOf", args: [a] }) })));
    const ranked = list.map((a, i) => ({ a, b: bals[i].success ? BigInt(bals[i].returnData) : 0n })).filter((x) => x.b > 0n).sort((x, y) => (y.b > x.b ? 1 : y.b < x.b ? -1 : 0)).slice(0, SAMPLE);
    const p = await price(t.symbol);
    let eoa = 0, exposed = 0, contracts = 0, exposedUnits = 0, sampleUnits = 0;
    for (const { a, b } of ranked) {
      const [code, nonce] = await Promise.all([rpc("eth_getCode", [a, "latest"]), rpc("eth_getTransactionCount", [a, "latest"])]);
      const units = Number(b) / 10 ** t.decimals;
      sampleUnits += units;
      const isEoa = code === "0x" || code.toLowerCase().startsWith("0xef0100");
      if (!isEoa) { contracts++; continue; }
      eoa++;
      if (Number(nonce) > 0) { exposed++; exposedUnits += units; }
    }
    return {
      symbol: t.symbol, recipientsSeen: list.length, blocksScanned: blocks, fromBlock, sampled: ranked.length, contracts, eoa, exposed,
      price: p, sampleValueUsd: p == null ? null : Math.round(sampleUnits * p), exposedValueUsd: p == null ? null : Math.round(exposedUnits * p),
    };
  }

  async function refresh() {
    if (running) return state;
    running = true;
    const t0 = Date.now();
    try {
      const head = Number(await rpc("eth_blockNumber"));
      const rows = [];
      for (const t of tokens) {
        try { rows.push(await measureToken(t, head).catch(() => measureToken(t, head))); } catch (e) { log(`exposure ${t.symbol}: ${e.message.slice(0, 120)}`); rows.push({ symbol: t.symbol, error: "read failed this round" }); }
      }
      const ok = rows.filter((r) => !r.error);
      const sum = (k) => ok.reduce((s, r) => s + (r[k] || 0), 0);
      state = {
        label: "sample, refreshed every 10 min", method: METHOD, head, measuredAt: Math.floor(Date.now() / 1000), tookMs: Date.now() - t0,
        totals: { tokens: ok.length, sampled: sum("sampled"), contracts: sum("contracts"), eoa: sum("eoa"), exposed: sum("exposed"), sampleValueUsd: sum("sampleValueUsd"), exposedValueUsd: sum("exposedValueUsd") },
        tokens: rows,
      };
      fs.writeFileSync(file, JSON.stringify(state, null, 1));
      log(`exposure: ${state.totals.exposed}/${state.totals.eoa} sampled ECDSA accounts exposed, ${state.totals.tokens} tokens, ${state.tookMs} ms`);
    } finally {
      running = false;
    }
    return state;
  }

  return {
    get: () => state,
    refresh,
    start(ms = 10 * 60_000) {
      const stale = !state || Date.now() / 1000 - state.measuredAt > ms / 1000;
      if (stale) refresh().catch((e) => log("exposure: " + e.message));
      setInterval(() => refresh().catch((e) => log("exposure: " + e.message)), ms).unref();
    },
  };
}

export const EXPOSURE_FILE = (root) => path.join(root, "data", "exposure.json");
