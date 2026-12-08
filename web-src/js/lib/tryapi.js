// "Try the API" box on /build and /docs: one fixed list of read-only GET endpoints, live response, timing, copy as curl.
import { $, copy } from "./site.js";

export function tryApi() {
  const root = $("#tryapi");
  if (!root) return;
  const sel = $("#try-ep", root), out = $("#try-out", root), meta = $("#try-meta", root), run = $("#try-run", root);
  const MAX_LINES = 60;
  async function go() {
    run.disabled = true;
    out.textContent = "...";
    const t0 = performance.now();
    try {
      const r = await fetch(sel.value, { headers: { accept: "application/json" } });
      const text = await r.text();
      let body = text;
      try { body = JSON.stringify(JSON.parse(text), null, 2); } catch { /* not JSON, show as is */ }
      const lines = body.split("\n");
      out.textContent = lines.slice(0, MAX_LINES).join("\n") + (lines.length > MAX_LINES ? `\n... ${lines.length - MAX_LINES} more lines` : "");
      meta.textContent = `${r.status} ${r.statusText || ""} · ${Math.round(performance.now() - t0)} ms · ${new Blob([text]).size.toLocaleString("en-US")} bytes · ${new Date().toISOString().slice(11, 19)} UTC`;
    } catch (e) {
      out.textContent = "request failed: " + e.message;
      meta.textContent = "no response";
    } finally { run.disabled = false; }
  }
  run.addEventListener("click", go);
  sel.addEventListener("change", go);
  $("#try-copy", root).addEventListener("click", () => copy(`curl -s ${location.origin}${sel.value}`, "curl command copied"));
}
