// /vault: seed -> 24 words (shown once, three-word check) -> CREATE2 vault on the fork -> deposit -> withdraw / rotate
// with a WOTS+ signature made here, chain by chain. The seed lives only in this module's memory: it is never sent,
// never logged, never stored. Transactions go through the connected wallet (it only pays gas) or the fork relayer.
import { encodeFunctionData, parseUnits, isAddress } from "viem";
import { $, $$, api, post, boot, toast, esc, short, units, utc, num } from "./lib/site.js";
import { vstate, chainsVerified } from "./lib/vstate.js";
import { read, rpc, abis } from "./lib/chain.js";
import { wallet, connect, sendTx, hasWallet } from "./lib/wallet.js";
import {
  newSeed, seedToWords, wordsToSeed, fingerprint, keyInfo, deriveKey, digits, chain, toHex, predictVault,
  withdrawDigest, rotateDigest, feeOf, encryptSeed, decryptSeed, ETH, CHAIN_ID,
} from "../../sdk/src/index.ts";

let seed = null; // Uint8Array, memory only
let info = null; // { vault, k0 }
let mode = "relay";
let contracts = null;
let state = null;

boot({ Withdrawn: (e) => mine(e) && refresh(), Rotated: (e) => mine(e) && refresh(), Deposited: (e) => mine(e) && refresh(), vault: (e) => mine(e) && refresh() });
const mine = (e) => info && e.vault?.toLowerCase() === info.vault.toLowerCase();
const show = (id, on = true) => ($("#" + id).hidden = !on);
function rail(step) {
  const order = ["start", "words", "vault", "withdraw", "rotate"];
  $$("#rail li").forEach((li) => {
    const i = order.indexOf(li.dataset.s), at = order.indexOf(step);
    li.className = i === at ? "on" : i < at ? "done" : "";
  });
}
const fail = (e) => toast(e?.shortMessage || e?.message || String(e), true);

// ------------------------------------------------------------------ gas mode
function setMode(m) {
  mode = m;
  $("#g-relay").setAttribute("aria-pressed", m === "relay");
  $("#g-wallet").setAttribute("aria-pressed", m === "wallet");
  $("#f-gas").textContent = m === "relay" ? "fork relayer" : wallet.account ? short(wallet.account) : "your wallet";
}
$("#g-relay").onclick = () => setMode("relay");
$("#g-wallet").onclick = async () => {
  try { await connect(); setMode("wallet"); toast(`Connected ${short(wallet.account)}`); } catch (e) { fail(e); }
};
if (!hasWallet()) $("#g-wallet").title = "No browser wallet found";

/** Submit a vault call with the chosen gas source. Returns { tx, gasUsed }. */
async function submit(to, data, label) {
  if (mode === "wallet") {
    const r = await sendTx({ to, data }, label);
    return { tx: r.transactionHash, gasUsed: Number(BigInt(r.gasUsed)) };
  }
  return post("/relay", { to, data });
}

