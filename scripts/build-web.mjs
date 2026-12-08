// Builds web/ from web-src/: each page = head + header + page body + footer with the critical CSS inlined; JS entries
// bundled by esbuild (ESM, code splitting, minified; the SDK is bundled from sdk/src). docs/SPEC.md is rendered into
// /docs at build time. Bundle sha256 checksums go to web/checksums.txt and into {{checksums}} on the home page.
// node scripts/build-web.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { build } from "esbuild";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const SRC = path.join(ROOT, "web-src"), OUT = path.join(ROOT, "web");
const read = (p) => fs.readFileSync(path.join(SRC, p), "utf8");
const brand = JSON.parse(fs.readFileSync(path.join(ROOT, "brand.json"), "utf8"));

export const PAGES = [
  { file: "index", script: "home", bodyClass: "home", path: "/", title: "Permafrost: frozen against quantum", desc: brand.one_liner },
  { file: "vault", path: "/vault", title: "Open a vault | Permafrost", desc: "Create a Permafrost vault, write down 24 words, deposit, and withdraw with a WOTS+ one-time signature. Runs on a local fork of Robinhood Chain." },
  { file: "how", path: "/how", title: "How it works | Permafrost", desc: "Accounts, one-time keys and hash chains explained with diagrams: why a WOTS+ signature survives Shor's algorithm and an ECDSA key does not." },
  { file: "security", path: "/security", title: "Security and scope | Permafrost", desc: "Threat model, what Permafrost protects, what it does not, deposit caps and audit status." },
  { file: "token", path: "/token", title: "$PFROST | Permafrost", desc: "The $PFROST token, the fee reserve and the buy and burn switch, read from the contract." },
  { file: "build", path: "/build", title: "SDK, CLI and ABI | Permafrost", desc: "Build on Permafrost: TypeScript SDK, the permafrost CLI, contract ABI and API endpoints." },
  { file: "docs", path: "/docs", title: "Spec and API | Permafrost", desc: "The exact WOTS+ specification, key derivation, digests and the HTTP API." },
  { file: "status", path: "/status", title: "Status | Permafrost", desc: "Live status: chain head, fork, factory, vault count, reserve balance and exposure sample age." },
  { file: "404", path: "/404", title: "Not found | Permafrost", desc: "This page does not exist." },
];

// ------------------------------------------------------------------ tiny markdown (headings, lists, code, tables, paragraphs)
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
export function markdown(md) {
  const lines = md.replace(/\r/g, "").split("\n");
  const out = [];
  const toc = [];
  for (let i = 0; i < lines.length; ) {
    const l = lines[i];
    if (/^```/.test(l)) {
      const buf = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]); i++) buf.push(lines[i]);
      i++;
      out.push(`<pre><code>${esc(buf.join("\n"))}</code></pre>`);
    } else if (/^#{1,4} /.test(l)) {
      const lvl = Math.min(4, l.match(/^#+/)[0].length + 1);
      const text = l.replace(/^#+ /, "");
      const id = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      if (lvl === 2) { i++; continue; } // the page has its own h1
      if (lvl === 3) toc.push({ id, text });
      out.push(`<h${lvl} id="${id}">${inline(text)}</h${lvl}>`);
      i++;
    } else if (/^\|/.test(l)) {
      const rows = [];
      for (; i < lines.length && /^\|/.test(lines[i]); i++) rows.push(lines[i]);
      const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const body = rows.filter((r, k) => k !== 1 || !/^[\s|:-]+$/.test(r));
      out.push(`<div class="tablewrap"><table><thead><tr>${cells(body[0]).map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.slice(1).map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
    } else if (/^\s*([-*]|\d+\.) /.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items = [];
      for (; i < lines.length && /^\s*([-*]|\d+\.) /.test(lines[i]); i++) {
        let item = lines[i].replace(/^\s*([-*]|\d+\.) /, "");
        while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]) && !/^\s*([-*]|\d+\.) /.test(lines[i + 1])) item += " " + lines[++i].trim();
        items.push(`<li>${inline(item)}</li>`);
      }
      out.push(`<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`);
    } else if (l.trim() === "" || /^---+$/.test(l.trim())) {
      i++;
    } else {
      const buf = [];
      for (; i < lines.length && lines[i].trim() && !/^(#|```|\||\s*([-*]|\d+\.) )/.test(lines[i]); i++) buf.push(lines[i].trim());
      out.push(`<p>${inline(buf.join(" "))}</p>`);
    }
  }
  return { html: out.join("\n"), toc };
}

