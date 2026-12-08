// Home "Sign one in your browser": a REAL WOTS+ signature made in this page with the SDK, one hash step at a time.
// 1. A throwaway seed (crypto.getRandomValues, memory only, never sent) gives one-time key 0 and the hash of key 1.
// 2. The chosen request (withdraw 1 USDG / rotate / custom USDG amount) becomes the same digest a real vault signs,
//    bound to a real vault on the local fork. Signing walks chain i from step 0 to digit d[i].
// 3. Checked twice: the SDK verifier walks each chain on to step 15 and hashes the ends (sign + verify = 67 x 15
//    steps); then eth_call runs the deployed vault code on the fork with its key slots (pkHash slot 1, pubSeed slot 2,
//    nonce slot 3) set to the throwaway key for that one call. Read only: no transaction, nothing is stored.
// "Flip one byte" changes one byte of chain 0 and runs both checks again: both must reject.
import { encodeFunctionData, encodeAbiParameters, keccak256, pad, toHex as vToHex, toFunctionSelector, parseUnits } from "viem";
import { $, $$, api, num, short } from "./lib/site.js";
import { abis } from "./lib/chain.js";
import { newSeed, deriveKey, keyInfo, digits, chain, pkHashOf, toHex, fromHex, withdrawDigest, rotateDigest, CHAIN_ID } from "../../sdk/src/index.ts";

const DEMO_TO = "0x000000000000000000000000000000000000bEEF";
const USDG_BALANCE_SLOT = 1n; // found by scripts/probe-usdg-slot.mjs (balanceOf mapping at slot 1)
const BAD_SIG = toFunctionSelector("BadSignature()");
const TOTAL = 67 * 15;
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
const slot = (n) => pad(vToHex(n), { size: 32 });

