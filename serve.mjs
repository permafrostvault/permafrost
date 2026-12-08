// Permafrost site + API on 127.0.0.1:5380. Needs the fork from `npm run fork` (anvil :8580, mainnet proxy :8581).
//   /            static pages from web/ with clean URLs (/vault, /how, /security, /token, /build, /docs, /status)
//   /rpc         same-origin JSON-RPC to the local fork (browsers cannot reach the official RH RPC on every network)
//   /api/v1/...  status, vaults, exposure, fork-run, contracts, gas (mainnet, read-only), relay (fork), faucet (fork), SSE events
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { encodeFunctionData, decodeFunctionResult } from "viem";
import { initRpc, rpc as mainnetRpc } from "./server/rpc.mjs";
import * as F from "./server/fork.mjs";
import { FEED_ABI, writeBrowserAbi } from "./server/abi.mjs";
import { createIndexer } from "./server/indexer.mjs";
import { createExposure, EXPOSURE_FILE } from "./server/exposure.mjs";
import { createApi, createSse } from "./server/api.mjs";

const PORT = +(process.env.PORT || 5380);
const WEB = path.join(F.ROOT, "web");
const startedAt = Math.floor(Date.now() / 1000);
const log = (m) => console.log(new Date().toISOString(), m);

const dep = F.deployment();
if (!dep) { console.error("No fork deployment found. Run `npm run fork` first."); process.exit(1); }
writeBrowserAbi();
await initRpc();

// ------------------------------------------------------------------ mainnet head + block interval (read-only)
const mainnet = { block: 0, intervalSec: null, at: 0, error: "" };
async function pollMainnet() {
  try {
    const head = await mainnetRpc("eth_getBlockByNumber", ["latest", false]);
    const n = Number(head.number);
    const back = await mainnetRpc("eth_getBlockByNumber", ["0x" + (n - 1000).toString(16), false]);
    Object.assign(mainnet, { block: n, intervalSec: (Number(head.timestamp) - Number(back.timestamp)) / 1000, at: Math.floor(Date.now() / 1000), error: "" });
    sse.publish({ type: "block", block: n, intervalSec: mainnet.intervalSec, at: mainnet.at });
  } catch (e) { mainnet.error = String(e.message).slice(0, 100); }
}

const feeds = JSON.parse(fs.readFileSync(path.join(F.ROOT, "config", "feeds.json"), "utf8")).feeds;
const priceCache = new Map();
async function price(symbol) {
  if (symbol === "USDG") return 1;
  const f = feeds.find((x) => x.symbol === (symbol === "WETH" ? "ETH" : symbol));
  if (!f) return null;
  const c = priceCache.get(f.symbol);
  if (c && Date.now() - c.t < 60_000) return c.p;
  const data = await mainnetRpc("eth_call", [{ to: f.address, data: encodeFunctionData({ abi: FEED_ABI, functionName: "latestRoundData" }) }, "latest"]);
  const p = Number(decodeFunctionResult({ abi: FEED_ABI, functionName: "latestRoundData", data })[1]) / 10 ** f.decimals;
  priceCache.set(f.symbol, { p, t: Date.now() });
  return p;
}