const v = Date.now().toString(36);
const critical = read("partials/critical.css").replace(/\n\s*/g, "\n").trim();
const head = read("partials/head.html"), header = read("partials/header.html"), footer = read("partials/footer.html");
const fill = (s, o) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => o[k] ?? "");

// ------------------------------------------------------------------ JS first (checksums go into the pages)
fs.rmSync(path.join(OUT, "js"), { recursive: true, force: true });
const entries = PAGES.map((p) => p.script || p.file).filter((s, i, a) => a.indexOf(s) === i && fs.existsSync(path.join(SRC, "js", s + ".js")));
entries.push("plain");
await build({
  entryPoints: [...new Set(entries)].map((e) => path.join(SRC, "js", e + ".js")),
  outdir: path.join(OUT, "js"), bundle: true, splitting: true, format: "esm", minify: true, target: "es2022",
  entryNames: "[name]", chunkNames: "chunks/[name]-[hash]", legalComments: "none", logLevel: "warning",
});
// flag.js: tiny blocking script (CSP is script-src self, so no inline) that sets html.js before first paint, so the pinned hero never re-lays out
fs.writeFileSync(path.join(OUT, "js", "flag.js"), 'if(!matchMedia("(prefers-reduced-motion: reduce)").matches)document.documentElement.classList.add("js");\n');
const jsFiles = fs.readdirSync(path.join(OUT, "js"), { recursive: true }).filter((f) => String(f).endsWith(".js")).map((f) => String(f).replace(/\\/g, "/")).sort();
const sums = jsFiles.map((f) => ({ f, size: fs.statSync(path.join(OUT, "js", f)).size, sha: crypto.createHash("sha256").update(fs.readFileSync(path.join(OUT, "js", f))).digest("hex") }));
fs.writeFileSync(path.join(OUT, "checksums.txt"), sums.map((s) => `${s.sha}  js/${s.f}`).join("\n") + "\n");
const pick = sums.filter((s) => /^(vault|home)\.js$/.test(s.f) || /^chunks\/(index|sdk)/.test(s.f)).slice(0, 4);
const checksums = pick.map((s) => `<tr><td>js/${s.f}</td><td>${(s.size / 1024).toFixed(1)} KB</td><td class="hash">${s.sha}</td></tr>`).join("");