// ------------------------------------------------------------------ seed
async function useSeed(s, fresh) {
  seed = s;
  contracts ||= await api("/contracts");
  const k0 = keyInfo(seed, 0, 0);
  info = { vault: predictVault(contracts.factory.address, contracts.implementation, k0.pkHash), k0 };
  $("#f-seed").textContent = "yes, fingerprint " + fingerprint(seed);
  if (fresh) {
    const words = seedToWords(seed);
    $("#words").innerHTML = words.map((w) => `<li>${esc(w)}</li>`).join("");
    $("#w-fp").textContent = fingerprint(seed);
    $("#w-addr").textContent = short(info.vault, 10);
    const pick = [];
    while (pick.length < 3) { const i = Math.floor(Math.random() * 24); if (!pick.includes(i)) pick.push(i); }
    pick.sort((a, b) => a - b);
    $("#w-check").innerHTML = pick.map((i) => `<div class="field"><label for="ck${i}">Word ${i + 1}</label><input id="ck${i}" data-i="${i}" autocomplete="off" autocapitalize="off" spellcheck="false"></div>`).join("");
    show("c-start", false);
    show("c-words");
    rail("words");
    vstate("seed", "24 words on screen, fingerprint " + fingerprint(seed));
    $("#c-words").scrollIntoView({ behavior: "smooth", block: "start" });
  } else {
    openVault();
  }
}
$("#b-new").onclick = () => useSeed(newSeed(), true).catch(fail);
$("#b-restore").onclick = () => show("restore", $("#restore").hidden);
$("#b-restore-go").onclick = () => {
  try { const s = wordsToSeed($("#i-words").value); $("#i-words").value = ""; useSeed(s, false).catch(fail); } catch (e) { fail(e); }
};
$("#b-file-go").onclick = async () => {
  try {
    const f = $("#i-file").files[0];
    if (!f) throw new Error("Choose the encrypted seed file first");
    const s = await decryptSeed(JSON.parse(await f.text()), $("#i-filepw").value);
    $("#i-filepw").value = "";
    await useSeed(s, false);
  } catch (e) { fail(e); }
};
$("#b-confirm").onclick = () => {
  const words = seedToWords(seed);
  const wrong = $$("#w-check input").filter((i) => i.value.trim().toLowerCase() !== words[+i.dataset.i]);
  if (wrong.length) return toast(`Word ${+wrong[0].dataset.i + 1} does not match. Check your paper copy.`, true);
  $("#words").innerHTML = "";
  openVault();
};
$("#b-export").onclick = async () => {
  try {
    const file = await encryptSeed(seed, $("#i-pw").value, fingerprint(seed));
    $("#i-pw").value = "";
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([JSON.stringify(file, null, 1)], { type: "application/json" })), download: `permafrost-seed-${file.fingerprint}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast("Encrypted file saved by your browser");
  } catch (e) { fail(e); }
};

// ------------------------------------------------------------------ vault state
function openVault() {
  show("c-start", false);
  show("c-words", false);
  ["c-vault", "c-withdraw", "c-rotate", "c-hist"].forEach((c) => show(c));
  $("#v-addr").textContent = info.vault;
  rail("vault");
  refresh();
}

async function refresh() {
  if (!info) return;
  let v = null;
  try { v = await api("/vaults/" + info.vault); } catch {}
  if (v && !v.created) v = null;
  const bal = BigInt(await rpc("eth_getBalance", [info.vault, "latest"]));
  state = v;
  $("#v-state").textContent = v ? "created" : "not created yet";
  $("#v-nonce").textContent = v ? v.nonce : "0";
  $("#v-pk").textContent = short(v ? v.pkHash : info.k0.pkHash, 10);
  $("#b-create").hidden = !!v;
  const rows = v ? v.balances : [{ symbol: "ETH", address: null, decimals: 18, raw: bal.toString() }];
  $("#v-bal").innerHTML = rows.map((b) => `<tr><td>${b.symbol}</td><td>${units(b.raw, b.decimals, 6)}</td></tr>`).join("");
  $("#i-asset").innerHTML = rows.map((b) => `<option value="${b.address || ETH}" data-dec="${b.decimals}">${b.symbol}</option>`).join("");
  $("#v-hist").innerHTML = v?.events.length
    ? v.events.slice().reverse().map((e) => `<tr><td>${esc(e.type)}</td><td>block ${num(e.block)}</td><td>${e.nonce != null ? "nonce " + e.nonce : ""}</td><td>${short(e.tx, 10)}</td></tr>`).join("")
    : "<tr><td>No events yet.</td></tr>";
  if (v) vstate("frozen", "vault " + short(v.address || info.vault, 10) + " created, key hash " + short(v.pkHash, 10));
  if (v && rows.some((b) => BigInt(b.raw) > 0n)) vstate("funded", rows.filter((b) => BigInt(b.raw) > 0n).map((b) => units(b.raw, b.decimals, 6) + " " + b.symbol).join(", ") + " inside");
  if (v && v.nonce > 0) rail("rotate");
  else if (v) rail("withdraw");
}

$("#b-create").onclick = async () => {
  try {
    const { abi } = await abiOf("PermafrostFactory");
    const data = encodeFunctionData({ abi, functionName: "createVault", args: [info.k0.pubSeed, info.k0.pk] });
    const r = await submit(contracts.factory.address, data, "Create vault");
    toast(`Vault created on the fork, gas ${num(r.gasUsed)}`);
    await refresh();
  } catch (e) { fail(e); }
};
$("#b-faucet").onclick = async () => {
  try { await post("/fork/faucet", { address: info.vault }); toast("0.2 ETH written into your vault on the fork"); refresh(); } catch (e) { fail(e); }
};
$("#b-deposit").onclick = async () => {
  try {
    const value = parseUnits($("#i-dep").value || "0", 18);
    if (value <= 0n) throw new Error("Enter an amount of ETH");
    await sendTx({ to: info.vault, value }, "Deposit");
    toast("Deposit confirmed on the fork");
    refresh();
  } catch (e) { fail(e); }
};
async function abiOf(name) {
  const all = await abis();
  return { abi: all[name] };
}

// ------------------------------------------------------------------ signing with visible progress (real work per chain)
async function signVisible(digestFor) {
  if (!state) throw new Error("Create the vault first");
  const nonce = BigInt(state.nonce);
  const k = Number(nonce);
  const grid = $("#signgrid");
  grid.innerHTML = Array.from({ length: 67 }, (_, i) => `<i class="${i >= 64 ? "ck" : ""}"><b></b></i>`).join("");
  show("sign");
  $("#s-status").textContent = "deriving the next key";
  $("#s-key").textContent = `one-time key ${k}, commits key ${k + 1}`;
  await frame();
  const next = keyInfo(seed, 0, k + 1).pkHash;
  const digest = digestFor(nonce, next);
  const d = digits(digest);
  const key = deriveKey(seed, 0, k);
  const bars = $$("#signgrid b");
  const sig = [];
  const t0 = performance.now();
  for (let i = 0; i < 67; i++) {
    sig.push(toHex(chain(key.sk[i], i, 0, d[i], key.pubSeed)));
    bars[i].style.height = Math.max(4, (d[i] / 15) * 100) + "%";
    $("#s-status").textContent = `chain ${i + 1} of 67: ${d[i]} steps`;
    if (i % 2 === 1) await frame();
  }
  key.sk.forEach((s) => s.fill(0));
  $("#s-status").textContent = `signed in ${Math.round(performance.now() - t0)} ms, submitting`;
  return { next, sig, nonce };
}
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

$("#b-withdraw").onclick = async () => {
  try {
    const opt = $("#i-asset").selectedOptions[0];
    if (!opt) throw new Error("Nothing to withdraw yet");
    const asset = opt.value, dec = +opt.dataset.dec;
    const amount = parseUnits($("#i-amt").value || "0", dec);
    const to = $("#i-to").value.trim();
    if (amount <= 0n) throw new Error("Enter an amount");
    if (!isAddress(to)) throw new Error("Enter a valid recipient address");
    const { abi } = await abiOf("PermafrostVault");
    const s = await signVisible((nonce, next) => withdrawDigest(CHAIN_ID, info.vault, { asset, to, amount, nonce, nextPkHash: next }));
    const data = encodeFunctionData({ abi, functionName: "withdraw", args: [asset, to, amount, s.next, s.sig] });
    const r = await submit(info.vault, data, "Withdraw");
    $("#s-status").textContent = `withdrawn: tx ${short(r.tx, 10)}, gas ${num(r.gasUsed)}. Key ${s.nonce} is burned.`;
    toast("Withdraw confirmed on the fork");
    chainsVerified();
    await refresh();
    vstate("verified", "key " + s.nonce + " burned, tx " + short(r.tx, 10));
  } catch (e) { $("#s-status") && ($("#s-status").textContent = "stopped: " + (e.message || e)); fail(e); }
};
$("#i-amt").oninput = () => {
  const opt = $("#i-asset").selectedOptions[0];
  try { const a = parseUnits($("#i-amt").value || "0", +(opt?.dataset.dec || 18)); $("#w-fee").textContent = a > 0n ? `fee 0.20 % = ${units(feeOf(a), +(opt?.dataset.dec || 18), 8)} ${opt.textContent}` : ""; } catch { $("#w-fee").textContent = ""; }
};
$("#b-rotate").onclick = async () => {
  try {
    const { abi } = await abiOf("PermafrostVault");
    const s = await signVisible((nonce, next) => rotateDigest(CHAIN_ID, info.vault, nonce, next));
    const r = await submit(info.vault, encodeFunctionData({ abi, functionName: "rotate", args: [s.next, s.sig] }), "Rotate");
    $("#s-status").textContent = `rotated: tx ${short(r.tx, 10)}, gas ${num(r.gasUsed)}. Key ${s.nonce} is burned.`;
    toast("Rotation confirmed on the fork");
    await refresh();
  } catch (e) { fail(e); }
};
window.addEventListener("wallet", () => mode === "wallet" && setMode("wallet"));
if (location.hash === "#withdraw") toast("Create or restore a seed first, then withdraw.");
