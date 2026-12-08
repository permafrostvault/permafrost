// Permafrost v6 logo directions: hairline, quiet, premium. Each fn(mode, sw) -> inner SVG for a 32 x 32 viewBox.
// mode "light" = ink strokes on light/porcelain, "dark" = white strokes on ink. One ice-blue accent per mark.
export const INK = "#14181D", ICE = "#3D9BE0", ICE_DK = "#7CC4F2", PORC = "#F2F4F7";
const c = (m) => (m === "dark" ? "#F2F4F7" : INK), ice = (m) => (m === "dark" ? ICE_DK : ICE);
const S = (m, sw, extra = "") => `fill="none" stroke="${c(m)}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round"${extra}`;

// 1) Hairline faceted P: the v5 P as even thin outlines, the lower-right facet filled ice blue.
export const FACETS = ["9,6 11.6,7.9 11.6,26 9,26", "11.6,7.9 14,9.6 14,26 11.6,26", "9,6 21,6 17.6,9.6 14,9.6 11.6,7.9", "21,6 26,11.6 19.2,11.6 17.6,9.6", "26,11.6 21,18.6 17.6,14.4 19.2,11.6", "21,18.6 14,18.6 14,14.4 17.6,14.4"];
const hairline = (m, sw = 1.05) => FACETS.map((p, i) => `<polygon points="${p}" ${i === 4 ? `fill="${ice(m)}" stroke="${ice(m)}"` : `fill="none" stroke="${c(m)}"`} stroke-width="${sw}" stroke-linejoin="round"/>`).join("");

// 2) Crystal monogram: slim stem, the bowl is half of a hexagonal ice crystal, one small ice facet.
const crystal = (m, sw = 1.05) => `<path d="M11 6V26M11 6H18.5L24 12.5L18.5 19H11M11 12.5H24M18.5 6V19" ${S(m, sw)}/><path d="M18.5 12.5H24L18.5 19Z" fill="${ice(m)}" stroke="${ice(m)}" stroke-width="${sw}" stroke-linejoin="round"/>`;

// 3) Porcelain tile: light tile, ink hairline P, a single ice-blue hairline cut through the bowl.
const P3 = "M11.5 26V6H18a6.2 6.2 0 0 1 0 12.4H11.5";
const tileP = (m, sw = 1.5) => `<rect x=".5" y=".5" width="31" height="31" rx="8" fill="${m === "dark" ? INK : PORC}" stroke="${m === "dark" ? "#3B434C" : "rgba(20,24,29,.16)"}"/><path d="${P3}" ${S(m, sw)}/><path d="M14.8 15.6L21.6 8.8" stroke="${ice(m)}" stroke-width="${sw * .8}" stroke-linecap="round"/>`;

// 4) Open P: stem and bowl as one fine stroke that stops short; the gap holds the next one-time key as an ice dot.
const openP = (m, sw = 1.5) => `<path d="M11.5 26V6H18a6.2 6.2 0 0 1 0 12.4H15" ${S(m, sw)}/><circle cx="11.5" cy="18.4" r="1.7" fill="${ice(m)}"/>`;

export const DIRECTIONS = [
  { id: "hairline", name: "1  Hairline faceted P", fn: hairline, sw: [1.05, 1.7] },
  { id: "crystal", name: "2  Crystal monogram", fn: crystal, sw: [1.05, 1.7] },
  { id: "tile", name: "3  Porcelain tile + ice cut", fn: tileP, sw: [1.5, 2.2], tile: true },
  { id: "open", name: "4  Open P, next key in the gap", fn: openP, sw: [1.5, 2.2] },
];
export const svg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${inner}</svg>`;

// ---- chosen mark (v6 pick = porcelain tile) -------------------------------------------------------------------
export const markSvg = (mode = "light", sw = 1.5) => svg(tileP(mode, sw));
export const favSvg = (mode = "light") => svg(tileP(mode, 2.1)); // heavier hairline so 16 px keeps the P
// Animated: the P strokes draw (hairline stroke-draw), then the ice cut draws and glints (~1.2 s). Plays when the parent
// gets .mk-play (loader, brand hover). Without it the mark is fully drawn, so no-JS and reduced motion see the plain mark.
export function animatedMarkSvg(cls = "mk") {
  const w = 1.5;
  return `<svg class="${cls}" viewBox="0 0 32 32" aria-hidden="true"><rect x=".5" y=".5" width="31" height="31" rx="8" fill="${PORC}" stroke="rgba(20,24,29,.16)"/><path class="f" style="--i:0;--c:${INK};--w:${w}" d="${P3}" pathLength="1"/><path class="f ice" style="--i:4;--c:${ICE};--w:${w * .8}" d="M14.8 15.6L21.6 8.8" pathLength="1"/></svg>`;
}
