// Permafrost v5 logo directions. Each direction is a function (mode) -> inner SVG for a 32 x 32 viewBox.
// mode "color" = white facets on the ink tile with one ice-blue facet; "ink" = ink on light, no tile; "white" = white
// on ink, no accent. Shared by the logo sheet (sheet-v5.html) and the brand build (scripts/brand-v5.mjs).
export const INK = "#14181D", ICE = "#7CC4F2", PALE = "#D3DCE5", MID = "#A7B6C4";

const tile = (mode) => (mode === "color" ? `<rect width="32" height="32" rx="8" fill="${INK}"/>` : "");
// facet fills per mode: [lit, pale, mid, accent]
const tones = (mode) => mode === "color" ? ["#fff", PALE, MID, ICE] : mode === "white" ? ["#fff", "#fff", "#fff", "#fff"] : [INK, INK, INK, INK];
const cut = (mode) => (mode === "color" ? INK : mode === "white" ? INK : "#fff");

// 3) Faceted P: a P cut from an ice block, flat facets, the lower bowl facet lit = the next one-time key.
export const FACETS = [
  // [points, tone index]
  ["9,6 14,10 14,17.2 9,21", 0],
  ["9,21 14,17.2 14,26 9,26", 1],
  ["9,6 19.6,6 17.6,10 14,10", 1],
  ["19.6,6 24.6,11.6 20,11.6 17.6,10", 0],
  ["24.6,11.6 19.6,17.2 17.6,13.2 20,11.6", 3],
  ["19.6,17.2 14,17.2 14,13.2 17.6,13.2", 2],
];
function faceted(mode) {
  const t = tones(mode);
  const gap = mode === "color" ? 0 : 0.7;
  return tile(mode) + FACETS.map(([p, k], i) => `<polygon data-f="${i}" points="${p}" fill="${t[k]}"${gap ? ` stroke="${cut(mode)}" stroke-width="${gap}" stroke-linejoin="round"` : ""}/>`).join("");
}

// 2) Frozen hex cell P: the bowl is an isometric ice cell (three rhombi), the stem drops from its left edge.
function hexcell(mode) {
  const t = tones(mode);
  const c = [17.5, 12], r = 7.6, h = r * Math.sqrt(3) / 2;
  const P = (dx, dy) => `${(c[0] + dx).toFixed(2)},${(c[1] + dy).toFixed(2)}`;
  const top = [P(0, -r), P(h, -r / 2), P(0, 0), P(-h, -r / 2)].join(" ");
  const right = [P(h, -r / 2), P(h, r / 2), P(0, r), P(0, 0)].join(" ");
  const left = [P(-h, -r / 2), P(0, 0), P(0, r), P(-h, r / 2)].join(" ");
  const s = mode === "color" ? "" : ` stroke="${cut(mode)}" stroke-width=".7" stroke-linejoin="round"`;
  const stemX = c[0] - h;
  return tile(mode) + `<polygon points="${top}" fill="${t[0]}"${s}/><polygon points="${left}" fill="${t[1]}"${s}/><polygon points="${right}" fill="${t[3]}"${s}/><rect x="${(stemX).toFixed(2)}" y="${(c[1] + r / 2 - 0.2).toFixed(2)}" width="4.4" height="${(26 - c[1] - r / 2 + 0.2).toFixed(2)}" fill="${t[1]}"${s}/>`;
}

// 1) Six-fold crystal: arms made of hash-chain segments, one arm tip lit. (BRIEF.md bans snowflake clip-art: kept as a foil.)
function crystal(mode) {
  const t = tones(mode);
  let g = "";
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 - Math.PI / 2, ca = Math.cos(a), sa = Math.sin(a);
    for (let j = 0; j < 3; j++) {
      const r0 = 3.4 + j * 3.6, r1 = r0 + 2.4;
      const col = k === 1 && j === 2 ? t[3] : t[j === 0 ? 0 : 1];
      g += `<line x1="${(16 + ca * r0).toFixed(2)}" y1="${(16 + sa * r0).toFixed(2)}" x2="${(16 + ca * r1).toFixed(2)}" y2="${(16 + sa * r1).toFixed(2)}" stroke="${col}" stroke-width="2.4" stroke-linecap="round"/>`;
    }
  }
  return tile(mode) + g + `<circle cx="16" cy="16" r="1.6" fill="${t[0]}"/>`;
}

// 4) Key bit with frost teeth: a hex bow, a shaft, and three crystal teeth; the last tooth lit.
function keybit(mode) {
  const t = tones(mode);
  return tile(mode) + `<path d="M7 12.4 10.4 10.4 13.8 12.4V16.4L10.4 18.4 7 16.4Z" fill="none" stroke="${t[0]}" stroke-width="2.4" stroke-linejoin="round"/><path d="M13.8 14.4H25.4" stroke="${t[0]}" stroke-width="2.6" stroke-linecap="round"/><path d="M17.6 15.6 18.9 19.6 20.2 15.6Z" fill="${t[1]}"/><path d="M20.8 15.6 22.1 21.2 23.4 15.6Z" fill="${t[1]}"/><path d="M24 15.6 25.3 19.2 26.6 15.6Z" fill="${t[3]}"/>`;
}

