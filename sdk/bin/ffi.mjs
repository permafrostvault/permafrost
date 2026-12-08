#!/usr/bin/env node
// Cross-test bridge for forge (vm.ffi): runs the TypeScript SDK and prints ABI-encoded hex on stdout.
//   keyinfo <seedHex> <k>                                   -> (bytes32 pubSeed, bytes32[67] pk, bytes32 pkHash)
//   sign-withdraw <seedHex> <chainId> <vault> <asset> <to> <amount> <nonce>  -> (bytes32 next, bytes32[67] sig, bytes32 digest)
//   sign-rotate <seedHex> <chainId> <vault> <nonce>          -> (bytes32 next, bytes32[67] sig, bytes32 digest)
//   predict <factory> <implementation> <pkHash>             -> (address)
// Test-only: a fixed test seed is passed in by the forge test; real seeds never go on a command line.
import { encodeAbiParameters } from "viem";
import { fromHex, keyInfo, signAction, withdrawDigest, rotateDigest, predictVault } from "../src/index.ts";

const [cmd, ...a] = process.argv.slice(2);
const B67 = { type: "bytes32[67]" };
let out;
if (cmd === "keyinfo") {
  const ki = keyInfo(fromHex(a[0]), 0, Number(a[1]));
  out = encodeAbiParameters([{ type: "bytes32" }, B67, { type: "bytes32" }], [ki.pubSeed, ki.pk, ki.pkHash]);
} else if (cmd === "sign-withdraw") {
  const [seed, chainId, vault, asset, to, amount, nonce] = a;
  const s = signAction(fromHex(seed), 0, BigInt(nonce), (next) => withdrawDigest(BigInt(chainId), vault, { asset, to, amount: BigInt(amount), nonce: BigInt(nonce), nextPkHash: next }));
  out = encodeAbiParameters([{ type: "bytes32" }, B67, { type: "bytes32" }], [s.nextPkHash, s.sig, s.digest]);
} else if (cmd === "sign-rotate") {
  const [seed, chainId, vault, nonce] = a;
  const s = signAction(fromHex(seed), 0, BigInt(nonce), (next) => rotateDigest(BigInt(chainId), vault, BigInt(nonce), next));
  out = encodeAbiParameters([{ type: "bytes32" }, B67, { type: "bytes32" }], [s.nextPkHash, s.sig, s.digest]);
} else if (cmd === "predict") {
  out = encodeAbiParameters([{ type: "address" }], [predictVault(a[0], a[1], a[2])]);
} else {
  process.stderr.write("unknown command\n");
  process.exit(2);
}
process.stdout.write(out);
