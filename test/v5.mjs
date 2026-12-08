// v5 interaction test: every new interaction on every page, console errors, 390 px overflow, reduced motion.
// node test/v5.mjs  (server on :5380)
import { chromium } from "playwright-core";
import fs from "node:fs";
const B = process.env.BASE || "http://127.0.0.1:5380";
const b = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const res = [], errs = [];
const ok = (name, pass, info = "") => { res.push({ name, pass: !!pass, info }); console.log(pass ? "PASS" : "FAIL", name, info); };
const ctx = async (o = {}) => b.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 }, ...o });
async function open(c, path) {
  const p = await c.newPage();
  p.on("console", (m) => m.type() === "error" && !(path.includes("nope") && /404/.test(m.text())) && errs.push(path + " " + m.text()));
  p.on("pageerror", (e) => errs.push(path + " " + e.message));
  await p.goto(B + path, { waitUntil: "load" });
  await p.waitForFunction(() => !document.getElementById("ld"), null, { timeout: 4000 });
  return p;
}
const c = await ctx();
const skipLd = async (p) => p.evaluate(() => sessionStorage.setItem("pf-ld", "1"));

// ---------------- home
{
  const p = await open(c, "/");
  ok("home: depth rail with ticks", await p.locator("#gauge a").count() >= 5, await p.locator("#gauge a").count());
  await p.waitForSelector("#stage.live", { timeout: 20000 }).catch(() => {});
  ok("home: hero chip canvas live (three.js) and the still hidden", await p.evaluate(() => document.querySelector("#stage")?.classList.contains("live") && getComputedStyle(document.querySelector("#stage .still")).opacity === "0"));
  await p.mouse.move(720, 600); await p.mouse.move(820, 640); await p.waitForTimeout(400);
  ok("home: ice-dot cursor follows the pointer", await p.evaluate(() => !!document.querySelector("#cur.on")));
  await p.waitForSelector("#fm-track i.on", { timeout: 6000 }).catch(() => {});
  ok("home: freeze meter shows real events", await p.locator("#fm-track i.on").count() > 0, await p.locator("#fm-track i.on").count());
  await p.locator("#fm").scrollIntoViewIfNeeded(); await p.waitForTimeout(1500);
  const vaults = await p.textContent("#fm-vaults"), api = await (await fetch(B + "/api/v1/status")).json();
  ok("home: meter vault count equals API", Number(vaults.replace(/,/g, "")) === api.data.vaults.count, vaults + " vs " + api.data.vaults.count);
  await p.locator("#calc-range").scrollIntoViewIfNeeded();
  const before = await p.inputValue("#calc-eth");
  await p.locator("#calc-range").fill("60"); await p.waitForTimeout(200);
  const after = await p.inputValue("#calc-eth");
  ok("home: costs slider drives the ETH box", before !== after && Number(after) === 0.1, `${before} -> ${after}`);
  await p.locator("#t-stocks").click();
  ok("home: tab panel switches", await p.locator("#p-stocks").isVisible());
  await p.locator(".bc-a").hover(); await p.waitForTimeout(300);
  ok("home: cards and buttons stay still on hover (no tilt, no magnetic)", await p.evaluate(() => getComputedStyle(document.querySelector(".bc-a")).transform === "none" && !document.querySelector("[data-tilt]") && getComputedStyle(document.querySelector(".btn")).translate === "none"));
  await p.close();
}
// ---------------- /how
{
  const p = await open(c, "/how");
  await p.waitForTimeout(600);
  const bars0 = await p.evaluate(() => [...document.querySelectorAll("#tk-chains i")].filter((i) => parseFloat(i.style.transform.replace(/[^0-9.]/g, "")) > 0).length);
  const total = await p.locator("#tk-chains i").count();
  ok("how: 67 chain bars from the real digits", total === 67, total);
  await p.locator("#tk").scrollIntoViewIfNeeded();
  await p.evaluate(() => { const r = document.querySelector(".tk-steps").getBoundingClientRect(); scrollTo(0, scrollY + r.top + r.height * 0.5 - 400); });
  await p.waitForTimeout(1200);
  const mid = await p.textContent("#tk-phase");
  await p.evaluate(() => { const r = document.querySelector(".tk-steps").getBoundingClientRect(); scrollTo(0, scrollY + r.bottom - 400); });
  await p.waitForTimeout(1200);
  const end = await p.textContent("#tk-phase"), v = await p.textContent("#tk-v");
  ok("how: scroll moves through the phases", mid !== end && /4 \/ 4/.test(end), `${mid} -> ${end}; ${v}`);
  ok("how: steps start empty", bars0 === 0, bars0);
  await p.close();
}
// ---------------- vault ribbon (UI present and hidden until something real happens)
{
  const p = await open(c, "/vault");
  ok("vault: state ribbon present, hidden before a seed", await p.evaluate(() => { const r = document.getElementById("vs"); return !!r && r.hidden; }));
  await p.locator("#b-new").click(); await p.waitForTimeout(800);
  ok("vault: ribbon shows 'Seed shown' after creating a seed", await p.evaluate(() => { const r = document.getElementById("vs"); return !r.hidden && r.querySelector("li.now b").textContent === "Seed shown"; }));
  await p.close();
}
// ---------------- security
{
  const p = await open(c, "/security");
  await p.locator("#flip-box").scrollIntoViewIfNeeded();
  await p.waitForSelector("#flip-grid i", { timeout: 8000 });
  ok("security: signed, verifies", /Verifies/.test(await p.textContent("#flip-res")));
  await p.locator("#flip-grid i").nth(5).click();
  ok("security: flipping a byte is rejected", /BadSignature/.test(await p.textContent("#flip-res")));
  await p.click("#flip-undo");
  ok("security: undo restores a valid signature", /Verifies/.test(await p.textContent("#flip-res")));
  await p.click("#flip-msgbyte");
  ok("security: flipping a message byte is rejected", /BadSignature/.test(await p.textContent("#flip-res")));
  const h = p.locator("#threat .qa > div h3").first();
  await h.scrollIntoViewIfNeeded(); await h.click();
  ok("security: threat card expands", await p.evaluate(() => document.querySelector("#threat .qa > div").classList.contains("open")));
  await p.close();
}
// ---------------- token
{
  const p = await open(c, "/token");
  await p.locator("#tl").scrollIntoViewIfNeeded(); await p.waitForTimeout(800);
  const st = await p.evaluate(() => [...document.querySelectorAll("#tl .tl-s")].map((l) => l.classList.contains("lit")));
  ok("token: timeline lights stage 1 only before launch", st[0] && !st[1] && !st[3], JSON.stringify(st));
  ok("token: later stages labelled 'at launch'", (await p.locator("#tl .pill", { hasText: "at launch" }).count()) === 3);
  await p.close();
}
// ---------------- build + docs
for (const path of ["/build", "/docs"]) {
  const p = await open(c, path);
  await p.locator("#try-run").scrollIntoViewIfNeeded(); await p.click("#try-run"); await p.waitForTimeout(1200);
  ok(path + ": try the API returns live JSON", /"ok": true/.test(await p.textContent("#try-out")), (await p.textContent("#try-meta")));
  await p.selectOption("#try-ep", "/api/v1/status"); await p.waitForTimeout(900);
  ok(path + ": endpoint switch re-runs", /mainnet/.test(await p.textContent("#try-out")));
  ok(path + ": code blocks have copy buttons", (await p.locator("pre .pcopy").count()) > 0);
  await p.close();
}
// ---------------- status
{
  const p = await open(c, "/status");
  await p.waitForSelector("#vw-list li", { timeout: 8000 });
  ok("status: Vault Watch lists recent events", (await p.locator("#vw-list li").count()) > 0);
  ok("status: feed shows no addresses", !/0x[0-9a-fA-F]{8}/.test(await p.textContent("#vw-list")));
  await p.waitForFunction(() => document.getElementById("vw-gas").textContent.includes("gwei"), null, { timeout: 8000 });
  ok("status: live gas ticker", true, await p.textContent("#vw-gas"));
  await p.close();
}
// ---------------- 404
{
  const p = await open(c, "/nope-v5");
  await p.waitForSelector("#crys .cs");
  const t0 = await p.evaluate(() => document.querySelector("#crys .cs").style.transform);
  const bb = await p.locator("#crys").boundingBox();
  await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await p.mouse.down(); await p.mouse.move(bb.x + bb.width / 2 + 120, bb.y + bb.height / 2 + 20, { steps: 6 }); await p.mouse.up();
  await p.waitForTimeout(200);
  const t1 = await p.evaluate(() => document.querySelector("#crys .cs").style.transform);
  ok("404: crystal spins when dragged", t0 !== t1, t0 + " -> " + t1);
  ok("404: link home present", (await p.locator('main a[href="/"]').count()) > 0);
  await p.close();
}
// ---------------- page transition + back
{
  const p = await open(c, "/");
  await skipLd(p);
  await p.locator('.nav a.tok').click();
  await p.waitForURL("**/token", { timeout: 4000 });
  ok("transition: internal link navigates through the frost leave", true);
  await p.close();
}
// ---------------- reduced motion: no loader, no motion layer, content visible
{
  const rc = await ctx({ reducedMotion: "reduce" });
  for (const path of ["/", "/how", "/security", "/token", "/status"]) {
    const p = await rc.newPage();
    p.on("pageerror", (e) => errs.push("rm " + path + " " + e.message));
    await p.goto(B + path, { waitUntil: "load" }); await p.waitForTimeout(400);
    const r = await p.evaluate(() => ({
      loader: !!document.getElementById("ld") && getComputedStyle(document.getElementById("ld")).display !== "none",
      hidden: [...document.querySelectorAll(".rise")].filter((e) => getComputedStyle(e).opacity === "0").length,
      rail: !!document.getElementById("gauge"), tilt: !!document.querySelector("[data-tilt]"), xp: !!document.querySelector(".xp"),
    }));
    ok("reduced motion " + path, !r.loader && r.hidden === 0 && !r.rail && !r.tilt && !r.xp, JSON.stringify(r));
    await p.close();
  }
  await rc.close();
}
// ---------------- 390 px: no horizontal scroll, no errors
{
  const mc = await ctx({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  for (const path of ["/", "/how", "/vault", "/security", "/token", "/build", "/docs", "/status", "/nope-v5"]) {
    const p = await mc.newPage();
    p.on("console", (m) => m.type() === "error" && !(path.includes("nope") && /404/.test(m.text())) && errs.push("m " + path + " " + m.text()));
    p.on("pageerror", (e) => errs.push("m " + path + " " + e.message));
    await p.goto(B + path, { waitUntil: "load" }); await p.waitForTimeout(500);
    const w = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    ok("390px no h-scroll " + path, w.sw <= w.cw + 1, `${w.sw}/${w.cw}`);
    await p.close();
  }
  await mc.close();
}
ok("0 console errors", errs.length === 0, errs.slice(0, 5).join(" | "));
fs.mkdirSync("docs/out/v5", { recursive: true });
fs.writeFileSync("docs/out/v5/interactions.json", JSON.stringify({ at: new Date().toISOString(), pass: res.filter((r) => r.pass).length, total: res.length, res }, null, 1));
console.log(`${res.filter((r) => r.pass).length}/${res.length}`);
await b.close();
