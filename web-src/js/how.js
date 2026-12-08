// How it works: scroll-driven walk through one withdraw. The 67 bars are the real digits of the fork run signature
// (data-digits, written at build time from docs/out): step 1 climbs each chain to its signed digit, step 2 ships the calldata,
// step 3 climbs the rest to position 15, step 4 compares the ends and freezes the next key hash in.
import { $, $$, boot, num, reduced } from "./lib/site.js";
boot();

const tk = $("#tk");
if (tk) {
  const digits = tk.dataset.digits.split(",").map(Number);
  const spent = digits.reduce((a, d) => a + d, 0), rest = digits.reduce((a, d) => a + 15 - d, 0);
  const wrap = $("#tk-chains");
  wrap.innerHTML = digits.map((_, i) => `<b class="${i >= 64 ? "ck" : ""}"><i></i></b>`).join("");
  const fills = $$("i", wrap);
  const steps = $$(".tk-step", tk);
  const bytes = Number(tk.dataset.bytes.replace(/,/g, ""));
  const PH = ["1 / 4 sign", "2 / 4 submit", "3 / 4 verify", "4 / 4 match"];
  const KEY = ["hash steps by you", "calldata", "hash steps by the contract", "result"];
  const clamp = (x) => Math.min(1, Math.max(0, x));
  function render(p) {
    const seg = Math.min(3, Math.floor(p * 4)), t = clamp(p * 4 - seg);
    const level = digits.map((d) => (seg === 0 ? d * t : seg === 1 ? d : seg === 2 ? d + (15 - d) * t : 15));
    fills.forEach((el, i) => (el.style.transform = `scaleY(${(level[i] / 15).toFixed(3)})`));
    wrap.dataset.ph = String(seg);
    steps.forEach((el, i) => el.classList.toggle("on", i === seg));
    const done = level.reduce((a, l) => a + Math.floor(l), 0);
    $("#tk-phase").textContent = PH[seg];
    $("#tk-count").textContent = `${num(done)} of ${num(spent + rest)} hash steps`;
    $("#tk-bytes").style.transform = `scaleX(${seg === 1 ? t.toFixed(3) : seg > 1 ? 1 : 0})`;
    $("#tk-k").textContent = KEY[seg];
    $("#tk-v").textContent = [
      `${num(Math.min(done, spent))} of ${num(spent)}`,
      `${num(Math.round(bytes * t))} of ${num(bytes)} bytes`,
      `${num(Math.max(0, done - spent))} of ${num(rest)}`,
      `67 ends match, key ${tk.dataset.before} to ${tk.dataset.after}`,
    ][seg];
    $("#tk-tx").textContent = tk.dataset.tx;
  }
  if (reduced) { render(1); steps.forEach((s) => s.classList.add("on")); }
  else {
    render(0);
    import("./lib/gs.js").then(({ gsapST }) => gsapST()).then(({ ScrollTrigger }) => {
      ScrollTrigger.create({ trigger: ".tk-steps", start: "top 60%", end: "bottom 62%", scrub: 0.4, onUpdate: (self) => render(self.progress) });
    }).catch(() => render(1));
  }
}
