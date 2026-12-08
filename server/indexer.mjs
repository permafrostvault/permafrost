// Fork indexer: follows the PermafrostFactory and every vault it created on the local fork. Keeps the vault list, the
// event history per vault, and the value held (balances x Chainlink prices read on mainnet). Publishes each new event.
import { decodeEventLog, encodeEventTopics } from "viem";
import { ABI, ERC20_ABI } from "./abi.mjs";
import * as F from "./fork.mjs";

const VAULT_EVENTS = ["Deposited", "Withdrawn", "Rotated", "RecoverySet", "RecoveryStarted", "RecoveryCancelled", "RecoveryFinished"];
const topic = (abi, name) => encodeEventTopics({ abi, eventName: name })[0];
const T_CREATED = topic(ABI.factory, "VaultCreated");
const T_VAULT = VAULT_EVENTS.map((n) => topic(ABI.vault, n));
const ser = (o) => JSON.parse(JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));

export function createIndexer({ factory, fromBlock, price, onEvent = () => {}, log = () => {} }) {
  const vaults = new Map(); // address(lower) -> { address, pkHash, pubSeed, createdBlock, createdTx, events: [] }
  let next = fromBlock, head = 0, value = { usd: 0, byAsset: {}, at: 0 };
  const listed = F.deployment().caps;

  async function poll() {
    head = Number(await F.rpc("eth_blockNumber"));
    if (head < next) return;
    const range = { fromBlock: "0x" + next.toString(16), toBlock: "0x" + head.toString(16) };
    const created = await F.rpc("eth_getLogs", [{ ...range, address: factory, topics: [T_CREATED] }]);
    for (const l of created) {
      const e = decodeEventLog({ abi: ABI.factory, data: l.data, topics: l.topics });
      const a = e.args.vault.toLowerCase();
      if (vaults.has(a)) continue;
      const v = { address: e.args.vault, pkHash: e.args.pkHash, pubSeed: e.args.pubSeed, createdBlock: Number(BigInt(l.blockNumber)), createdTx: l.transactionHash, events: [] };
      vaults.set(a, v);
      onEvent({ type: "vault", vault: v.address, block: v.createdBlock, tx: v.createdTx });
    }
    if (vaults.size) {
      const logs = await F.rpc("eth_getLogs", [{ ...range, topics: [T_VAULT] }]);
      for (const l of logs) {
        const v = vaults.get(l.address.toLowerCase());
        if (!v) continue;
        const e = decodeEventLog({ abi: ABI.vault, data: l.data, topics: l.topics });
        const ev = ser({ type: e.eventName, vault: v.address, block: Number(BigInt(l.blockNumber)), tx: l.transactionHash, ...e.args });
        v.events.push(ev);
        onEvent(ev);
      }
    }
    next = head + 1;
  }

  async function measureValue() {
    const byAsset = {};
    let usd = 0;
    for (const c of listed) {
      if (c.symbol === "WETH") continue;
      let total = 0n;
      for (const v of vaults.values()) {
        total += c.symbol === "ETH" ? BigInt(await F.rpc("eth_getBalance", [v.address, "latest"])) : await F.call(c.address, ERC20_ABI, "balanceOf", [v.address]);
      }
      if (total === 0n) continue;
      const dec = c.symbol === "ETH" ? 18 : F.tokenBySymbol[c.symbol].decimals;
      const units = Number(total) / 10 ** dec;
      const p = await price(c.symbol).catch(() => null);
      byAsset[c.symbol] = { units, usd: p == null ? null : units * p };
      if (p != null) usd += units * p;
    }
    value = { usd: Math.round(usd * 100) / 100, byAsset, at: Math.floor(Date.now() / 1000) };
  }

  return {
    poll, measureValue,
    /** After a re-fork the history is replayed into new blocks: forget everything and scan again from `from`. */
    reset(from) { vaults.clear(); next = from; },
    head: () => head,
    list: () => [...vaults.values()],
    get: (a) => vaults.get(String(a).toLowerCase()),
    value: () => value,
    start() {
      setInterval(() => poll().catch((e) => log("indexer: " + e.message)), 2_000).unref();
      setInterval(() => measureValue().catch((e) => log("value: " + e.message)), 30_000).unref();
    },
  };
}
