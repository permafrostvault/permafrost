// ABIs and bytecode from the Foundry build (contracts/out). Also written to web/abi.json for the browser, /build and /docs.
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const art = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8"));
const factory = art("PermafrostFactory");
const vault = art("PermafrostVault");
const reserve = art("PermafrostReserve");

export const ABI = { factory: factory.abi, vault: vault.abi, reserve: reserve.abi };
export const BYTECODE = { factory: factory.bytecode.object, reserve: reserve.bytecode.object };
export const ERC20_ABI = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] },
];
export const FEED_ABI = [
  { type: "function", name: "latestRoundData", stateMutability: "view", inputs: [], outputs: [{ type: "uint80", name: "roundId" }, { type: "int256", name: "answer" }, { type: "uint256", name: "startedAt" }, { type: "uint256", name: "updatedAt" }, { type: "uint80", name: "answeredInRound" }] },
];

export function writeBrowserAbi() {
  fs.writeFileSync(path.join(ROOT, "web", "abi.json"), JSON.stringify({ PermafrostFactory: ABI.factory, PermafrostVault: ABI.vault, PermafrostReserve: ABI.reserve, erc20: ERC20_ABI }));
}
