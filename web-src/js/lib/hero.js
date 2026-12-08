// Home hero (v8). Desktop with motion and WebGL: the three.js chip (lib/chip3d.js, lazy) freezes in when the loader leaves, follows
// the pointer (max 8 degrees, damped), and the hero is pinned for three scroll beats: sign -> burn the key -> next key frozen in.
// Phones, reduced motion, low-power devices and no-WebGL: the pre-rendered still of the same scene plus a CSS-only pulse, no pin.
// ?still=1 (build tool): renders the deterministic still frame and exposes window.__still(). Never runs on other pages.
import { $, $$, reduced } from "./site.js";
import { gsapST, refreshSoon } from "./gs.js";

const BEATS = [[0, 0.34], [0.34, 0.66], [0.66, 1.01]];
const PIN_SCROLL = "+=230%";
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lowPower = () => matchMedia("(max-width: 899px)").matches || (navigator.hardwareConcurrency || 8) <= 4 || navigator.connection?.saveData;
const hasWebGL = () => { try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; } };

export async function initHero() {
  const hero = $("#hero"), pinEl = $("#hero-pin"), stage = $("#stage"), cv = $("#chip");
  if (!hero || !stage || !cv) return;
  const still = new URLSearchParams(location.search).has("still");
  if (still) return stillMode(cv);
  if (reduced || lowPower() || !hasWebGL()) return;

  const beats = $$("#beats li"), copy = $("#hero-copy");
  let chip = null, live = false;

  // three.js loads after the page has painted; the still stays until the chip is ready and the loader is leaving
  const make = async () => {
    const { createChip } = await import("./chip3d.js");
    chip = createChip(cv);
    await chip.warm();
    return chip;
  };
  const ready = new Promise((r) => (document.documentElement.classList.contains("ready") ? r() : addEventListener("pf:ready", r, { once: true })));
  const boot = make().catch(() => null);
  window.__heroReady = boot; // the loader waits for it (within its own cap)
  const idle = new Promise((r) => (document.readyState === "complete" ? r() : addEventListener("load", r, { once: true })));
  await idle;
  const c = await boot;
  if (!c) return;
  const { gsap, ScrollTrigger } = await gsapST();

  // ---- scroll story: one pure function of progress p, so scrubbing works both ways
  const S = c.S, st = { p: 0 };
  let beat = -1;
  const apply = (p) => {
    S.cam = smooth(0, 0.22, p);
    S.boost = 0.7 * smooth(0.08, 0.3, p) - 0.7 * smooth(0.36, 0.5, p);
    S.wave = p < 0.34 ? -9 : -0.4 + (c.maxLen + 1.6) * smooth(0.34, 0.62, p);
    S.crack = smooth(0.36, 0.5, p); S.fade = smooth(0.48, 0.62, p); S.next = smooth(0.62, 0.9, p);
    const k = smooth(0, 0.16, p);
    copy.style.opacity = String(1 - k);
    copy.style.transform = `translate3d(0,${(-k * 36).toFixed(1)}px,0)`;
    copy.style.pointerEvents = k > 0.6 ? "none" : "";
    hero.style.setProperty("--p", p.toFixed(3));
    const b = BEATS.findIndex(([a, z]) => p >= a && p < z);
    if (b !== beat) { beat = b; beats.forEach((li, i) => li.classList.toggle("on", i === b)); }
  };
  hero.classList.add("pinned");
  gsap.to(st, {
    p: 1, ease: "none", onUpdate: () => apply(st.p),
    scrollTrigger: { trigger: hero, start: "top top", end: PIN_SCROLL, pin: pinEl, scrub: 0.5, anticipatePin: 1, refreshPriority: 3, invalidateOnRefresh: true },
  });
  apply(0);
  refreshSoon();

  // ---- intro: the frost grows from the edges to the centre, pins and traces follow, the P lights last
  const intro = () => {
    if (live) return; live = true;
    stage.classList.add("live");
    c.start();
    const tl = gsap.timeline({ defaults: { ease: "power2.out" } });
    tl.to(S, { reveal: 1, duration: 1.7, ease: "power1.inOut" }, 0.05)
      .to(S, { pins: 1, duration: 0.7 }, 0.95)
      .to(S, { trace: 1, duration: 1.7, ease: "power2.inOut" }, 1.0)
      .to(S, { die: 1, duration: 0.8 }, 1.55)
      .to(S, { glow: 1, duration: 1.0, ease: "power3.out" }, 2.0);
    dispatchEvent(new CustomEvent("pf:hero-intro", { detail: tl }));
  };
  await ready;
  intro();

  // ---- pointer tilt (fine pointers only)
  if (matchMedia("(hover: hover) and (pointer: fine)").matches) {
    hero.addEventListener("pointermove", (e) => { const r = hero.getBoundingClientRect(); c.point(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1); }, { passive: true });
    hero.addEventListener("pointerleave", () => c.point(0, 0));
  }
  addEventListener("pf:lenis", () => ScrollTrigger.refresh(), { once: true });
}

async function stillMode(cv) {
  document.documentElement.classList.add("still-mode");
  const { createChip } = await import("./chip3d.js");
  const chip = createChip(cv, { still: true });
  await chip.warm();
  chip.stillFrame();
  window.__still = (type = "image/webp", q = 0.92) => { chip.stillFrame(); return cv.toDataURL(type, q); };
  window.__stillReady = true;
}