// 5) 67 ticks in a ring (one per hash chain) around a bold P; the last three ticks (the checksum) lit.
function ring(mode) {
  const t = tones(mode);
  let g = "";
  for (let k = 0; k < 67; k++) {
    const a = (k / 67) * Math.PI * 2 - Math.PI / 2, ca = Math.cos(a), sa = Math.sin(a);
    g += `<line x1="${(16 + ca * 10.6).toFixed(2)}" y1="${(16 + sa * 10.6).toFixed(2)}" x2="${(16 + ca * 13).toFixed(2)}" y2="${(16 + sa * 13).toFixed(2)}" stroke="${k >= 64 ? t[3] : t[1]}" stroke-width=".55"/>`;
  }
  return tile(mode) + g + `<path d="M13 21.5V10.5h4.2a3.1 3.1 0 0 1 0 6.2H13" fill="none" stroke="${t[0]}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>`;
}

// v4 A for reference
function v4a(mode) {
  const t = tones(mode);
  return tile(mode) + `<path d="M11.5 25V7.5h6.6l4.4 4.4-4.4 4.4h-6.6" fill="none" stroke="${t[0]}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/><circle cx="20.6" cy="23.4" r="2.2" fill="${t[3]}"/>`;
}


// Round 2. 6) Clean faceted P: 2-tone stem, white top bar, pale upper bowl, mid lower bar, the lower-right facet lit ice blue.
export const F6 = [
  ["9,6 11.6,7.9 11.6,26 9,26", 0], ["11.6,7.9 14,9.6 14,26 11.6,26", 1],
  ["9,6 21,6 17.6,9.6 14,9.6 11.6,7.9", 0], ["21,6 26,11.6 19.2,11.6 17.6,9.6", 1],
  ["26,11.6 21,18.6 17.6,14.4 19.2,11.6", 3], ["21,18.6 14,18.6 14,14.4 17.6,14.4", 2],
];
// 7) Same P, but the counter itself is the lit key: a small ice-blue rhombus sits inside the bowl, facets simplified.
const F7 = [
  ["9,6 14,6 14,26 9,26", 0], ["14,6 21,6 26,11.6 14,11.6", 1], ["14,11.6 26,11.6 21,18.6 14,18.6", 2],
];
function facetedList(list, mode, extra = "") {
  const t = tones(mode), gap = mode === "color" ? 0 : 0.7;
  return tile(mode) + list.map(([p, k]) => `<polygon points="${p}" fill="${t[k]}"${gap ? ` stroke="${cut(mode)}" stroke-width="${gap}" stroke-linejoin="round"` : ""}/>`).join("") + extra;
}
const faceted2 = (m) => facetedList(F6, m);
function faceted3(m) {
  const t = tones(m);
  return facetedList(F7, m, `<polygon points="14,11.6 17.4,7.6 20.6,11.6 17.4,15.6" fill="${m === "ink" ? "#fff" : t[3]}"${m === "color" ? "" : ` stroke="${cut(m)}" stroke-width=".7"`}/>`);
}

export const DIRECTIONS = [
  { id: "faceted2", name: "6  Clean faceted P: 2-tone stem, lit lower-right facet", fn: faceted2 },
  { id: "faceted3", name: "7  Faceted P with the next-key rhombus in the bowl", fn: faceted3 },
  { id: "faceted", name: "1  Faceted P: a P cut from an ice block, lit next-key facet", fn: faceted },
  { id: "hexcell", name: "2  Frozen cell P: isometric ice cell as the bowl", fn: hexcell },
  { id: "ring", name: "3  67 ticks: one per hash chain, checksum lit, P inside", fn: ring },
  { id: "keybit", name: "4  Key bit with frost teeth", fn: keybit },
  { id: "crystal", name: "5  Six-fold crystal of chain segments", fn: crystal },
  { id: "v4a", name: "v4 A (current) for comparison", fn: v4a },
];
export const svg = (inner, extra = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"${extra}>${inner}</svg>`;

// ---- chosen mark (v5 pick = faceted2) -------------------------------------------------------------------------
export const PICK = faceted2;
export const faceted2Inner = faceted2;
export const markSvg = () => svg(faceted2("color"));
// Animated version: every facet draws its outline, fills, then the ice facet glints. Plays when the parent gets .mk-play
// (loader, brand hover). Without that class the mark is fully drawn, so no-JS and reduced motion see the plain mark.
export function animatedMarkSvg(cls = "mk") {
  const t = ["#fff", PALE, MID, ICE];
  const fs = F6.map(([p, k], i) => `<polygon class="f${k === 3 ? " ice" : ""}" style="--i:${i};--c:${t[k]}" points="${p}" pathLength="1"/>`).join("");
  return `<svg class="${cls}" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="${INK}"/>${fs}</svg>`;
}
