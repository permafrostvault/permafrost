// Rendered video loops: muted, inline, looping, lazy. A loop gets its poster and sources only when it comes near the
// viewport, plays while visible and pauses off screen or in a hidden tab. Reduced motion or Save-Data = poster only.
// Small screens get the 800/960 px encodes. Hero loops (data-eager) start after the load event so the poster is the LCP.
import { reduced } from "./site.js";

const small = matchMedia("(max-width: 720px)").matches;
const stillOnly = reduced || navigator.connection?.saveData;

function attach(v) {
  if (v.dataset.ready) return;
  v.dataset.ready = "1";
  if (v.dataset.poster) v.poster = small ? v.dataset.poster.replace(/\.webp$/, "-sm.webp") : v.dataset.poster;
  if (stillOnly) return;
  const base = `/media/${v.dataset.name}${small ? "-sm" : ""}`;
  for (const [ext, type] of [["webm", 'video/webm; codecs="vp9"'], ["mp4", "video/mp4"]]) {
    const s = document.createElement("source");
    s.src = `${base}.${ext}`;
    s.type = type;
    v.append(s);
  }
  v.addEventListener("playing", () => v.classList.add("on"), { once: true });
  v.load();
  if (visible.has(v)) play(v);
}

const visible = new Set();
const play = (v) => !stillOnly && !document.hidden && v.play().catch(() => {});

export function startLoops(root = document) {
  const vids = [...root.querySelectorAll("video.lv")];
  const near = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting || e.target.hasAttribute("data-eager")) return;
    attach(e.target);
    near.unobserve(e.target);
  }), { rootMargin: "150px 0px" });
  const seen = new IntersectionObserver((es) => es.forEach((e) => {
    const v = e.target;
    if (e.isIntersecting) { visible.add(v); if (v.dataset.ready) play(v); }
    else { visible.delete(v); v.pause(); }
  }), { threshold: 0.05 });
  vids.forEach((v) => { near.observe(v); seen.observe(v); });
  document.addEventListener("visibilitychange", () => {
    for (const v of visible) document.hidden ? v.pause() : play(v);
  });
  const eager = vids.filter((v) => v.hasAttribute("data-eager"));
  const go = () => eager.forEach((v) => { attach(v); if (visible.has(v)) play(v); });
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 300));
  if (document.readyState === "complete") idle(go, { timeout: 1500 });
  else addEventListener("load", () => idle(go, { timeout: 1500 }), { once: true });
}
