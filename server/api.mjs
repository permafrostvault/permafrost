// HTTP API v1. Every JSON response is { ok, data } or { ok:false, error }. Big integers are strings.
//   GET  /api/v1/status            chain heads, deployment, vault count, value inside, reserve, exposure age
//   GET  /api/v1/vaults/:address   one vault: key state, balances, event history (fork)
//   GET  /api/v1/exposure          exposure sample (aggregates only, never addresses)
//   GET  /api/v1/events            SSE: vault, Deposited, Withdrawn, Rotated, Recovery*, block
//   GET  /api/v1/fork-run          the recorded fork withdraw / rotate numbers used on the home page
//   GET  /api/v1/contracts         addresses, caps, ABI location
//   POST /api/v1/relay             fork only: submit a signed vault call (createVault, withdraw, rotate, recovery)
//   POST /api/v1/fork/faucet       fork only: 0.2 ETH + 250 USDG into an address so the vault page can be tried
import { decodeFunctionData, toFunctionSelector, formatEther } from "viem";
import { ABI, ERC20_ABI } from "./abi.mjs";
import * as F from "./fork.mjs";

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v), 1));
};
const ok = (res, data) => send(res, 200, { ok: true, data });
const fail = (res, status, error) => send(res, status, { ok: false, error });
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a || "");

export function createSse() {
  const clients = new Set();
  return {
    handle(req, res) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write("retry: 3000\n\n");
      clients.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
      req.on("close", () => { clearInterval(ping); clients.delete(res); });
    },
    publish(ev) {
      const line = `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`;
      for (const c of clients) c.write(line);
    },
    count: () => clients.size,
  };
}

const RELAY_VAULT = new Set(["withdraw", "rotate", "setRecovery", "cancelRecovery"]);

async function readBody(req, max = 64_000) {
  let body = "";
  for await (const d of req) { body += d; if (body.length > max) throw Object.assign(new Error("body too large"), { status: 413 }); }
  try { return JSON.parse(body || "{}"); } catch { throw Object.assign(new Error("bad json"), { status: 400 }); }
}

