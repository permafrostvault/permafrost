// Wallet: EIP-6963 discovery (first announced wallet wins), window.ethereum fallback, chain 4663 switch/add pointing
// at the same-origin /rpc (the local fork), send + wait for receipt. The wallet only pays gas: it never sees the seed.
import { toast } from "./site.js";
import { receipt } from "./chain.js";

export const CHAIN_ID = 4663;
export const wallet = { provider: null, account: null, chainId: null, name: "" };
const found = [];
window.addEventListener("eip6963:announceProvider", (e) => found.push(e.detail));
window.dispatchEvent(new Event("eip6963:requestProvider"));

const pick = () => found[0] || (window.ethereum ? { provider: window.ethereum, info: { name: "Browser wallet" } } : null);
export const hasWallet = () => !!pick();

const emit = () => window.dispatchEvent(new CustomEvent("wallet", { detail: { ...wallet } }));

export async function connect() {
  const p = pick();
  if (!p) throw new Error('No browser wallet found. Use "Relay via server" instead.');
  const [a] = await p.provider.request({ method: "eth_requestAccounts" });
  Object.assign(wallet, { provider: p.provider, account: a, name: p.info?.name || "wallet", chainId: parseInt(await p.provider.request({ method: "eth_chainId" }), 16) });
  p.provider.on?.("accountsChanged", (x) => { wallet.account = x[0] || null; emit(); });
  p.provider.on?.("chainChanged", (c) => { wallet.chainId = parseInt(c, 16); emit(); });
  emit();
  return a;
}

export async function ensureChain() {
  if (wallet.chainId === CHAIN_ID) return;
  const hex = "0x" + CHAIN_ID.toString(16);
  try {
    await wallet.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (e) {
    if (e.code !== 4902 && !/Unrecognized|not added/i.test(e.message)) throw e;
    await wallet.provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: "Robinhood Chain (Permafrost local fork)", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: [location.origin + "/rpc"] }] });
  }
  wallet.chainId = CHAIN_ID;
}

/** Send a transaction from the connected wallet; resolves with the receipt, throws if it reverted. */
export async function sendTx({ to, data = "0x", value = 0n }, label) {
  if (!wallet.account) await connect();
  await ensureChain();
  toast(`${label}: confirm in ${wallet.name}`);
  const hash = await wallet.provider.request({ method: "eth_sendTransaction", params: [{ from: wallet.account, to, data, value: "0x" + value.toString(16) }] });
  toast(`${label}: sent, waiting for the block`);
  const r = await receipt(hash);
  if (r.status !== "0x1") throw new Error(`${label} reverted on chain`);
  return r;
}