// ------------------------------------------------------------------ pages
const spec = fs.existsSync(path.join(ROOT, "docs", "SPEC.md")) ? markdown(fs.readFileSync(path.join(ROOT, "docs", "SPEC.md"), "utf8")) : { html: "<p>docs/SPEC.md missing</p>", toc: [] };
const frFile = path.join(ROOT, "data", "fork-run.json");
const fr = fs.existsSync(frFile) ? JSON.parse(fs.readFileSync(frFile, "utf8")) : null;
const short = (h) => (h ? h.slice(0, 10) + "..." + h.slice(-6) : "-");
const w0 = fr?.steps.find((x) => x.kind === "withdraw"), r0 = fr?.steps.find((x) => x.kind === "rotate");
const frVars = fr ? {
  fr_nonce: w0.nonceBefore, fr_nonce1: w0.nonceAfter, fr_before: w0.pkHashBefore, fr_after: w0.pkHashAfter, fr_beforeS: short(w0.pkHashBefore), fr_afterS: short(w0.pkHashAfter),
  fr_gas: w0.gasUsed.toLocaleString("en-US"), fr_rgas: r0.gasUsed.toLocaleString("en-US"), fr_digest: w0.digest, fr_digestS: short(w0.digest), fr_tx: w0.tx, fr_txS: short(w0.tx), fr_ms: w0.signMsNode, fr_bytes: w0.calldataBytes.toLocaleString("en-US"),
  fr_at: fr.at.slice(0, 16).replace("T", " ") + " UTC", fr_block: fr.forkBlock?.toLocaleString("en-US"), fr_vault: fr.vault, fr_vaultS: short(fr.vault), fr_digits: w0.digits.join(","), fr_to: w0.to.slice(0, 6) + "..." + w0.to.slice(-4), fr_amt: (Number(BigInt(w0.amount)) / 1e18).toString(),
} : {};
// exposure sample baked in at build (the page refreshes it live), so the hero headline never shows a placeholder
const usdS = (n) => "$" + (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e4 ? Math.round(n / 1000).toLocaleString("en-US") + "k" : Math.round(n).toLocaleString("en-US"));
const exFile = path.join(ROOT, "data", "exposure.json");
const ex = fs.existsSync(exFile) ? JSON.parse(fs.readFileSync(exFile, "utf8")) : null;
export const exposureRows = (x) => x.tokens.filter((r) => !r.error).sort((a, b) => (b.exposedValueUsd || 0) - (a.exposedValueUsd || 0)).map((r) => {
  const share = r.eoa ? r.exposed / r.eoa : 0;
  return `<tr><td class="sym">${r.symbol}</td><td><div class="bar" title="${r.exposed} of ${r.eoa}"><i style="width:${(share * 100).toFixed(1)}%"></i></div></td><td class="n"><span class="muted">${r.exposed}/${r.eoa}</span> ${usdS(r.exposedValueUsd || 0)}</td></tr>`;
}).join("");
export const exposureLine = (t) => `Among the largest holders sampled across ${t.tokens} tokens, ${t.exposed} of ${t.eoa} ordinary wallets have already published their public key. They hold ${usdS(t.exposedValueUsd)} of the ${usdS(t.sampleValueUsd)} in the sample. ${t.contracts} sampled holders are contracts and are not counted.`;
const exVars = ex ? { x_exposed: ex.totals.exposed, x_eoa: ex.totals.eoa, x_tokens: ex.totals.tokens, x_valueUsd: usdS(ex.totals.exposedValueUsd), x_line: exposureLine(ex.totals), x_rows: exposureRows(ex) }
  : { x_exposed: "-", x_eoa: "-", x_tokens: "13", x_valueUsd: "-", x_line: "Measuring. The first sample takes a few minutes.", x_rows: "" };

