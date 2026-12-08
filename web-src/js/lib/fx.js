// Shared motion layer (v5): frost page transitions, interactive snow background, pointer light on hero
// art, the right-edge depth rail, Lenis smooth scroll and count-up numbers. Everything here is skipped for reduced motion;
// the pointer effects also need a fine pointer. No layout properties are animated (transform, opacity, clip-path only).
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
import { gsapST } from "./gs.js";
import { initMotion } from "./motion.js";
export let lenis = null;

/** Scroll to a hash target, through Lenis when it is running. */
export function scrollToEl(el) {
  if (lenis) lenis.scrollTo(el, { offset: -88, duration: 1.1 });
  else el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
}

/** Number that counts from its last value to `to`. Stores the current value in data-v; plain text when motion is off. */
export function countUp(el, to, { dp = 0, prefix = "", suffix = "", ms = 900 } = {}) {
  const f = (n) => prefix + n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp }) + suffix;
  const from = Number(el.dataset.v ?? 0);
  el.dataset.v = String(to);
  if (reduced || from === to || !Number.isFinite(to)) { el.textContent = f(to); return; }
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms), e = 1 - (1 - k) ** 3;
    el.textContent = f(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ------------------------------------------------------------------ page transitions: a short frost fade out
function transitions() {
  if ("onpagereveal" in window && CSS.supports("view-transition-name: x")) return; // cross-document View Transitions do the frost wipe (css/fx-motion.css)
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest("a[href]");
    if (!a || a.target || a.hasAttribute("download")) return;
    const u = new URL(a.href, location.href);
    if (u.origin !== location.origin || (u.pathname === location.pathname && u.search === location.search)) return;
    if (/\.(json|txt|md|tgz|zip)$/.test(u.pathname) || u.pathname.startsWith("/dl/") || u.pathname.startsWith("/api/")) return;
    e.preventDefault();
    const v = Object.assign(document.createElement("div"), { id: "fx-leave", innerHTML: "<i></i>" });
    document.body.append(v);
    requestAnimationFrame(() => v.classList.add("on"));
    setTimeout(() => (location.href = u.href), 190);
  });
  addEventListener("pageshow", () => $("#fx-leave")?.remove());
}

// ------------------------------------------------------------------ snow: the page background is the interactive layer (owner 7 Dec:
// buttons and cards stay still). Soft flakes drift down behind the chrome, sway, parallax with scroll and part around the pointer.
const SNOW_MAX_DPR = 1.5, POINTER_REACH = 130, POINTER_PUSH = 2.4;
function snow() {
  const cv = Object.assign(document.createElement("canvas"), { id: "snow" });
  cv.setAttribute("aria-hidden", "true");
  document.body.append(cv);
  const ctx = cv.getContext("2d");
  if (!ctx) return;
  let w = 0, h = 0, dpr = 1, flakes = [], lastY = scrollY, px = -1e4, py = -1e4, running = true;
  const make = (y) => {
    const z = Math.random(); // depth: 0 far (small, slow, faint) .. 1 near
    return { x: Math.random() * w, y: y ?? Math.random() * h, z, r: 0.8 + z * 2.6, vy: 0.25 + z * 0.75, ph: Math.random() * 6.28, sw: 0.3 + Math.random() * 0.7, dx: 0, dy: 0 };
  };
  const size = () => {
    dpr = Math.min(devicePixelRatio || 1, SNOW_MAX_DPR);
    w = innerWidth; h = innerHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.round(Math.min(110, (w * h) / 14000));
    while (flakes.length < n) flakes.push(make());
    flakes.length = n;
  };
  const frame = (t) => {
    if (!running) return;
    const ds = scrollY - lastY; lastY = scrollY;
    ctx.clearRect(0, 0, w, h);
    for (const f of flakes) {
      f.y += f.vy - ds * (0.15 + f.z * 0.35);
      f.x += Math.sin(t / 1600 + f.ph) * f.sw * 0.35;
      const ex = f.x - px, ey = f.y - py, d = Math.hypot(ex, ey);
      if (d < POINTER_REACH && d > 0.1) { const k = (1 - d / POINTER_REACH) * POINTER_PUSH; f.dx += (ex / d) * k; f.dy += (ey / d) * k; }
      f.dx *= 0.9; f.dy *= 0.9; f.x += f.dx; f.y += f.dy;
      if (f.y > h + 6) Object.assign(f, make(-6));
      else if (f.y < -8) Object.assign(f, make(h + 6));
      if (f.x < -6) f.x = w + 6; else if (f.x > w + 6) f.x = -6;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, 6.2832);
      ctx.fillStyle = `rgba(120,165,205,${(0.22 + f.z * 0.4).toFixed(3)})`;
      ctx.fill();
    }
    requestAnimationFrame(frame);
  };
  addEventListener("resize", size);
  addEventListener("pf:gust", () => { for (const f of flakes) { f.dx += (1.5 + Math.random() * 2.2) * (0.4 + f.z); f.dy -= 0.5 * f.z; } });
  addEventListener("pointermove", (e) => { px = e.clientX; py = e.clientY; }, { passive: true });
  document.addEventListener("pointerleave", () => { px = py = -1e4; });
  document.addEventListener("visibilitychange", () => { running = !document.hidden; if (running) { lastY = scrollY; requestAnimationFrame(frame); } });
  size();
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ soft ice light that follows the pointer on hero art
function heroLight() {
  for (const host of $$(".stage-media, .ph-art")) {
    host.append(Object.assign(document.createElement("i"), { className: "glow", ariaHidden: "true" }));
    let q = false, ev;
    host.parentElement.addEventListener("pointermove", (e) => {
      ev = e;
      if (q) return;
      q = true;
      requestAnimationFrame(() => {
        q = false;
        const r = host.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
        host.style.setProperty("--lx", (x * 100).toFixed(1) + "%");
        host.style.setProperty("--ly", (y * 100).toFixed(1) + "%");
        host.style.setProperty("--px", (x - 0.5).toFixed(3));
        host.style.setProperty("--py", (y - 0.5).toFixed(3));
        host.classList.add("lit");
      });
    }, { passive: true });
    host.parentElement.addEventListener("pointerleave", () => { host.classList.remove("lit"); host.style.setProperty("--px", "0"); host.style.setProperty("--py", "0"); });
  }
}

