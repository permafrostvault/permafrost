// 404: the logo as an exploded crystal. Each facet of the mark sits on its own layer at a different depth; drag to spin it,
// let go and it keeps its momentum and settles slowly. Arrow keys also turn it. Reduced motion: a still, flat mark.
import { $, boot, reduced } from "./lib/site.js";
import { F6, ICE, INK, MID, PALE } from "../brand/marks-v5.js";
boot();

const host = $("#crys");
if (host) {
  const tone = ["#fff", PALE, MID, ICE];
  const layer = (inner, z) => `<svg class="cl" viewBox="0 0 32 32" aria-hidden="true" style="transform:translateZ(${z}px)">${inner}</svg>`;
  const tile = `<rect width="32" height="32" rx="8" fill="${INK}"/>`;
  const facets = (sign) => F6.map(([p, k], i) => layer(`<polygon points="${p}" fill="${tone[k]}" stroke="${tone[k]}" stroke-width=".3" stroke-linejoin="round"/>`, sign * (14 + [4, 0, 8, 2, 12, 6][i] * 3))).join("");
  // the same facets sit behind the tile too, so the crystal reads from both sides
  host.innerHTML = `<div class="cs">${facets(-1)}${layer(tile, 0)}${facets(1)}</div>`;
  if (!reduced) {
    const cs = $(".cs", host);
    let ry = -24, rx = 14, vy = 0.25, vx = 0, drag = false, lx = 0, ly = 0;
    const apply = () => { cs.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`; };
    const tick = () => {
      if (!drag) {
        ry += vy; rx += vx;
        vy *= 0.97; vx *= 0.97;
        if (Math.abs(vy) < 0.18) vy = vy < 0 ? -0.18 : 0.18; // idle spin never stops completely
        rx += (14 - rx) * 0.02;
      }
      apply();
      requestAnimationFrame(tick);
    };
    host.addEventListener("pointerdown", (e) => { drag = true; lx = e.clientX; ly = e.clientY; host.setPointerCapture(e.pointerId); host.classList.add("grab"); });
    host.addEventListener("pointermove", (e) => {
      if (!drag) return;
      vy = (e.clientX - lx) * 0.45; vx = -(e.clientY - ly) * 0.35;
      ry += vy; rx = Math.max(-70, Math.min(70, rx + vx));
      lx = e.clientX; ly = e.clientY;
    });
    const end = () => { drag = false; host.classList.remove("grab"); };
    host.addEventListener("pointerup", end);
    host.addEventListener("pointercancel", end);
    host.tabIndex = 0;
    host.addEventListener("keydown", (e) => {
      const d = { ArrowLeft: [-14, 0], ArrowRight: [14, 0], ArrowUp: [0, 8], ArrowDown: [0, -8] }[e.key];
      if (d) { e.preventDefault(); vy = d[0]; vx = d[1]; }
    });
    requestAnimationFrame(tick);
  }
}
