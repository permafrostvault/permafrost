// Loading screen. First visit in a session: the mark freezes in while a thin ice-blue line follows REAL loading (fonts, the
// first image, the first chain read, window load) and a mono readout shows the block and gas price as they arrive. Reveal
// starts at 1.6 s at the latest, so the screen is gone inside 2.0 s. Later pages in the session: mark only, ~400 ms.
// Click or Esc skips. Reduced motion: no loader. sessionStorage is wrapped in try/catch (private mode, blocked storage).
const FLAG = "pf-ld";
const fmt = (n) => Number(n).toLocaleString("en-US");

export function runLoader() {
  const ld = document.getElementById("ld");
  if (!ld) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { ld.remove(); document.documentElement.classList.add("ready"); dispatchEvent(new Event("pf:ready")); return; }
  let seen = false;
  try { seen = !!sessionStorage.getItem(FLAG); } catch { /* storage blocked: treat as first visit */ }
  if (seen) ld.classList.add("q");
  const [MIN, MAX] = seen ? [200, 380] : [1250, 1600];
  const line = ld.querySelector(".ld-line i"), read = ld.querySelector(".ld-read");
  let finished = false, done = 0, total = 0;

  const finish = () => {
    if (finished) return;
    finished = true;
    try { sessionStorage.setItem(FLAG, "1"); } catch { /* ignore */ }
    ld.classList.add("out");
    document.documentElement.classList.add("ready");
    dispatchEvent(new Event("pf:ready"));
    setTimeout(() => ld.remove(), seen ? 260 : 520);
  };
  const check = () => { if (done >= total && performance.now() >= MIN) finish(); };
  const task = (p) => {
    total++;
    Promise.resolve(p).catch(() => {}).finally(() => { done++; line.style.setProperty("--p", Math.max(0.06, done / total).toFixed(2)); check(); });
  };

  task(document.fonts?.ready);
  task(document.readyState === "complete" ? 0 : new Promise((r) => addEventListener("load", r, { once: true })));
  const img = document.querySelector(".stage-media img, .ph-art img");
  if (img && !seen) task(img.complete ? 0 : new Promise((r) => { img.addEventListener("load", r, { once: true }); img.addEventListener("error", r, { once: true }); }));
  if (!seen && window.__heroReady) task(Promise.race([window.__heroReady, new Promise((r) => setTimeout(r, 1500))]));
  if (!seen) {
    let block = "", gas = "";
    const show = () => { read.textContent = [block && "block " + block, gas && "gas " + gas].filter(Boolean).join(" · ") || "reading the chain"; };
    task(fetch("/api/v1/status").then((r) => r.json()).then((j) => { if (!j.ok || !j.data.mainnet.block) throw new Error("no block"); block = fmt(j.data.mainnet.block); show(); }).catch((e) => { read.textContent = "chain read unavailable"; throw e; }));
    task(fetch("/api/v1/gas").then((r) => r.json()).then((j) => { if (j.ok) { gas = j.data.gasPriceGwei.toFixed(4) + " gwei"; show(); } }));
  }
  setTimeout(check, Math.max(0, MIN - performance.now()));
  setTimeout(finish, Math.max(0, MAX - performance.now()));
  ld.addEventListener("pointerdown", finish);
  addEventListener("keydown", (e) => e.key === "Escape" && finish());
}