// ------------------------------------------------------------------ depth rail: thin porcelain rail, ice-blue fill, one clickable tick per section
function rail() {
  if (matchMedia("(max-width: 980px)").matches) return;
  const secs = $$("main section[id], main section[aria-labelledby]").filter((s) => s.offsetHeight > 120);
  if (secs.length < 3) return;
  const nav = Object.assign(document.createElement("nav"), { id: "gauge", ariaLabel: "Page sections", innerHTML: '<div class="rl"><i class="fill"></i></div><ol></ol>' });
  const ol = $("ol", nav), fill = $(".fill", nav);
  const items = secs.map((s, i) => {
    if (!s.id) s.id = "s-" + (s.getAttribute("aria-labelledby") || i);
    const h = document.getElementById(s.getAttribute("aria-labelledby") || "")?.textContent.trim() || s.getAttribute("aria-label") || "Section " + (i + 1);
    const li = document.createElement("li"), a = document.createElement("a");
    a.href = "#" + s.id; a.setAttribute("aria-label", h); a.dataset.label = h;
    li.append(a); ol.append(li);
    return { s, a, li };
  });
  document.body.append(nav);
  const place = () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    for (const it of items) it.li.style.top = (Math.min(1, Math.max(0, (it.s.offsetTop - 80) / max)) * 100).toFixed(2) + "%";
  };
  let on = -1, q = false;
  const update = () => {
    q = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    fill.style.transform = `scaleY(${max > 0 ? Math.min(1, scrollY / max).toFixed(4) : 0})`;
    const mid = innerHeight * 0.45;
    let k = 0;
    items.forEach((it, i) => { if (it.s.getBoundingClientRect().top <= mid) k = i; });
    if (k === on) return;
    on = k;
    items.forEach((it, i) => { it.a.classList.toggle("on", i === k); it.a.classList.toggle("past", i < k); });
  };
  const queue = () => { if (!q) { q = true; requestAnimationFrame(update); } };
  addEventListener("scroll", queue, { passive: true });
  addEventListener("resize", () => { place(); queue(); });
  addEventListener("load", () => { place(); queue(); });
  place(); update();
}

// ------------------------------------------------------------------ Lenis smooth scroll, loaded after load; hash links go through it
function smooth() {
  if (!fine) return;
  const start = async () => {
    const [{ gsap, ScrollTrigger }, { default: Lenis }] = await Promise.all([gsapST(), import("lenis")]);
    lenis = new Lenis({ lerp: 0.1, wheelMultiplier: 0.95, allowNestedScroll: true });
    document.documentElement.classList.add("lenis");
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add((t) => lenis.raf(t * 1000));
    document.addEventListener("click", (e) => {
      const a = e.target.closest("a[href*='#']");
      if (!a || e.defaultPrevented) return;
      const u = new URL(a.href, location.href);
      if (u.pathname !== location.pathname || !u.hash) return;
      const el = document.getElementById(decodeURIComponent(u.hash.slice(1)));
      if (!el) return;
      e.preventDefault();
      history.pushState(null, "", u.hash);
      scrollToEl(el);
    });
    dispatchEvent(new Event("pf:lenis"));
  };
  addEventListener("load", () => ("requestIdleCallback" in window ? requestIdleCallback(start, { timeout: 2500 }) : setTimeout(start, 1200)), { once: true });
}

export function initFx() {
  if (reduced) return;
  transitions();
  initMotion();
  snow();
  if (fine) heroLight();
  rail();
  smooth();
}