export function startSignDemo(root, { auto = false } = {}) {
  const chainsEl = $("#sg-chains", root);
  chainsEl.innerHTML = Array.from({ length: 67 }, (_, i) => `<i class="${i >= 64 ? "ck" : ""}"><b></b><u></u></i>`).join("");
  const fills = $$("#sg-chains b", root), tops = $$("#sg-chains u", root);
  const count = $("#sg-count", root), phase = $("#sg-phase", root);
  const runBtn = $("#sg-run", root), flipBtn = $("#sg-flip", root);
  const out = (id, text, cls = "") => { const d = $("#" + id, root); if (!d) return; d.textContent = text; d.className = cls; };
  let msg = "usdg", busy = false, last = null, ctx = null;

  // chips
  $$(".chip", root).forEach((c) => c.addEventListener("click", () => {
    if (busy) return;
    msg = c.dataset.msg;
    $$(".chip", root).forEach((o) => o.setAttribute("aria-checked", String(o === c)));
    const cw = $("#custom-wrap", root);
    if (cw) cw.hidden = msg !== "custom";
    out("sg-req", describe());
  }));
  $("#custom-amt", root)?.addEventListener("input", () => out("sg-req", describe()));
  function amount() {
    const v = $("#custom-amt", root).value.trim();
    if (!/^\d{1,6}(\.\d{1,6})?$/.test(v) || Number(v) <= 0) throw new Error("Enter a USDG amount between 0.000001 and 999999");
    return parseUnits(v, 6);
  }
  function describe() {
    if (msg === "rotate") return "rotate to the next key, no transfer";
    if (msg === "custom") { const v = $("#custom-amt", root).value.trim(); return `withdraw ${v || "?"} USDG from a fork vault`; }
    return "withdraw 1 USDG from a fork vault";
  }

  // fork context: a real vault on the fork, the USDG address and the vault ABI
  async function context() {
    if (ctx) return ctx;
    const [s, tokens, all] = await Promise.all([api("/status"), api("/tokens"), abis()]);
    const vault = s.events?.last?.[0]?.vault || (await api("/fork-run").catch(() => null))?.vault || null;
    ctx = { vault, usdg: tokens.tokens.find((t) => t.symbol === "USDG").address, abi: all.PermafrostVault };
    $("#sg-vault", root).textContent = vault ? short(vault) : "none on the fork yet";
    const lw = s.events?.lastWithdraw, g = $("#sg-gas", root);
    if (g) g.textContent = lw?.gasUsed ? `${num(lw.gasUsed)} gas, block ${num(lw.block)}` : "none since the last re-fork";
    return ctx;
  }

  function reset() {
    fills.forEach((f) => (f.style.height = "0"));
    tops.forEach((t) => (t.style.height = "0"));
    count.textContent = "0";
  }

  async function run() {
    if (busy) return;
    busy = true;
    runBtn.disabled = flipBtn.disabled = true;
    try {
      const c = await context();
      const amt = msg === "custom" ? amount() : 1_000_000n;
      reset();
      phase.textContent = "making a throwaway key";
      await frame();
      const seed = newSeed();
      const key = deriveKey(seed, 0, 0);
      const k0 = keyInfo(seed, 0, 0), next = keyInfo(seed, 0, 1).pkHash;
      seed.fill(0);
      const vault = c.vault || "0x0000000000000000000000000000000000000001";
      const digest = msg === "rotate" ? rotateDigest(CHAIN_ID, vault, 0n, next) : withdrawDigest(CHAIN_ID, vault, { asset: c.usdg, to: DEMO_TO, amount: amt, nonce: 0n, nextPkHash: next });
      const d = digits(digest);
      out("sg-pk", k0.pkHash);
      out("sg-digest", toHex(digest));
      out("sg-ck", d.slice(64).map((x) => x.toString(16)).join(" ") + "  (sum of 15 - digit over the 64 message digits)");
      out("sg-local", "-");
      out("sg-fork", "-");

      // sign: walk every chain from step 0 to its digit, a few steps per frame so the climb is visible
      const signSteps = d.reduce((a, b) => a + b, 0);
      const per = Math.max(2, Math.ceil(signSteps / 80));
      let done = 0, budget = per;
      const sig = [];
      phase.textContent = "signing";
      for (let i = 0; i < 67; i++) {
        let x = key.sk[i].slice(); // copy: a digit-0 chain would otherwise share the buffer wiped below
        for (let j = 0; j < d[i]; j++) {
          x = chain(x, i, j, j + 1, key.pubSeed);
          done++;
          fills[i].style.height = ((j + 1) / 15) * 100 + "%";
          if (--budget === 0) { budget = per; count.textContent = num(done); await frame(); }
        }
        sig.push(x);
      }
      key.sk.forEach((s) => s.fill(0));
      count.textContent = num(done);
      last = { sig, digest, d, pubSeed: key.pubSeed, pkHash: k0.pkHash, next, amt, kind: msg };
      await verifyBoth(last, done);
      flipBtn.disabled = false;
    } catch (e) {
      phase.textContent = e.message;
    } finally {
      busy = false;
      runBtn.disabled = false;
    }
  }

  async function verifyBoth(s, startCount) {
    // in page: the verifier walks each chain on from its digit to step 15, then hashes the 67 ends
    phase.textContent = "verifying";
    const per = Math.max(2, Math.ceil((TOTAL - startCount) / 60));
    let done = startCount, budget = per;
    const ends = [];
    for (let i = 0; i < 67; i++) {
      let x = s.sig[i];
      for (let j = s.d[i]; j < 15; j++) {
        x = chain(x, i, j, j + 1, s.pubSeed);
        done++;
        tops[i].style.height = ((j + 1 - s.d[i]) / 15) * 100 + "%";
        if (--budget === 0) { budget = per; count.textContent = num(done); await frame(); }
      }
      ends.push(x);
    }
    count.textContent = num(done);
    const got = pkHashOf(s.pubSeed, ends);
    const ok = got.toLowerCase() === s.pkHash.toLowerCase();
    out("sg-local", ok ? "valid: the 67 ends hash to the key hash" : `rejected: ends hash to ${short(got, 10)}`, ok ? "ok" : "bad");
    phase.textContent = "asking the fork";
    out("sg-fork", "running eth_call");
    out("sg-fork", ...(await forkCheck(s)));
    phase.textContent = `done: ${num(done)} of ${num(TOTAL)} steps`;
  }

  async function forkCheck(s) {
    const c = await context();
    if (!c.vault) return ["skipped: no vault on the fork yet", ""];
    const sigHex = s.sig.map((x) => toHex(x));
    const data = s.kind === "rotate"
      ? encodeFunctionData({ abi: c.abi, functionName: "rotate", args: [s.next, sigHex] })
      : encodeFunctionData({ abi: c.abi, functionName: "withdraw", args: [c.usdg, DEMO_TO, s.amt, s.next, sigHex] });
    const balSlot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [c.vault, USDG_BALANCE_SLOT]));
    const override = {
      [c.vault]: { stateDiff: { [slot(1n)]: s.pkHash, [slot(2n)]: toHex(s.pubSeed), [slot(3n)]: slot(0n) } },
      [c.usdg]: { stateDiff: { [balSlot]: slot(s.amt) } },
    };
    const r = await fetch("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: c.vault, data }, "latest", override] }) }).then((x) => x.json());
    if (!r.error) return ["accepted: the vault contract walked the chains and matched the key hash", "ok"];
    const reason = String(r.error.data || "").startsWith(BAD_SIG) ? "BadSignature()" : r.error.message;
    return [`rejected by the contract: ${reason}`, "bad"];
  }

  async function flip() {
    if (busy || !last) return;
    busy = true;
    runBtn.disabled = flipBtn.disabled = true;
    try {
      const sig = last.sig.slice();
      const b = fromHex(toHex(sig[0]));
      b[31] ^= 0x01;
      sig[0] = b;
      tops.forEach((t) => (t.style.height = "0"));
      await verifyBoth({ ...last, sig }, last.d.reduce((a, x) => a + x, 0));
    } catch (e) {
      phase.textContent = e.message;
    } finally {
      busy = false;
      runBtn.disabled = flipBtn.disabled = false;
    }
  }

  runBtn.addEventListener("click", run);
  flipBtn.addEventListener("click", flip);
  context().then(() => auto && run()).catch((e) => (phase.textContent = "fork not reachable: " + e.message));
}
