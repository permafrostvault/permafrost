import { boot, api, units, esc, short, reduced, $, $$ } from "./lib/site.js";
boot();

// ------------------------------------------------------------------ flip-a-byte playground: the SDK loads when the box nears the viewport
const box = $("#flip-box");
if (box) {
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    import("./flip.js").then((m) => m.startFlip(box)).catch((err) => ($("#flip-res").textContent = "could not load the signer: " + err.message));
  }, { rootMargin: "300px 0px" });
  io.observe(box);
}

// ------------------------------------------------------------------ threat cards: a two-line preview that opens on click (all text stays in the page; reduced motion keeps everything open)
if (!reduced) {
  $$("#threat .qa > div, #not .qa > div").forEach((card) => {
    const h = $("h3", card);
    if (!h) return;
    card.classList.add("xp");
    h.tabIndex = 0;
    h.setAttribute("role", "button");
    h.setAttribute("aria-expanded", "false");
    const toggle = () => { const on = card.classList.toggle("open"); h.setAttribute("aria-expanded", String(on)); };
    h.addEventListener("click", toggle);
    h.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
  });
}

(async () => {
  try {
    const [c, t] = await Promise.all([api("/contracts"), api("/tokens")]);
    const dec = { ETH: 18, WETH: 18 };
    for (const k of t.tokens) dec[k.symbol] = k.decimals;
    const rows = c.caps.map((x) => `<tr><td>${esc(x.symbol)}</td><td class="m">${x.address === "0x0000000000000000000000000000000000000000" ? "native ETH" : esc(short(x.address, 10))}</td><td class="m">${units(x.cap, dec[x.symbol] ?? 18, 2)}</td></tr>`).join("");
    document.getElementById("caps-body").innerHTML = rows;
    document.getElementById("caps-table").hidden = false;
    document.getElementById("caps-fallback").hidden = true;
  } catch {
    document.getElementById("caps-note").insertAdjacentText("beforeend", " Live table unavailable, showing the static summary above.");
  }
})();
