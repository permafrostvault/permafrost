// GSAP + ScrollTrigger, loaded once on demand and shared by every motion module. Lenis (lib/fx.js) drives the same ticker.
// Pins are created at different times (hero after three.js is ready, the rest on load), so every creator calls refreshSoon() and
// ScrollTrigger recalculates all of them top to bottom (refreshPriority) in one pass.
let ready, timer, ST;
export function gsapST() {
  ready ??= Promise.all([import("gsap"), import("gsap/ScrollTrigger")]).then(([g, s]) => {
    const { gsap } = g, { ScrollTrigger } = s;
    gsap.registerPlugin(ScrollTrigger);
    gsap.ticker.lagSmoothing(0);
    ST = ScrollTrigger;
    document.fonts?.ready.then(refreshSoon);
    return { gsap, ScrollTrigger };
  });
  return ready;
}
export function refreshSoon() {
  clearTimeout(timer);
  timer = setTimeout(() => ST?.refresh(), 80);
}
