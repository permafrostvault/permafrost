// One exposure measurement (read-only mainnet), prints aggregates. node scripts/exposure-once.mjs
import fs from "node:fs";
import { initRpc, rpc } from "../server/rpc.mjs";
import { createExposure, EXPOSURE_FILE } from "../server/exposure.mjs";
import { ROOT, TOKENS } from "../server/fork.mjs";
await initRpc();
const feeds = JSON.parse(fs.readFileSync(ROOT + "/config/feeds.json", "utf8")).feeds;
const ex = createExposure({ rpc, tokens: TOKENS.tokens.filter((t) => t.kind !== "eth"), feeds, file: EXPOSURE_FILE(ROOT), log: console.log });
const s = await ex.refresh();
console.log(JSON.stringify(s.totals), s.tookMs + " ms");
for (const r of s.tokens) console.log(JSON.stringify(r));