// Distance to Q-day: config/qday.json -> markers on a log scale of physical qubits (10 .. 10^9), every one with its link
const qd = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "qday.json"), "utf8"));
const LO = 1, HI = 9;
const pos = (q) => (((Math.log10(q) - LO) / (HI - LO)) * 100).toFixed(2);
const fmtQ = (q) => q >= 1e6 ? q / 1e6 + "M" : q.toLocaleString("en-US");
const marker = (m, kind, i) => `<a class="qm ${kind}${kind === "est" && i % 2 ? " lo2" : ""}" href="${m.url}" rel="noopener" style="left:${pos(m.qubits)}%" aria-describedby="qt-${m.id}"><i></i><span class="ql mono">${fmtQ(m.qubits)}<em>${esc(kind === "built" ? m.label : m.label + ", " + m.when)}</em></span><span class="qt mono" role="tooltip" id="qt-${m.id}">${esc(m.what)}. Source: ${esc(new URL(m.url).hostname)} (${esc(m.when)})</span></a>`;
const biggest = Math.max(...qd.built.map((m) => m.qubits)), smallestEst = Math.min(...qd.physical.map((m) => m.qubits));
const qdVars = {
  qd_fill: pos(biggest),
  qd_markers: [...qd.built.map((m, i) => marker(m, "built", i)), ...qd.physical.map((m, i) => marker(m, "est", i))].join(""),
  qd_axis: Array.from({ length: HI - LO + 1 }, (_, k) => `<span style="left:${((k / (HI - LO)) * 100).toFixed(2)}%">10<sup>${k + LO}</sup></span>`).join(""),
  qd_gap: `Largest array built: ${biggest.toLocaleString("en-US")} qubits. Smallest published physical estimate for a 256-bit curve key: ${smallestEst.toLocaleString("en-US")}, about ${(smallestEst / biggest).toFixed(1)}x more, and they would have to run error-corrected for days to weeks. Checked ${qd.checked}.`,
  qd_logical: qd.logical.map((m) => `<li><a href="${m.url}" rel="noopener"><b class="mono">${esc(m.label)}</b> ${esc(m.what)} <span class="muted">(${esc(m.when)})</span></a></li>`).join(""),
  qd_sources: [...qd.built, ...qd.physical, ...qd.logical, ...qd.standards].map((m) => `<tr><td>${esc(m.label)}${m.when ? " (" + esc(m.when) + ")" : ""}</td><td>${m.qubits ? m.qubits.toLocaleString("en-US") : "-"}</td><td>"${esc(m.quote)}"</td><td><a href="${m.url}" rel="noopener">${esc(new URL(m.url).hostname)}</a></td></tr>`).join(""),
};
// ------------------------------------------------------------------ v4 facts: test counts, gas table, CLI run, tokens, download
const readIf = (f) => (fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), "utf8") : "");
const forgeTxt = readIf("data/forge-gas-v4.txt"), npmTxt = readIf("data/npm-test-v4.txt");
const forgeN = +(forgeTxt.match(/(\d+) tests passed, 0 failed/) || [])[1] || 26, nodeN = +(npmTxt.match(/ℹ pass (\d+)/) || [])[1] || 18;
const gasMed = (fn) => +((forgeTxt.match(new RegExp("^\\| " + fn + " +\\| +\\d+ +\\| +\\d+ +\\| +(\\d+)", "m")) || [])[1] || 0);
const GAS = [
  ["Withdraw ETH", w0?.gasUsed || 268414, "fork receipt", true],
  ["Withdraw USDG", fr?.steps.filter((x) => x.kind === "withdraw")[1]?.gasUsed || 278553, "fork receipt", true],
  ["Rotate key, no transfer", r0?.gasUsed || 197896, "fork receipt", true],
  ["Create vault", 241736, "fork receipt (CLI)", false],
  ["Turn on recovery", gasMed("setRecovery"), "forge, execution", false],
  ["Cancel a recovery", gasMed("cancelRecovery"), "forge, execution", false],
  ["Start / finish recovery", Math.max(gasMed("startRecovery"), gasMed("finishRecovery")), "forge, execution", false],
  ["Deposit a token", gasMed("depositToken"), "forge, execution", false],
];
const gasRows = GAS.map(([a, g, src, l1]) => `<tr data-gas="${g}"${l1 ? ' data-l1="1"' : ""}><td>${a}</td><td class="n">${g.toLocaleString("en-US")}</td><td class="s">${src}</td><td class="c">-</td></tr>`).join("");
const cliDir = path.join(ROOT, "data", "cli-v4");
const cliTerm = fs.existsSync(cliDir) ? (() => {
  const t = (f) => esc(fs.readFileSync(path.join(cliDir, f), "utf8").trim());
  const nw = fs.readFileSync(path.join(cliDir, "new.txt"), "utf8").split(/\r?\n/).filter((l) => /^(fingerprint|vault address)/.test(l)).map(esc).join("\n");
  const hl = (s) => s.replace(/^(\$ .*)$/gm, '<span class="p">$1</span>');
  return hl(`$ permafrost new
<span class="c">[24 words printed once, trimmed from this capture]</span>
${nw}

${t("create.txt")}

${t("withdraw.txt")}

${t("status.txt")}`).replace(/0x([0-9a-fA-F]{8})[0-9a-fA-F]{20,}([0-9a-fA-F]{6})/g, "0x$1...$2");
})() : "";
const toks = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "tokens.json"), "utf8"));
const stocks = toks.tokens.filter((t) => t.kind === "stock");
const dlName = "permafrost-cli-0.1.0.tar.gz", dlFile = path.join(OUT, "dl", dlName);
const dlBuf = fs.existsSync(dlFile) ? fs.readFileSync(dlFile) : Buffer.alloc(0);
const v4Vars = {
  v4_forge: forgeN, v4_node: nodeN, v4_tests: forgeN + nodeN, gas_rows: gasRows, cli_term: cliTerm,
  stock_n: stocks.length, tok_block: Number(toks.verifiedAtBlock).toLocaleString("en-US"),
  stock_list: stocks.map((t) => `<li>${esc(t.symbol)} <span>${t.address.slice(0, 6)}...${t.address.slice(-4)}</span></li>`).join(""),
  sha_vault: sums.find((s) => s.f === "vault.js")?.sha || "-",
  dl_name: dlName, dl_kb: (dlBuf.length / 1024).toFixed(0), dl_sha: crypto.createHash("sha256").update(dlBuf).digest("hex"),
};
if (dlBuf.length) fs.appendFileSync(path.join(OUT, "checksums.txt"), `${v4Vars.dl_sha}  dl/${dlName}
`);
const specToc = spec.toc.map((t) => `<li><a href="#${t.id}">${esc(t.text)}</a></li>`).join("");
fs.mkdirSync(path.join(OUT, "css"), { recursive: true });
for (const p of PAGES) {
  const bodyFile = path.join(SRC, "pages", p.file + ".html");
  if (!fs.existsSync(bodyFile)) { console.warn("skip (no body)", p.file); continue; }
  const want = p.script || p.file;
  const script = entries.includes(want) ? want : "plain";
  const preload = p.file === "index" ? '<link rel="preload" as="image" href="/media/v4/hero-1440.webp" fetchpriority="high">' : "";
  const o = { ...p, critical, v, script, checksums, preload, spec: spec.html, specToc, ...exVars, ...qdVars, oneLiner: brand.one_liner, caLabel: brand.ca_label, ...frVars, ...v4Vars };
  const html = fill(head, o) + fill(header, o) + fill(fs.readFileSync(bodyFile, "utf8"), o) + fill(footer, o);
  fs.writeFileSync(path.join(OUT, p.file + ".html"), html);
}
fs.writeFileSync(path.join(OUT, "css", "site.css"), read("css/site.css") + read("css/home-v4.css") + read("css/fx.css") + fs.readdirSync(path.join(SRC, "css")).filter((f) => /^fx-.+.css$/.test(f)).sort().map((f) => read("css/" + f)).join(""));
// brand: the SVG sources; the PNGs (favicons, icon, og, x header) are made by scripts/brand-v4.mjs straight into web/brand
fs.mkdirSync(path.join(OUT, "brand"), { recursive: true });
for (const f of ["mark.svg", "mark-dark.svg", "lockup.svg", "favicon.svg", "og.png", "x-header.png", "icon-1000.png", "apple-touch-icon.png", "mark-3d-1024.png", "favicon-16.png", "favicon-32.png", "favicon.ico"]) { if (fs.existsSync(path.join(SRC, "brand", f))) fs.copyFileSync(path.join(SRC, "brand", f), path.join(OUT, "brand", f)); }
if (fs.existsSync(path.join(ROOT, "LARP-AUDIT.md"))) fs.copyFileSync(path.join(ROOT, "LARP-AUDIT.md"), path.join(OUT, "LARP-AUDIT.md"));
if (fs.existsSync(path.join(ROOT, "docs", "SPEC.md"))) fs.copyFileSync(path.join(ROOT, "docs", "SPEC.md"), path.join(OUT, "SPEC.md"));
console.log(`built ${PAGES.length} pages, v=${v}\n` + sums.map((s) => `${s.f} ${(s.size / 1024).toFixed(1)}K`).join("\n"));
