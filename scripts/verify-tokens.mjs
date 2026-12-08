// Reads symbol() and decimals() of every candidate asset on Robinhood Chain mainnet (read-only) and writes
// config/tokens.json with only the ones that answer as expected. node scripts/verify-tokens.mjs
import fs from "node:fs";
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { initRpc, rpc } from "../server/rpc.mjs";

const ERC = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)", "function totalSupply() view returns (uint256)"]);
// candidates: addresses seen on Blockscout / used by earlier local tools; every field below is re-read from the chain
const CANDIDATES = [
  ["WETH", "Wrapped Ether", "0x0bd7d308f8e1639fab988df18a8011f41eacad73"],
  ["USDG", "Global Dollar", "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168"],
  ["TSLA", "Tesla", "0x322F0929c4625eD5bAd873c95208D54E1c003b2d"], ["NVDA", "NVIDIA", "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC"],
  ["AAPL", "Apple", "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9"], ["GOOGL", "Alphabet", "0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3"],
  ["AMZN", "Amazon", "0x12f190a9F9d7D37a250758b26824B97CE941bF54"], ["META", "Meta", "0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35"],
  ["MSFT", "Microsoft", "0xe93237C50D904957Cf27E7B1133b510C669c2e74"], ["AMD", "AMD", "0x86923f96303D656E4aa86D9d42D1e57ad2023fdC"],
  ["COIN", "Coinbase", "0x6330D8C3178a418788dF01a47479c0ce7CCF450b"], ["MSTR", "Strategy", "0xec262a75e413fAfD0dF80480274532C79D42da09"],
  ["PLTR", "Palantir", "0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A"], ["SPY", "S&P 500 ETF", "0x117cc2133c37B721F49dE2A7a74833232B3B4C0C"],
];
await initRpc();
const call = async (to, fn) => decodeFunctionResult({ abi: ERC, functionName: fn, data: await rpc("eth_call", [{ to, data: encodeFunctionData({ abi: ERC, functionName: fn }) }, "latest"]) });
const block = Number(await rpc("eth_blockNumber"));
const out = [];
for (const [want, name, address] of CANDIDATES) {
  try {
    const [symbol, decimals] = [await call(address, "symbol"), await call(address, "decimals")];
    const ok = symbol.toUpperCase() === want;
    console.log(`${ok ? "ok  " : "SKIP"} ${want.padEnd(6)} ${address} symbol=${symbol} decimals=${decimals}`);
    if (ok) out.push({ symbol, name, address, decimals: Number(decimals), kind: want === "WETH" ? "eth" : want === "USDG" ? "stable" : "stock" });
  } catch (e) {
    console.log(`SKIP ${want} ${address} ${e.message.slice(0, 80)}`);
  }
}
fs.writeFileSync(new URL("../config/tokens.json", import.meta.url), JSON.stringify({ chainId: 4663, verifiedAtBlock: block, verifiedAt: new Date().toISOString(), tokens: out }, null, 2));
console.log(`wrote config/tokens.json: ${out.length} tokens at block ${block}`);