// ------------------------------------------------------------------ live gas (read-only, mainnet): L2 gas price, ETH/USD feed
// and the L1 data charge Arbitrum Nitro adds for a withdraw-sized calldata (NodeInterface.gasEstimateL1Component, eth_call).
// The probe calldata is 2,276 pseudo-random bytes (a WOTS+ signature is hash output, so it does not compress).
const NODE_INTERFACE = "0x00000000000000000000000000000000000000C8";
const L1_ABI = [{ type: "function", name: "gasEstimateL1Component", stateMutability: "payable", inputs: [{ name: "to", type: "address" }, { name: "contractCreation", type: "bool" }, { name: "data", type: "bytes" }], outputs: [{ name: "gasEstimateForL1", type: "uint64" }, { name: "baseFee", type: "uint256" }, { name: "l1BaseFeeEstimate", type: "uint256" }] }];
const PROBE = "0x" + Array.from({ length: 2276 }, (_, i) => ((i * 2654435761) >>> 13 & 255).toString(16).padStart(2, "0")).join("");
let gasCache = null;
async function liveGas() {
  if (gasCache && Date.now() - gasCache.t < 15_000) return gasCache.v;
  const [gp, eth] = await Promise.all([mainnetRpc("eth_gasPrice", []), price("ETH")]);
  let l1 = null;
  try {
    const data = await mainnetRpc("eth_call", [{ to: NODE_INTERFACE, data: encodeFunctionData({ abi: L1_ABI, functionName: "gasEstimateL1Component", args: ["0x000000000000000000000000000000000000dEaD", false, PROBE] }) }, "latest"]);
    const r = decodeFunctionResult({ abi: L1_ABI, functionName: "gasEstimateL1Component", data });
    l1 = { gasForL1: Number(r[0]), calldataBytes: 2276, note: "extra gas units Arbitrum charges to post a withdraw-sized calldata to L1, at the current L1 price" };
  } catch (e) { l1 = { error: String(e.message).slice(0, 120) }; }
  const v = { chainId: 4663, gasPriceWei: BigInt(gp).toString(), gasPriceGwei: Number(BigInt(gp)) / 1e9, ethUsd: eth, l1, readAt: Math.floor(Date.now() / 1000), source: "Robinhood Chain mainnet eth_gasPrice + ETH/USD price feed (read-only)" };
  gasCache = { t: Date.now(), v };
  return v;
}

const sse = createSse();
pollMainnet();
setInterval(pollMainnet, 15_000).unref();
const indexer = createIndexer({ factory: dep.PermafrostFactory.address, fromBlock: (F.readForkState().forkBlock || dep.PermafrostFactory.block - 1) + 1, price, onEvent: (e) => sse.publish(e), log });
await indexer.poll();
await indexer.measureValue().catch((e) => log("value: " + e.message));
indexer.start();
const exposure = createExposure({ rpc: mainnetRpc, tokens: F.TOKENS.tokens.filter((t) => t.kind !== "eth"), feeds, file: EXPOSURE_FILE(F.ROOT), log });
if (process.env.EXPOSURE !== "0") exposure.start();
const api = createApi({ indexer, exposure, mainnet, sse, startedAt });

// ------------------------------------------------------------------ fork freshness
// The public RPC keeps recent state only, so a fork older than ~10 minutes cannot read storage it has not cached yet.
// Re-fork at the newest mainnet block and replay the journal: when the fork is 6+ minutes old and idle for 15 s (or
// 9+ minutes old), and at once when a call hits pruned state (that call is retried once). A re-fork waits for calls in
// flight and holds new ones, so no write lands half-way through a replay.
let refreshing = null, inflight = 0, lastUse = 0, forkedAt = Date.now();
const STALE = /historical state|not available|missing trie node/i;
function refreshFork(reason, held = 0) {
  refreshing ||= (async () => {
    for (let i = 0; inflight > held && i < 400; i++) await new Promise((t) => setTimeout(t, 50));
    log(`re-fork (${reason})`);
    const r = await F.refresh(log);
    indexer.reset(r.block + 1);
    await indexer.poll();
    await indexer.measureValue().catch(() => {});
    forkedAt = Date.now();
  })().catch((e) => {
    // back off a full cycle so a failing re-fork cannot loop and hold every API call
    forkedAt = Date.now();
    log("re-fork failed: " + e.message);
  }).finally(() => { refreshing = null; });
  return refreshing;
}
if (process.env.REFORK !== "0") setInterval(() => {
  const age = Date.now() - forkedAt;
  if ((age > 6 * 60_000 && Date.now() - lastUse > 15_000) || age > 9 * 60_000) refreshFork("age");
}, 20_000).unref();
const ready = () => refreshing || Promise.resolve();
async function track(fn) {
  await ready();
  inflight++;
  lastUse = Date.now();
  try { return await fn(); } finally { inflight--; }
}
/** Run a fork write; if it hit pruned state, re-fork (this call stays counted) and run it once more. */
async function withFresh(fn) {
  try { return await fn(); } catch (e) {
    if (!STALE.test(e.message || "")) throw e;
    await refreshFork("pruned state", 1);
    return fn();
  }
}
api.setFresh(withFresh);

