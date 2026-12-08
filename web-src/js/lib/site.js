// Shared chrome for every page: launch bar, nav, toast, reveal-on-scroll, live block chip, API + format helpers.
import { runLoader } from "./loader.js";
import { initFx, countUp, scrollToEl } from "./fx.js";
export { countUp, scrollToEl };
export const TOKEN = { ca: "", pons: "", chart: "" }; // filled at launch; empty = bar shows the label only

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const EXPLORER = "https://robinhoodchain.blockscout.com";

export async function api(path, opts) {
  const r = await fetch("/api/v1" + path, opts);
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || "request failed");
  return j.data;
}
export const post = (path, body) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const short = (a, n = 6) => (a ? a.slice(0, n) + "..." + a.slice(-4) : "");
export const num = (n, dp = 0) => Number(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const usd = (n) => "$" + (n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e4 ? num(Math.round(n / 1000)) + "k" : num(n, n < 100 ? 2 : 0));
export const utc = (s) => new Date(s * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
export function units(raw, dec, dp = 4) {
  return (Number(BigInt(raw)) / 10 ** dec).toLocaleString("en-US", { maximumFractionDigits: dp });
}
export function ago(sec) {
  if (sec < 90) return sec + " s ago";
  if (sec < 5400) return Math.round(sec / 60) + " min ago";
  return Math.round(sec / 3600) + " h ago";
}

let toastT;
export function toast(msg, err = false) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.toggle("err", err);
  t.classList.add("show");
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove("show"), 4200);
}

export function copy(text, what = "Copied") {
  if (!navigator.clipboard) return toast("Copy is not available here: select the text instead", true);
  navigator.clipboard.writeText(text).then(() => toast(what), () => toast("Copy failed: select the text instead", true));
}

function launchBar() {
  if (!TOKEN.ca) return;
  $$("[data-ca]").forEach((el) => (el.textContent = el.hasAttribute("data-ca-short") ? short(TOKEN.ca) : TOKEN.ca));
  for (const id of ["lb-copy", "ca-copy"]) {
    const b = document.getElementById(id);
    if (!b) continue;
    b.hidden = false;
    b.disabled = false;
    b.onclick = () => copy(TOKEN.ca, "Contract address copied");
  }
  if (TOKEN.pons) Object.assign($("#lb-buy"), { href: TOKEN.pons, hidden: false });
  if (TOKEN.chart) Object.assign($("#lb-chart"), { href: TOKEN.chart, hidden: false });
}

function nav() {
  const here = location.pathname.replace(/\/$/, "") || "/";
  $$(".nav a").forEach((a) => { if (a.getAttribute("href") === here && !a.classList.contains("btn")) a.setAttribute("aria-current", "page"); });
  const t = $("#navtoggle");
  t?.addEventListener("click", () => {
    const open = $("#nav").classList.toggle("open");
    t.setAttribute("aria-expanded", String(open));
  });
  // header dropdowns are <details>: one open at a time, closed by a click outside, Escape or picking a link
  const dds = $$(".dd");
  dds.forEach((d) => d.addEventListener("toggle", () => d.open && dds.forEach((o) => o !== d && (o.open = false))));
  document.addEventListener("click", (e) => dds.forEach((d) => (!d.contains(e.target) || e.target.closest(".dd-menu a")) && (d.open = false)));
  document.addEventListener("keydown", (e) => e.key === "Escape" && dds.forEach((d) => (d.open = false)));
  $$("[data-copy]").forEach((b) => b.addEventListener("click", () => copy(document.getElementById(b.dataset.copy).textContent.trim(), "Address copied")));
}

// Reveal runs to the end: once an element has entered (or been scrolled past) it gets .in and stays fully opaque.
// A sweep after each scroll settles catches anything the observer skipped (fast jumps, anchor links).
export function reveal(root = document) {
  const els = $$(".rise", root);
  const nth = new Map();
  els.forEach((e) => { const i = nth.get(e.parentElement) ?? 0; nth.set(e.parentElement, i + 1); e.style.setProperty("--rd", Math.min(i, 6)); });
  if (reduced || !("IntersectionObserver" in window)) { els.forEach((e) => e.classList.add("in")); return; }
  const show = (el) => { el.classList.add("in"); io.unobserve(el); setTimeout(() => el.classList.add("rd0"), 1400); };
  const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && show(e.target)), { rootMargin: "0px 0px -4% 0px" });
  els.forEach((e) => io.observe(e));
  let t;
  const sweep = () => els.forEach((el) => !el.classList.contains("in") && el.getBoundingClientRect().top < innerHeight && show(el));
  addEventListener("scroll", () => { clearTimeout(t); t = setTimeout(sweep, 120); }, { passive: true });
  sweep();
}

/** Server-sent events (EventSource reconnects by itself). handlers: { block, Withdrawn, Rotated, vault, ... } */
export function events(handlers) {
  if (!("EventSource" in window)) return null;
  const es = new EventSource("/api/v1/events");
  for (const [k, fn] of Object.entries(handlers)) es.addEventListener(k, (e) => fn(JSON.parse(e.data)));
  return es;
}

function blockChip(es) {
  const el = $("#lb-block");
  if (!el) return;
  const b = $("b", el);
  const show = (n) => (b.textContent = num(n));
  api("/status").then((s) => s.mainnet.block && show(s.mainnet.block)).catch(() => {});
  es?.addEventListener("block", (e) => show(JSON.parse(e.data).block));
}

// Every code block gets a Copy button; the toast confirms it.
function copyButtons() {
  $$("pre").forEach((pre) => {
    const text = pre.textContent.trim();
    if (!text || pre.querySelector(".pcopy")) return;
    pre.classList.add("has-copy");
    const b = Object.assign(document.createElement("button"), { type: "button", className: "pcopy", textContent: "Copy" });
    b.setAttribute("aria-label", "Copy this code block");
    b.addEventListener("click", () => copy(pre.id === "try-out" ? pre.textContent.replace(/^Copy/, "").trim() : text, "Copied to clipboard"));
    pre.append(b);
  });
}

/** Every vault event the SSE stream carries, mapped onto one callback (event.type says which). */
export const EV = ["vault", "Deposited", "Withdrawn", "Rotated", "RecoverySet", "RecoveryStarted", "RecoveryCancelled", "RecoveryFinished"];
export const onEvents = (fn) => Object.fromEntries(EV.map((k) => [k, fn]));

export function boot(handlers = {}) {
  runLoader();
  if (!reduced) document.documentElement.classList.add("js");
  launchBar();
  nav();
  reveal();
  copyButtons();
  initFx();
  const es = events(handlers);
  blockChip(es);
  return es;
}
