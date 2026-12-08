import { boot, api, $, utc, num, countUp, onEvents } from "./lib/site.js";

const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
const setNum = (id, n, opts) => { const el = document.getElementById(id); if (el) countUp(el, n, opts); };

async function read() {
  try {
    const s = await api("/status");
    const r = s.reserve;
    set("a-reserve", r.address);
    setNum("r-eth", Number(r.eth), { dp: 4 });
    setNum("r-usdg", Number(r.usdg), { dp: 2 });
    set("r-bb", r.buyAndBurnLive ? "Live" : "Waiting");
    set("r-note", r.note);
    setNum("r-burns", r.burnCount);
    set("r-token", r.token || "not set");
    set("r-at", utc(Math.floor(Date.now() / 1000)).replace(" UTC", ""));
    // timeline: stage 1 is live data, stages 2 to 4 follow the contract state (waiting until the token is set)
    set("tl-eth", `${num(Number(r.eth), 4)} ETH collected`);
    set("tl-usdg", `${num(Number(r.usdg), 2)} USDG collected`);
    set("tl-token", r.token || "not set yet");
    set("tl-burns", `${num(r.burnCount)} burns so far`);
    const lit = r.buyAndBurnLive ? (r.burnCount > 0 ? 4 : 3) : 1;
    document.getElementById("tl")?.style.setProperty("--tl", String(Math.max(0.04, (lit - 1) / 3)));
    document.querySelectorAll("#tl .tl-s").forEach((li, i) => li.classList.toggle("lit", i < lit));
  } catch {
    set("r-at", "read failed");
  }
}

boot({ block: () => {}, ...onEvents(() => read()) });
read();
setInterval(read, 10000);
void $;

// ------------------------------------------------------------------ the fee-to-burn timeline slides sideways while its section is pinned (desktop)
if (!matchMedia("(prefers-reduced-motion: reduce)").matches && matchMedia("(min-width: 980px) and (hover: hover)").matches) {
  addEventListener("load", async () => {
    const tl = document.getElementById("tl"), wrap = tl?.closest(".wrap");
    if (!tl || !wrap) return;
    const gs = await import("./lib/gs.js");
    const { gsap } = await gs.gsapST();
    tl.classList.add("hstrip"); wrap.classList.add("hstrip-wrap");
    const dist = () => Math.max(0, tl.scrollWidth - wrap.clientWidth);
    if (dist() < 40) return;
    gsap.to(tl, { x: () => -dist(), ease: "none", scrollTrigger: { trigger: "#timeline", start: "top 72px", end: () => "+=" + dist(), pin: true, scrub: 0.5, invalidateOnRefresh: true } });
    gs.refreshSoon();
  }, { once: true });
}
