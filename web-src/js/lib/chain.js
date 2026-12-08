// Read/write helpers over the same-origin /rpc (the local fork).
import { encodeFunctionData, decodeFunctionResult } from "viem";

let abiCache;
export const abis = () => (abiCache ||= fetch("/abi.json").then((r) => r.json()));

let rid = 0;
export async function rpc(method, params = []) {
  const r = await fetch("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rid, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

export async function read(to, abi, functionName, args = []) {
  const data = await rpc("eth_call", [{ to, data: encodeFunctionData({ abi, functionName, args }) }, "latest"]);
  return decodeFunctionResult({ abi, functionName, data });
}

export async function receipt(hash) {
  for (let i = 0; i < 240; i++) {
    const r = await rpc("eth_getTransactionReceipt", [hash]);
    if (r) return r;
    await new Promise((t) => setTimeout(t, 500));
  }
  throw new Error("No receipt yet. Check the transaction in your wallet.");
}

export { encodeFunctionData };
