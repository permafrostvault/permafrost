// Outsider test: headless Chrome against the local site (127.0.0.1:5380) and fork, as a stranger would use it.
//   1. every page loads with 0 console errors; every internal link and CTA on every page answers 200
//   2. /vault with "Relay via server": new seed -> 3-word check -> create -> fork faucet -> withdraw -> rotate
//   3. /vault with a fake EIP-1193 wallet (signs locally with a throwaway fork key, sends eth_sendRawTransaction to /rpc):
//      new seed -> create -> deposit from the wallet -> withdraw -> rotate, gas paid by the wallet
//   4. network log: no request URL or body carries the seed (hex), any 3 consecutive seed words, or the words joined;
//      localStorage and sessionStorage stay empty
// node test/outsider.mjs   (needs `npm run fork` and `npm start`)
import { chromium } from "playwright-core";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { wordsToSeed, toHex } from "../sdk/src/index.ts";

const BASE = process.env.BASE || "http://127.0.0.1:5380";
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PAGES = ["/", "/vault", "/how", "/security", "/token", "/build", "/docs", "/status"];
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? "  " + detail : ""}`); };
const rpc = async (method, params = []) => (await (await fetch(BASE + "/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;

const browser = await chromium.launch({ executablePath: CHROME, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const requests = [];
function watch(page, errors) {
  page.on("request", (r) => requests.push({ url: r.url(), body: r.postData() || "" }));
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
}

// ------------------------------------------------------------------ 1. pages and links
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const links = new Set();
  for (const p of PAGES) {
    const page = await ctx.newPage();
    const errors = [];
    watch(page, errors);
    const res = await page.goto(BASE + p, { waitUntil: "load" });
    await page.waitForTimeout(1200);
    for (const h of await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href")))) links.add(h);
    check(`page ${p} loads, 0 console errors`, res.status() === 200 && errors.length === 0, errors.join(" | ").slice(0, 200));
    await page.close();
  }
  const internal = [...links].filter((h) => h.startsWith("/") && !h.startsWith("//"));
  const bad = [];
  for (const h of internal) {
    const r = await fetch(BASE + h.split("#")[0]);
    if (r.status !== 200) bad.push(`${h} ${r.status}`);
  }
  check(`every internal link and CTA answers 200 (${internal.length} links)`, bad.length === 0, bad.join(", "));
  const ext = [...links].filter((h) => /^https?:/.test(h));
  // explorer, X, and the cited quantum sources (config/qday.json); nothing else
  const CITED = /^https:\/\/(robinhoodchain\.blockscout\.com|x\.com\/permafrostvault|arxiv\.org\/abs\/|pubs\.aip\.org\/|blog\.google\/technology\/research\/google-willow|www\.caltech\.edu\/about\/news\/|nvlpubs\.nist\.gov\/|www\.rfc-editor\.org\/rfc\/rfc8391|github\.com\/ZKNoxHQ\/ETHDILITHIUM)/;
  check(`external links are only the explorer, X and cited sources (${ext.length})`, ext.every((h) => CITED.test(h)), ext.filter((h) => !CITED.test(h)).join(" "));
  await ctx.close();
}

/** Poll a page predicate (page.waitForFunction evals strings, which the site's CSP rightly blocks). */
async function until(page, fn, _arg, { timeout = 30000 } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(fn).catch(() => false)) return;
    await page.waitForTimeout(250);
  }
  throw new Error("timed out waiting for " + fn.toString().slice(0, 120));
}

// ------------------------------------------------------------------ 1b. home v8: chrome, pinned chip hero, tabs, live costs, reserve, sign demo
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  watch(page, errors);
  await page.goto(BASE + "/", { waitUntil: "load" });
  await page.click(".dd:nth-of-type(2) > summary");
  const open = await page.$eval(".dd:nth-of-type(2)", (d) => d.open);
  await page.click("[data-tab=gasless]");
  const gasless = await page.$eval("#p-gasless", (e) => !e.hidden);
  const closed = await page.$$eval(".dd", (ds) => ds.every((d) => !d.open));
  check("home: Use cases dropdown opens, its Gasless link selects that tab and the menu closes", open && gasless && closed);
  await page.click("#t-stocks");
  check("home: use-case tabs switch panels", await page.$eval("#p-stocks", (e) => !e.hidden) && await page.$eval("#p-gasless", (e) => e.hidden));
  await until(page, () => /^\$\d/.test(document.querySelector("#gas-table td.c").textContent) && /\d/.test(document.querySelector("#calc-n").textContent), null, { timeout: 20000 });
  const g = await page.evaluate(() => [document.querySelector("#gas-table td.c").textContent, document.querySelector("#calc-n").textContent, document.querySelector("#calc-gp").textContent]);
  check(`home: costs priced at the live gas price (withdraw ETH ${g[0]}, 0.001 ETH covers ${g[1]} withdrawals at ${g[2]})`, true);
  await page.fill("#calc-eth", "0.002");
  const n2 = await page.textContent("#calc-n");
  check(`home: calculator follows the input (0.002 ETH -> ${n2})`, Number(n2.replace(/,/g, "")) >= 2 * Number(g[1].replace(/,/g, "")) - 1);
  await until(page, () => document.querySelector("#r-live").textContent !== "-", null, { timeout: 20000 });
  check(`home: reserve read from the API (${await page.textContent("#r-bal")}, buy and burn ${await page.textContent("#r-live")})`, true);
  await until(page, () => !!document.querySelector("#stage.live canvas"), null, { timeout: 30000 });
  check("home: hero three.js chip attached after load and rendering (desktop)", true);
  await page.evaluate(() => scrollTo(0, innerHeight * 2.3 * 0.8));
  await until(page, () => [...document.querySelectorAll("#beats li")].findIndex((l) => l.classList.contains("on")) === 2, null, { timeout: 10000 });
  check("home: scrolling the pinned hero steps the spend story to beat 3 (next key frozen in)", true);
  const beatTxt = await page.textContent("#beats li:nth-child(3)");
  check("home: beat 3 shows the real fork-run key hashes", /0x[0-9a-f]{6,}\.\.\.[0-9a-f]{4,}.*0x[0-9a-f]{6,}\.\.\.[0-9a-f]{4,}/i.test(beatTxt), beatTxt.trim().slice(0, 90));
  await page.$eval("#demo", (s) => s.scrollIntoView());
  const t0 = Date.now();
  await until(page, () => /^(accepted|rejected|skipped)/.test(document.querySelector("#sg-fork").textContent) && !document.querySelector("#sg-run").disabled, null, { timeout: 60000 });
  const local = await page.textContent("#sg-local"), fork = await page.textContent("#sg-fork"), steps = await page.textContent("#sg-count");
  check(`home sign demo: signs by itself when it comes into view, ${steps} hash steps, verifier says valid`, /^valid/.test(local) && steps === "1,005", local);
  check("home sign demo: the vault contract on the fork accepts it (eth_call)", /^accepted/.test(fork), fork + ` (${Date.now() - t0} ms)`);
  const pk1 = await page.textContent("#sg-pk");
  await page.click("#sg-run");
  await until(page, () => /^(accepted|rejected)/.test(document.querySelector("#sg-fork").textContent) && !document.querySelector("#sg-run").disabled && document.querySelector("#sg-pk").textContent !== "-", null, { timeout: 60000 });
  check("home sign demo: Replay signs again with a fresh key, accepted again", /^accepted/.test(await page.textContent("#sg-fork")) && (await page.textContent("#sg-pk")) !== pk1);
  await page.click("#sg-flip");
  await until(page, () => /^rejected/.test(document.querySelector("#sg-fork").textContent), null, { timeout: 60000 });
  check("home sign demo: one flipped byte is rejected by the verifier and by the contract (BadSignature)", /^rejected/.test(await page.textContent("#sg-local")) && /BadSignature/.test(await page.textContent("#sg-fork")));
  check(`home sign demo: shows the last real withdraw on the fork (${await page.textContent("#sg-gas")})`, /gas, block|none since/.test(await page.textContent("#sg-gas")));
  const sent = requests.filter((r) => /eth_sendRawTransaction|eth_sendTransaction/.test(r.body)).length;
  check("home sign demo: no transaction sent (read-only eth_call)", sent === 0);
  check("home: 0 console errors", errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}

// ------------------------------------------------------------------ vault flow helper
async function vaultFlow(label, { useWallet }) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  watch(page, errors);
  let account = null;
  if (useWallet) {
    account = privateKeyToAccount(generatePrivateKey());
    await fetch(BASE + "/api/v1/fork/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: account.address }) });
    // fake EIP-1193 wallet: signs locally with a throwaway fork key and sends a raw transaction to /rpc
    await page.exposeFunction("__fakeWallet", async (json) => {
      const { method, params = [] } = JSON.parse(json);
      if (method === "eth_requestAccounts" || method === "eth_accounts") return JSON.stringify([account.address]);
      if (method === "eth_chainId") return JSON.stringify("0x1237");
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return JSON.stringify(null);
      if (method === "eth_sendTransaction") {
        const tx = params[0];
        const nonce = Number(await rpc("eth_getTransactionCount", [account.address, "pending"]));
        const gas = BigInt(await rpc("eth_estimateGas", [{ from: account.address, to: tx.to, data: tx.data, value: tx.value }])) * 12n / 10n;
        const gasPrice = BigInt(await rpc("eth_gasPrice")) * 2n;
        const raw = await account.signTransaction({ chainId: 4663, to: tx.to, data: tx.data, value: BigInt(tx.value || "0x0"), nonce, gas, gasPrice, type: "legacy" });
        return JSON.stringify(await rpc("eth_sendRawTransaction", [raw]));
      }
      return JSON.stringify(await rpc(method, params));
    });
    await page.addInitScript(() => {
      window.ethereum = { isFake: true, request: async (a) => JSON.parse(await window.__fakeWallet(JSON.stringify(a))), on() {} };
    });
  }
  await page.goto(BASE + "/vault", { waitUntil: "load" });
  if (useWallet) {
    await page.click("#g-wallet");
    await until(page, () => document.querySelector("#g-wallet").getAttribute("aria-pressed") === "true");
  }
  await page.click("#b-new");
  await page.waitForSelector("#words li");
  const words = await page.$$eval("#words li", (ls) => ls.map((l) => l.textContent.trim()));
  check(`${label}: 24 words shown once`, words.length === 24);
  for (const input of await page.$$("#w-check input")) {
    const i = Number(await input.getAttribute("data-i"));
    await input.fill(words[i]);
  }
  await page.click("#b-confirm");
  await page.waitForSelector("#c-vault:not([hidden])");
  check(`${label}: words cleared from the page after the check`, (await page.$$("#words li")).length === 0);
  const vault = (await page.textContent("#v-addr")).trim();
  await page.click("#b-create");
  await until(page, () => document.querySelector("#v-state").textContent === "created", null, { timeout: 60000 });
  check(`${label}: vault created at the CREATE2 address`, /^0x[0-9a-fA-F]{40}$/.test(vault));
  if (useWallet) {
    await page.fill("#i-dep", "0.05");
    await page.click("#b-deposit");
  } else {
    await page.click("#b-faucet");
  }
  await until(page, () => /0\.(05|2)/.test(document.querySelector("#v-bal").textContent), null, { timeout: 60000 });
  check(`${label}: deposit landed in the vault`, true);
  const to = "0x000000000000000000000000000000000000bEEF";
  const before = BigInt(await rpc("eth_getBalance", [to, "latest"]));
  await page.fill("#i-amt", "0.01");
  await page.fill("#i-to", to);
  await page.click("#b-withdraw");
  await until(page, () => /withdrawn: tx/.test(document.querySelector("#s-status").textContent), null, { timeout: 90000 });
  const after = BigInt(await rpc("eth_getBalance", [to, "latest"]));
  check(`${label}: withdraw signed in the page, recipient got 0.01 ETH minus 20 bps`, after - before === 9_980_000_000_000_000n, `delta ${after - before}`);
  await until(page, () => document.querySelector("#v-nonce").textContent === "1", null, { timeout: 30000 });
  await page.click("#b-rotate");
  await until(page, () => /rotated: tx/.test(document.querySelector("#s-status").textContent), null, { timeout: 90000 });
  await until(page, () => document.querySelector("#v-nonce").textContent === "2", null, { timeout: 30000 });
  check(`${label}: rotate burned key 1, nonce 2, same address`, (await page.textContent("#v-addr")).trim() === vault);
  const storage = await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => k !== "pf-ld").length + (sessionStorage.getItem("pf-ld") === "1" || sessionStorage.getItem("pf-ld") === null ? 0 : 1)); // only the loader flag pf-ld (value 1) may exist
  check(`${label}: no seed in storage (only the loader flag pf-ld allowed)`, storage === 0);
  check(`${label}: 0 console errors`, errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
  return words;
}

// a home page stays open while the vault flows run: the withdraw events (SSE) refresh its reserve line with the new fees
const homeCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const homePage = await homeCtx.newPage();
await homePage.goto(BASE + "/", { waitUntil: "load" });
await until(homePage, () => document.querySelector("#r-bal").textContent !== "-", null, { timeout: 20000 });
const resBefore = await homePage.textContent("#r-bal");
const w1 = await vaultFlow("relay", { useWallet: false });
const w2 = await vaultFlow("wallet", { useWallet: true });
for (let i = 0; i < 40 && (await homePage.textContent("#r-bal")) === resBefore; i++) await homePage.waitForTimeout(250);
const resAfter = await homePage.textContent("#r-bal");
check(`home: reserve line updated from live fork events while the vault flows ran (${resBefore} -> ${resAfter})`, resAfter !== resBefore);
await homeCtx.close();

// ------------------------------------------------------------------ 4. network log
const leaks = [];
for (const words of [w1, w2]) {
  const seedHex = toHex(wordsToSeed(words)).slice(2);
  const needles = [seedHex, words.join(" "), words.join("%20"), words.join("+")];
  for (let i = 0; i + 3 <= words.length; i++) needles.push(words.slice(i, i + 3).join(" "));
  for (const r of requests) {
    const hay = (r.url + " " + r.body).toLowerCase();
    for (const n of needles) if (hay.includes(n.toLowerCase())) leaks.push(`${r.url} contains "${n.slice(0, 20)}..."`);
  }
}
check(`network log: ${requests.length} requests, none carries the seed or any 3 consecutive seed words`, leaks.length === 0, leaks.slice(0, 3).join(" | "));
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\noutsider: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
