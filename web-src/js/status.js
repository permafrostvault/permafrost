import { boot, api, num, usd, ago, short, countUp, onEvents, $ } from "./lib/site.js";

const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
const setNum = (id, n, opts) => { const el = document.getElementById(id); if (el) countUp(el, n, opts); };
let last = 0;

async function read() {
  try {
    const s = await api("/status");
    if (s.mainnet.block) setNum("s-block", s.mainnet.block, { ms: 1200 }); else set("s-block", "unavailable");
    set("s-interval", s.mainnet.intervalSec ? `block interval ${s.mainnet.intervalSec.toFixed(3)} s` : "block interval unavailable");
    setNum("s-fork", s.fork.block, { ms: 1200 });
    set("s-forked", s.fork.forkedFromBlock ? `forked from block ${num(s.fork.forkedFromBlock)}` : "forked from block unknown");
    setNum("s-vaults", s.vaults.count);
    setNum("s-value", s.valueInside.usd, { dp: 2, prefix: "$" });
    set("s-reserve", `${s.reserve.eth} ETH, ${s.reserve.usdg} USDG`);
    set("s-exposure", s.exposure ? ago(s.exposure.ageSec) : "no sample yet");
    set("s-factory", short(s.deployment.factory, 10));
    set("s-impl", short(s.deployment.implementation, 10));
    set("s-sse", num(s.server.sseClients));
    set("s-updated", "Last updated: " + new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC");
    last = Date.now();
    if (!feedSeeded) { feedSeeded = true; [...s.events.last].reverse().forEach((e) => addItem(e, false)); }
  } catch (e) {
    set("s-updated", "Last updated: read failed (" + e.message + "), retrying");
  }
}

// ------------------------------------------------------------------ Vault Watch: live ticker + event feed (aggregate, no addresses)
const LABEL = { Withdrawn: "withdraw", Rotated: "key rotated", Deposited: "deposit", vault: "vault created", RecoverySet: "recovery set", RecoveryStarted: "recovery started", RecoveryCancelled: "recovery cancelled", RecoveryFinished: "recovery finished" };
const COUNT_AT = { Withdrawn: 0, Rotated: 1, Deposited: 2, vault: 3 };
let feedSeeded = false, seen = 0;
const counts = [0, 0, 0, 0];
function addItem(ev, live) {
  const list = $("#vw-list");
  if (!list) return;
  const li = document.createElement("li");
  li.className = "vw-it" + (live ? " fresh" : "");
  li.dataset.t = ev.type;
  const name = document.createElement("b");
  name.textContent = LABEL[ev.type] || ev.type;
  const meta = document.createElement("span");
  meta.className = "mono";
  meta.textContent = `fork block ${num(ev.block)}${ev.nonce != null ? ", key counter " + ev.nonce : ""}${live ? ", just now" : ""}`;
  li.append(name, meta);
  list.prepend(li);
  while (list.children.length > 12) list.lastElementChild.remove();
  if (live && ev.type in COUNT_AT) {
    counts[COUNT_AT[ev.type]]++;
    $$counts().forEach((b, i) => (b.textContent = counts[i]));
  }
}
const $$counts = () => [...document.querySelectorAll("#vw-counts b")];

async function ticker() {
  try {
    const g = await api("/gas");
    set("vw-gas", g.gasPriceGwei.toFixed(4) + " gwei");
    set("vw-eth", "$" + num(g.ethUsd, 2));
  } catch { set("vw-gas", "unavailable"); }
}
function onBlock(b) {
  seen++;
  setNum("vw-block", b.block, { ms: 400 });
  set("vw-seen", num(seen));
  const p = $("#vw-pulse");
  if (p) { p.classList.remove("go"); void p.offsetWidth; p.classList.add("go"); }
  if (Date.now() - last > 3000) read();
}

boot({ block: (b) => { setNum("s-block", b.block, { ms: 400 }); onBlock(b); }, ...onEvents((ev) => { addItem(ev, true); read(); }) });
api("/status").then((s) => s.mainnet.block && setNum("vw-block", s.mainnet.block, { ms: 900 })).catch(() => {});
ticker();
setInterval(ticker, 15000);
read();
setInterval(read, 10000);
