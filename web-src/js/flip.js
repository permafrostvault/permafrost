// Security page playground: sign a message with a throwaway WOTS+ key, verify it with the SDK rule (the same one the contract
// enforces), then flip bytes in the signature or the message and watch the verify fail. Loaded when the box nears the viewport.
import { $, $$, short } from "./lib/site.js";
import { newSeed, deriveKey, publicKey, pkHashOf, sign, verify, keccak, utf8, toHex, fromHex } from "../../sdk/src/index.ts";

export function startFlip(root) {
  const grid = $("#flip-grid", root), res = $("#flip-res", root), msgIn = $("#flip-msg", root);
  const btn = { sign: $("#flip-sign", root), sig: $("#flip-sigbyte", root), msg: $("#flip-msgbyte", root), undo: $("#flip-undo", root) };
  let st = null; // { pubSeed, pkHash, sig: Uint8Array[] (current), orig: Uint8Array[], msg: Uint8Array (current), msgOrig, hit: Set<number>, msgHit }

  const digest = (m) => keccak(m);
  function paint() {
    $$("i", grid).forEach((c, i) => c.className = st.hit.has(i) ? "hit" : "");
    const changed = st.hit.size + (st.msgHit ? 1 : 0);
    $("#flip-chg", root).textContent = changed ? `${st.hit.size} in the signature, ${st.msgHit ? "1" : "0"} in the message` : "none";
    const ok = verify(digest(st.msg), st.sig.map(toHex), st.pubSeed, st.pkHash);
    res.className = "flip-res " + (ok ? "ok" : "bad");
    res.innerHTML = ok
      ? "<b>Verifies</b><span class=\"mono\">All 67 chains end where the key hash says they must.</span>"
      : "<b>Rejected: BadSignature</b><span class=\"mono\">The chain ends no longer hash to the stored key hash. The contract would revert.</span>";
    btn.undo.disabled = !changed;
  }
  function flipByte(arr) { const n = arr.slice(); n[Math.floor(Math.random() * n.length)] ^= 1 << Math.floor(Math.random() * 8); return n; }

  function signNow() {
    const seed = newSeed(), key = deriveKey(seed, 0, 0);
    const msg = utf8(msgIn.value || "empty");
    const sig = sign(digest(msg), key).map(fromHex);
    st = { pubSeed: key.pubSeed, pkHash: pkHashOf(key.pubSeed, publicKey(key)), sig, orig: sig.map((s) => s.slice()), msg, msgOrig: msg, hit: new Set(), msgHit: false };
    key.sk.forEach((s) => s.fill(0));
    grid.innerHTML = sig.map((s, i) => `<i role="button" tabindex="0" aria-label="Flip a byte in chain element ${i}" title="chain ${i}"><b>${toHex(s).slice(2, 6)}</b></i>`).join("");
    $("#flip-pk", root).textContent = short(st.pkHash, 14);
    $("#flip-dg", root).textContent = short(toHex(digest(msg)), 14);
    btn.sig.disabled = btn.msg.disabled = false;
    paint();
  }
  function flipSig(i) {
    st.sig[i] = flipByte(st.sig[i]);
    st.hit.add(i);
    $$("i b", grid)[i].textContent = toHex(st.sig[i]).slice(2, 6);
    paint();
  }
  btn.sign.onclick = signNow;
  btn.sig.onclick = () => flipSig(Math.floor(Math.random() * 67));
  btn.msg.onclick = () => { st.msg = flipByte(st.msg); st.msgHit = true; $("#flip-dg", root).textContent = short(toHex(digest(st.msg)), 14); paint(); };
  btn.undo.onclick = () => {
    st.sig = st.orig.map((s) => s.slice()); st.msg = st.msgOrig; st.hit.clear(); st.msgHit = false;
    $$("i b", grid).forEach((b, i) => (b.textContent = toHex(st.sig[i]).slice(2, 6)));
    $("#flip-dg", root).textContent = short(toHex(digest(st.msg)), 14);
    paint();
  };
  const cell = (e) => { const c = e.target.closest("i"); if (c && st) flipSig($$("i", grid).indexOf(c)); };
  grid.addEventListener("click", cell);
  grid.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); cell(e); } });
  signNow();
}
