// Home v4: hero loop (desktop, lazy), use-case tabs, the costs table + calculator priced at the live Robinhood Chain
// gas price (GET /api/v1/gas, read-only mainnet), the reserve line (/status), and the in-page WOTS+ signing demo
// (SDK loaded when the card nears the viewport, then it signs once by itself; Replay signs again with a fresh key).
import { $, $$, api, boot, countUp, num, onEvents, reduced, usd, utc } from "./lib/site.js";
import { initHero } from "./lib/hero.js";

const feed = [];
initHero();
boot(onEvents((ev) => { if (ev.type === "Withdrawn" || ev.type === "Deposited") reserve(); freeze(ev, true); }));

// ------------------------------------------------------------------ use-case tabs (arrow keys move between tabs)
const tabs = $$('[role="tab"]');
function pick(tab, focus = false) {
  tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
  });
  if (focus) tab.focus();
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => pick(t));
  t.addEventListener("keydown", (e) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (d) { e.preventDefault(); pick(tabs[(i + d + tabs.length) % tabs.length], true); }
  });
});
$$("[data-tab]").forEach((a) => a.addEventListener("click", () => {
  const t = document.getElementById("t-" + a.dataset.tab);
  if (t) pick(t);
}));

// ------------------------------------------------------------------ costs: live gas price x measured gas
const WITHDRAW_GAS = 268_414; // ETH withdraw, fork receipt
let gas = null;
function priceRows() {
  if (!gas) return;
  const gp = Number(gas.gasPriceWei);
  $$("#gas-table tbody tr").forEach((tr) => {
    const g = Number(tr.dataset.gas) + (tr.dataset.l1 && gas.l1?.gasForL1 ? gas.l1.gasForL1 : 0);
    const eth = (g * gp) / 1e18;
    const c = tr.querySelector(".c");
    c.innerHTML = `$${(eth * gas.ethUsd).toFixed(4)}<small>${eth.toFixed(8)} ETH</small>`;
  });
  $("#gas-l1").textContent = gas.l1?.gasForL1 != null ? `${num(gas.l1.gasForL1)} extra gas units right now for ${num(gas.l1.calldataBytes)} bytes (NodeInterface estimate, included in the withdraw rows)` : "not available right now";
  $("#calc-gp").textContent = `${gas.gasPriceGwei.toFixed(4)} gwei`;
  $("#calc-usd").textContent = `$${num(gas.ethUsd, 2)}`;
  $("#calc-at").textContent = utc(gas.readAt);
  calc();
}
function calc() {
  if (!gas) return;
  const v = Number($("#calc-eth").value.trim());
  const per = ((WITHDRAW_GAS + (gas.l1?.gasForL1 || 0)) * Number(gas.gasPriceWei)) / 1e18;
  const out = $("#calc-n"), sub = $("#calc-sub");
  if (!(v > 0) || !Number.isFinite(v) || v > 1000) { out.textContent = "-"; sub.textContent = "enter an ETH amount above 0 and up to 1,000"; return; }
  out.textContent = num(Math.floor(v / per));
  sub.textContent = `ETH withdrawals at ${num(WITHDRAW_GAS + (gas.l1?.gasForL1 || 0))} gas each, $${(per * gas.ethUsd).toFixed(4)} per withdraw now`;
}
$("#calc-eth")?.addEventListener("input", calc);
async function loadGas() {
  try { gas = await api("/gas"); priceRows(); } catch (e) { $("#gas-l1").textContent = "live gas price unavailable: " + e.message; $("#calc-sub").textContent = "live gas price unavailable"; }
}
loadGas();
setInterval(loadGas, 30_000);

// ------------------------------------------------------------------ reserve (pricing card)
async function reserve() {
  try {
    const s = await api("/status");
    $("#r-bal").textContent = `${s.reserve.eth} ETH + ${s.reserve.usdg} USDG`;
    $("#r-live").textContent = s.reserve.buyAndBurnLive ? "live" : "off until launch";
  } catch { $("#r-bal").textContent = "offline"; }
}
reserve();

// ------------------------------------------------------------------ signing demo: load the SDK near the card, sign once
const demo = $("#demo");
if (demo) {
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    import("./signdemo.js").then((m) => m.startSignDemo(demo, { auto: true })).catch((err) => ($("#sg-phase").textContent = "could not load the signer: " + err.message));
  }, { rootMargin: "300px 0px" });
  io.observe(demo);
}

