// Motion system (v8), shared by every page. Headlines: each word sits in an overflow mask and slides up (CSS transition, started by an
// IntersectionObserver, so there is no GSAP on the critical path). Hairlines draw in, big images clip-reveal, an ice-dot cursor follows the
// pointer on desktop, and the snow gets one gust per section. Never animated: ids, addresses, chain ids, fixed facts. No magnetic buttons, no card tilt.
import { gsapST } from "./gs.js";
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;

/** Wrap every word of a heading in .w > .wi (inline elements such as .it and .gr are walked, not flattened). Returns the .wi spans. */
function splitWords(root) {
  const out = [];
  const walk = (node) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        for (const part of n.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) { frag.append(part); continue; }
          const w = document.createElement("span"), i = document.createElement("span");
          w.className = "w"; i.className = "wi"; i.textContent = part; w.append(i); frag.append(w); out.push(i);
        }
        n.replaceWith(frag);
      } else if (n.nodeType === 1 && !n.classList.contains("w")) walk(n);
    }
  };
  walk(root);
  return out;
}

function headlines() {
  const heads = $$("main h1, main h2");
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -8% 0px" });
  for (const h of heads) {
    if (!h.offsetParent || h.closest("[hidden]")) { h.classList.add("sp"); continue; }
    const label = h.textContent.replace(/\s+/g, " ").trim();
    const words = splitWords(h);
    const tops = [...new Set(words.map((w) => Math.round(w.getBoundingClientRect().top)))].sort((a, b) => a - b);
    const seen = {};
    words.forEach((w) => {
      const line = tops.indexOf(Math.round(w.getBoundingClientRect().top)), k = (seen[line] = (seen[line] ?? -1) + 1);
      w.style.setProperty("--d", (line * 0.09 + k * 0.03).toFixed(2) + "s");
    });
    h.setAttribute("aria-label", label);
    h.classList.add("sp", "split");
    if (h.id === "h-hero") {
      const go = () => setTimeout(() => h.classList.add("in"), 120);
      document.documentElement.classList.contains("ready") ? go() : addEventListener("pf:ready", go, { once: true });
    } else io.observe(h);
  }
}

async function decor() {
  const { gsap, ScrollTrigger } = await gsapST();
  ScrollTrigger.batch(".sec-head, .page-head .ph-copy", { start: "top 90%", once: true, onEnter: (els) => els.forEach((e) => e.classList.add("in")) });
  // clip-path reveal on big images that start below the first screen
  for (const img of $$("img.art, img.end-art, .relay-art img")) {
    if (img.getBoundingClientRect().top < innerHeight * 0.9) continue;
    gsap.fromTo(img, { clipPath: "inset(0% 0% 100% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 1.1, ease: "expo.out", clearProps: "clipPath", scrollTrigger: { trigger: img, start: "top 88%", once: true } });
  }
  // one snow gust the first time each section comes in
  for (const s of $$("main > section:not(.hero)")) ScrollTrigger.create({ trigger: s, start: "top 75%", once: true, onEnter: () => dispatchEvent(new Event("pf:gust")) });
}

async function cursor() {
  if (!fine) return;
  const el = document.createElement("i");
  el.id = "cur"; el.setAttribute("aria-hidden", "true");
  document.body.append(el);
  const { gsap } = await gsapST();
  const xTo = gsap.quickTo(el, "x", { duration: 0.3, ease: "power3" }), yTo = gsap.quickTo(el, "y", { duration: 0.3, ease: "power3" });
  let shown = false;
  addEventListener("pointermove", (e) => {
    if (!shown) { shown = true; gsap.set(el, { x: e.clientX, y: e.clientY }); el.classList.add("on"); }
    xTo(e.clientX); yTo(e.clientY);
  }, { passive: true });
  document.addEventListener("pointerover", (e) => el.classList.toggle("big", !!e.target.closest?.("a, button, summary, [role=tab], label, input, select, textarea")), { passive: true });
  document.addEventListener("pointerleave", () => { shown = false; el.classList.remove("on"); });
}

export function initMotion() {
  headlines();
  decor();
  cursor();
}
