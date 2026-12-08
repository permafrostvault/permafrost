// Vault app state ribbon: seed shown -> frozen -> deposit landed -> withdraw verified. The ice line fills to the reached state;
// every stage is set only from something that really happened on the fork (words generated, vault created on chain, balance
// read, withdraw receipt). It never moves backwards on its own.
const STAGES = ["seed", "frozen", "funded", "verified"];
let reached = -1;

export function vstate(stage, note) {
  const root = document.getElementById("vs");
  if (!root) return;
  const i = STAGES.indexOf(stage);
  if (i < 0) return;
  if (i > reached) {
    reached = i;
    root.style.setProperty("--vs", String(i / (STAGES.length - 1)));
    [...root.querySelectorAll("li")].forEach((li, k) => {
      li.classList.toggle("done", k < i);
      li.classList.toggle("now", k === i);
    });
    root.hidden = false;
  }
  const li = root.querySelectorAll("li")[i];
  if (note && li) li.querySelector("small").textContent = note;
  if (li) { li.classList.remove("ping"); void li.offsetWidth; li.classList.add("ping"); }
}

/** After a verified withdraw: every bar of the sign grid climbs to full and turns ice blue, left to right. */
export function chainsVerified() {
  const grid = document.getElementById("signgrid");
  if (!grid) return;
  grid.classList.add("verified");
  [...grid.querySelectorAll("b")].forEach((b, i) => setTimeout(() => (b.style.height = "100%"), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : i * 14));
}