// ------------------------------------------------------------------ freeze meter: 12 slots, one per real vault event on the fork
const SLOTS = 12;
const KIND = { Withdrawn: "w", Rotated: "r", Deposited: "d", vault: "v" };
const LABEL = { Withdrawn: "withdraw", Rotated: "key rotated", Deposited: "deposit", vault: "vault created", RecoverySet: "recovery set", RecoveryStarted: "recovery started", RecoveryCancelled: "recovery cancelled", RecoveryFinished: "recovery finished" };
const track = $("#fm-track");
if (track) track.innerHTML = Array.from({ length: SLOTS }, () => "<i></i>").join("");
function freeze(ev, live) {
  if (!track) return;
  feed.push(ev);
  if (feed.length > SLOTS) feed.shift();
  [...track.children].forEach((el, i) => {
    const e = feed[i - (SLOTS - feed.length)];
    el.className = e ? "on k-" + (KIND[e.type] || "r") : "";
    el.title = e ? `${LABEL[e.type] || e.type}, fork block ${num(e.block)}` : "";
  });
  const last = track.lastElementChild;
  if (live && !reduced) { last.classList.remove("pop"); void last.offsetWidth; last.classList.add("pop"); }
  $("#fm-last").textContent = `${LABEL[ev.type] || ev.type}, fork block ${num(ev.block)}${live ? ", just now" : ""}`;
  if (live) meter();
}
async function meter() {
  try {
    const s = await api("/status");
    countUp($("#fm-vaults"), s.vaults.count);
    countUp($("#fm-events"), s.events.total);
    countUp($("#fm-value"), s.valueInside.usd, { dp: 2, prefix: "$" });
    if (s.mainnet.block) countUp($("#fm-block"), s.mainnet.block, { ms: 1400 });
    if (!feed.length) [...s.events.last].reverse().forEach((e) => freeze(e, false));
  } catch { $("#fm-last").textContent = "chain read unavailable"; }
}
meter();
if (track) new IntersectionObserver(([e], io) => { if (e.isIntersecting) { io.disconnect(); meter(); } }).observe(track);

// ------------------------------------------------------------------ stat cards: count up when they scroll in
$$("[data-count]").forEach((el) => {
  el.dataset.v = "0";
  const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); countUp(el, Number(el.dataset.count), { suffix: el.dataset.suffix || "", ms: 1100 }); } }, { threshold: 0.6 });
  io.observe(el);
});

// ------------------------------------------------------------------ costs: slider (log scale 0.0001 to 10 ETH) <-> text box
const range = $("#calc-range"), box = $("#calc-eth");
const fromRange = (v) => 10 ** (-4 + 0.05 * Number(v));
const fmtEth = (n) => String(Number(n.toPrecision(2)));
if (range && box) {
  range.addEventListener("input", () => { box.value = fmtEth(fromRange(range.value)); calc(); });
  box.addEventListener("input", () => { const v = Number(box.value); if (v > 0) range.value = String(Math.min(100, Math.max(0, Math.round((Math.log10(v) + 4) / 0.05)))); });
}

// ------------------------------------------------------------------ stat cards rise once the pinned hero lets go
if (!reduced && matchMedia("(min-width: 900px) and (hover: hover)").matches) {
  addEventListener("load", async () => {
    const { gsapST } = await import("./lib/gs.js");
    const { gsap } = await gsapST();
    gsap.from(".stats .stat", { y: 26, opacity: 0, stagger: 0.09, duration: 0.8, ease: "expo.out", scrollTrigger: { trigger: ".stats", start: "top 92%", once: true } });
  }, { once: true });
}

// ------------------------------------------------------------------ pinned story: how a withdraw works, four steps, the signature card follows
if (!reduced && matchMedia("(min-width: 980px) and (min-height: 740px) and (hover: hover)").matches) {
  addEventListener("load", async () => {
    const how = $("#how .how"), steps = $$("#how .steps > li"), rows = $$("#how .sigcard dl > div");
    if (!how || steps.length < 4 || !rows.length) return;
    const gs = await import("./lib/gs.js");
    const { ScrollTrigger } = await gs.gsapST();
    // which rows of the real fork-run signature each step is about
    const MAP = [["Asset", "To", "Amount", "Signature"], ["To", "Amount", "Gas used"], ["Key hash before", "Signature"], ["Next key hash", "Nonce", "Gas used"]];
    const label = (r) => r.querySelector("dt")?.textContent.trim();
    how.classList.add("story");
    how.insertAdjacentHTML("beforeend", '<div class="story-bar" aria-hidden="true"><u></u></div>');
    let cur = -1;
    const set = (i) => {
      if (i === cur) return;
      cur = i;
      steps.forEach((li, k) => li.classList.toggle("cur", k === i));
      rows.forEach((r) => r.classList.toggle("lit", MAP[i].includes(label(r))));
    };
    set(0);
    ScrollTrigger.create({
      trigger: how, start: "top 96px", end: "+=240%", pin: true, refreshPriority: 2, invalidateOnRefresh: true,
      onUpdate: (self) => { set(Math.min(3, Math.floor(self.progress * 4))); how.style.setProperty("--sp", self.progress.toFixed(3)); },
    });
    gs.refreshSoon();
  }, { once: true });
}