// ------------------------------------------------------------------ /rpc (fork)
const RPC_ALLOW = /^(eth_|net_version$|web3_clientVersion$)/;
const RPC_DENY = /^(eth_sign$|eth_signTransaction$|eth_accounts$|eth_sendTransaction$)/;
async function handleRpc(req, res) {
  let body = "";
  for await (const d of req) { body += d; if (body.length > 512_000) return res.writeHead(413).end(); }
  let msg;
  try { msg = JSON.parse(body); } catch { return res.writeHead(400).end("bad json"); }
  const batch = Array.isArray(msg) ? msg : [msg];
  for (const m of batch) {
    if (!RPC_ALLOW.test(m.method || "") || RPC_DENY.test(m.method)) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id ?? null, error: { code: -32601, message: `method ${m.method} not available on /rpc` } }));
    }
  }
  const forward = () => fetch(F.FORK_URL, { method: "POST", headers: { "content-type": "application/json" }, body }).then((x) => x.text()).catch((e) => JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "fork unreachable: " + e.message } }));
  const ts = await F.now().catch(() => 0);
  let r = await forward();
  if (STALE.test(r)) { await refreshFork("pruned state", 1); r = await forward(); }
  for (const m of batch) if (m.method === "eth_sendRawTransaction") F.journal({ op: "raw", ts, raw: m.params[0] });
  res.writeHead(200, { "content-type": "application/json" });
  res.end(r);
}

// ------------------------------------------------------------------ static
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".woff2": "font/woff2", ".txt": "text/plain", ".md": "text/plain; charset=utf-8", ".ico": "image/x-icon", ".webm": "video/webm", ".mp4": "video/mp4" };
const PAGES = { "/": "index.html", "/vault": "vault.html", "/how": "how.html", "/security": "security.html", "/token": "token.html", "/build": "build.html", "/docs": "docs.html", "/status": "status.html" };
function serveStatic(req, res, url) {
  let rel = PAGES[url.pathname.replace(/\/+$/, "") || "/"];
  if (!rel) rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  const file = path.normalize(path.join(WEB, rel));
  if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "content-type": TYPES[".html"] });
    return res.end(fs.readFileSync(path.join(WEB, "404.html")));
  }
  const ext = path.extname(file);
  const headers = { "content-type": TYPES[ext] || "application/octet-stream", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
  headers["cache-control"] = ext === ".html" || ext === ".json" ? "no-cache" : /\/(fonts|img|vendor)\//.test(file.replace(/\\/g, "/")) ? "public, max-age=31536000, immutable" : "public, max-age=300";
  if (ext === ".html") headers["content-security-policy"] = "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://cloudflareinsights.com; font-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'none'";
  let data = fs.readFileSync(file);
  if (/\.(html|css|js|mjs|json|svg|txt|md)$/.test(ext) && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
    data = zlib.gzipSync(data);
    headers["content-encoding"] = "gzip";
    headers.vary = "accept-encoding";
  }
  res.writeHead(200, headers);
  res.end(req.method === "HEAD" ? undefined : data);
}

// ------------------------------------------------------------------ rate limit (per IP, simple window)
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const h = hits.get(ip) || { n: 0, t: now };
  if (now - h.t > 10_000) { h.n = 0; h.t = now; }
  h.n++;
  hits.set(ip, h);
  return h.n > 600;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (limited(req.socket.remoteAddress)) return res.writeHead(429).end("slow down");
  try {
    if (url.pathname === "/rpc" && req.method === "POST") return await track(() => handleRpc(req, res));
    if (url.pathname.startsWith("/api")) {
      if (url.pathname === "/api/v1/events") return await api(req, res, url);
      if (url.pathname === "/api/v1/gas") {
        const v = await liveGas().catch((e) => ({ error: e.message }));
        res.writeHead(v.error ? 503 : 200, { "content-type": "application/json", "cache-control": "no-cache" });
        return res.end(JSON.stringify(v.error ? { ok: false, error: v.error } : { ok: true, data: v }));
      }
      return await track(() => api(req, res, url, (e) => STALE.test(e.message) && refreshFork("pruned state", 1)));
    }
    if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405).end();
    return serveStatic(req, res, url);
  } catch (e) {
    log("error " + e.message);
    if (!res.headersSent) res.writeHead(500).end("server error");
  }
}).listen(PORT, "127.0.0.1", () => log(`Permafrost on http://127.0.0.1:${PORT} (fork ${F.FORK_URL}, factory ${dep.PermafrostFactory.address})`));
