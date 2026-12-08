// Renders the hero chip still(s) from the live three.js scene (?still=1): web/media/v8/chip-{1920,1440,960}.webp, 16:10, transparent.
// node scripts/render-still.mjs   (server on :5380 serving the current build)
import { chromium } from "playwright-core";
import fs from "node:fs";
const BASE = process.env.BASE || "http://127.0.0.1:5380";
fs.mkdirSync("web/media/v8", { recursive: true });
const b = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" });
for (const [w, h] of [[1920, 1200], [1440, 900], [960, 600]]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await p.goto(BASE + "/?still=1", { waitUntil: "load" });
  for (let i = 0; i < 120 && !(await p.evaluate(() => !!window.__stillReady)); i++) await p.waitForTimeout(250);
  const url = await p.evaluate(() => window.__still("image/webp", 0.9));
  fs.writeFileSync(`web/media/v8/chip-${w}.webp`, Buffer.from(url.split(",")[1], "base64"));
  console.log(`chip-${w}.webp`, fs.statSync(`web/media/v8/chip-${w}.webp`).size, "bytes", errs);
  await p.close();
}
await b.close();
