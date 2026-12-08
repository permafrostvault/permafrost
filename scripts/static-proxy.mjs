// Serves a built web folder with clean URLs and proxies /api and /rpc to the live local server, for side-by-side shots of the v5-live baseline.
// node scripts/static-proxy.mjs <webDir> <port>
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const root = path.resolve(process.argv[2]), port = +process.argv[3] || 5391, T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png", ".webp": "image/webp", ".webm": "video/webm", ".mp4": "video/mp4", ".ico": "image/x-icon", ".txt": "text/plain", ".md": "text/plain" };
http.createServer((q, r) => {
  if (/^\/(api|rpc)\b/.test(q.url)) {
    const p = http.request({ host: "127.0.0.1", port: 5380, path: q.url, method: q.method, headers: q.headers }, (pr) => { r.writeHead(pr.statusCode, pr.headers); pr.pipe(r); });
    p.on("error", () => { r.writeHead(502); r.end(); }); return q.pipe(p);
  }
  let rel = decodeURIComponent(q.url.split("?")[0]); if (rel === "/") rel = "/index";
  let f = path.join(root, rel); if (!path.extname(f)) f += ".html";
  if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end("nf"); }
  r.writeHead(200, { "content-type": T[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r);
}).listen(port, "127.0.0.1");