export function createApi({ indexer, exposure, mainnet, sse, startedAt }) {
  const dep = F.deployment();
  const faucetSeen = new Map();
  let fresh = (fn) => fn(); // replaced by serve.mjs: retry once after a re-fork when a write hits pruned state

  async function reserveInfo() {
    const r = dep.PermafrostReserve.address;
    const [eth, usdg, token, burns] = await Promise.all([
      F.rpc("eth_getBalance", [r, "latest"]), F.call(F.USDG, ERC20_ABI, "balanceOf", [r]),
      F.call(r, ABI.reserve, "token"), F.call(r, ABI.reserve, "burnCount"),
    ]);
    const live = !/^0x0+$/.test(token);
    return { address: r, eth: formatEther(BigInt(eth)), usdg: (Number(usdg) / 1e6).toFixed(2), token: live ? token : null, buyAndBurnLive: live, burnCount: Number(burns), note: live ? "buy & burn is live" : "fees accumulate here; buy & burn turns on at launch" };
  }

  async function vaultInfo(address) {
    const v = indexer.get(address);
    const isVault = await F.call(dep.PermafrostFactory.address, ABI.factory, "isVault", [address]);
    if (!isVault) return null;
    const [pkHash, pubSeed, nonce, recovery, recoveryStartedAt, eth] = await Promise.all([
      F.call(address, ABI.vault, "pkHash"), F.call(address, ABI.vault, "pubSeed"), F.call(address, ABI.vault, "nonce"),
      F.call(address, ABI.vault, "recovery"), F.call(address, ABI.vault, "recoveryStartedAt"), F.rpc("eth_getBalance", [address, "latest"]),
    ]);
    const balances = [{ symbol: "ETH", address: null, decimals: 18, raw: BigInt(eth).toString() }];
    for (const t of F.TOKENS.tokens) {
      const b = await F.call(t.address, ERC20_ABI, "balanceOf", [address]);
      if (b > 0n) balances.push({ symbol: t.symbol, address: t.address, decimals: t.decimals, raw: b.toString() });
    }
    return {
      network: "local fork", created: true, address, pkHash, pubSeed, nonce: Number(nonce), recovery: /^0x0+$/.test(recovery) ? null : recovery,
      recoveryStartedAt: Number(recoveryStartedAt) || null, balances, createdTx: v?.createdTx || null, events: v?.events || [],
    };
  }

  // last vault events across all vaults (newest first) + gas of the newest withdraw, read from its receipt
  const gasCache = new Map();
  async function recentEvents() {
    const all = indexer.list().flatMap((v) => v.events).sort((a, b) => b.block - a.block);
    const last = all.slice(0, 6).map(({ type, vault, block, tx, nonce }) => ({ type, vault, block, tx, nonce: nonce == null ? null : Number(nonce) }));
    const w = all.find((e) => e.type === "Withdrawn");
    let lastWithdraw = null;
    if (w) {
      if (!gasCache.has(w.tx)) {
        const rc = await F.rpc("eth_getTransactionReceipt", [w.tx]).catch(() => null);
        if (rc) gasCache.set(w.tx, Number(BigInt(rc.gasUsed)));
      }
      lastWithdraw = { block: w.block, tx: w.tx, vault: w.vault, nonce: w.nonce == null ? null : Number(w.nonce), gasUsed: gasCache.get(w.tx) ?? null };
    }
    return { last, lastWithdraw, total: all.length, label: "local fork" };
  }

  async function status() {
    const fr = F.readForkState();
    const forkHead = Number(await F.rpc("eth_blockNumber"));
    const ex = exposure.get();
    return {
      mainnet: { chainId: 4663, block: mainnet.block, intervalSec: mainnet.intervalSec, readAt: mainnet.at, error: mainnet.error || null },
      fork: { label: "local fork", block: forkHead, forkedFromBlock: fr.forkBlock || null, rpc: "same-origin /rpc" },
      deployment: { network: dep.network, factory: dep.PermafrostFactory.address, implementation: dep.implementation, reserve: dep.PermafrostReserve.address, mainnet: null, mainnetNote: "mainnet address appears at deploy" },
      vaults: { count: Number(await F.call(dep.PermafrostFactory.address, ABI.factory, "vaultCount")), label: "local fork" },
      valueInside: { ...indexer.value(), label: "local fork" },
      reserve: await reserveInfo(),
      exposure: ex ? { measuredAt: ex.measuredAt, ageSec: Math.floor(Date.now() / 1000) - ex.measuredAt, exposed: ex.totals.exposed, eoa: ex.totals.eoa } : null,
      token: { ca: null, label: "Contract address appears here at launch" },
      events: await recentEvents(),
      server: { startedAt, sseClients: sse.count() },
    };
  }

  async function relay(req, res) {
    const { to, data } = await readBody(req);
    if (!isAddr(to) || typeof data !== "string" || !/^0x[0-9a-fA-F]*$/.test(data)) return fail(res, 400, "need { to, data }");
    let fn;
    try {
      const target = to.toLowerCase() === dep.PermafrostFactory.address.toLowerCase() ? ABI.factory : ABI.vault;
      fn = decodeFunctionData({ abi: target, data }).functionName;
      if (target === ABI.factory && fn !== "createVault") return fail(res, 403, "only createVault is relayed on the factory");
      if (target === ABI.vault) {
        if (!RELAY_VAULT.has(fn)) return fail(res, 403, `${fn} is not relayed`);
        if (!(await F.call(dep.PermafrostFactory.address, ABI.factory, "isVault", [to]))) return fail(res, 404, "not a Permafrost vault");
      }
    } catch {
      return fail(res, 400, "calldata does not decode to a Permafrost call");
    }
    try {
      const rc = await fresh(() => F.send(F.RELAYER, to, data, { label: `relay ${fn}` }));
      return ok(res, { network: "local fork", fn, tx: rc.transactionHash, block: Number(BigInt(rc.blockNumber)), gasUsed: Number(BigInt(rc.gasUsed)), relayer: F.RELAYER });
    } catch (e) {
      return fail(res, 422, `reverted on the fork: ${e.message.replace(/^fork tx reverted: /, "")}`);
    }
  }

  async function faucet(req, res) {
    const { address } = await readBody(req);
    if (!isAddr(address)) return fail(res, 400, "need { address }");
    const k = address.toLowerCase(), t = Date.now();
    if (t - (faucetSeen.get(k) || 0) < 60_000) return fail(res, 429, "one faucet drip per address per minute");
    faucetSeen.set(k, t);
    await fresh(() => F.send(F.RELAYER, address, "0x", { value: 2n * 10n ** 17n, label: "fork faucet ETH" }));
    const isVault = await F.call(dep.PermafrostFactory.address, ABI.factory, "isVault", [address]);
    if (!isVault) await fresh(() => F.faucetToken(F.USDG, address, 250n * 10n ** 6n));
    return ok(res, { network: "local fork", address, eth: "0.2", usdg: isVault ? "0" : "250", note: "local fork only: written to fork state, never mainnet" });
  }

  async function handle(req, res, url, onError = () => {}) {
    const p = url.pathname.replace(/\/+$/, "");
    try {
      if (req.method === "POST" && p === "/api/v1/relay") return await relay(req, res);
      if (req.method === "POST" && p === "/api/v1/fork/faucet") return await faucet(req, res);
      if (req.method !== "GET") return fail(res, 405, "method not allowed");
      if (p === "/api/v1/events") return sse.handle(req, res);
      if (p === "/api/v1/status") return ok(res, await status());
      if (p === "/api/v1/exposure") {
        const ex = exposure.get();
        return ex ? ok(res, { ...ex, ageSec: Math.floor(Date.now() / 1000) - ex.measuredAt }) : fail(res, 503, "first exposure sample is still being measured");
      }
      if (p === "/api/v1/fork-run") return ok(res, F.forkRun());
      if (p === "/api/v1/contracts") return ok(res, { network: dep.network, chainId: 4663, factory: dep.PermafrostFactory, reserve: dep.PermafrostReserve, implementation: dep.implementation, router: dep.router, weth: dep.weth, caps: dep.caps, abi: "/abi.json", mainnet: null });
      if (p === "/api/v1/tokens") return ok(res, F.TOKENS);
      const vm = p.match(/^\/api\/v1\/vaults\/(0x[0-9a-fA-F]{40})$/);
      if (vm) {
        const v = await vaultInfo(vm[1]);
        return ok(res, v || { network: "local fork", address: vm[1], created: false, note: "no Permafrost vault at this address on the local fork (yet)" });
      }
      if (p === "/api/v1/vaults") return fail(res, 400, "use /api/v1/vaults/:address");
      return fail(res, 404, "unknown endpoint");
    } catch (e) {
      onError(e);
      return fail(res, e.status || 500, e.status ? e.message : "server error: " + e.message.slice(0, 120));
    }
  }
  handle.setFresh = (f) => { fresh = f; };
  return handle;
}
