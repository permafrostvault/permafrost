# Permafrost

A vault on Robinhood Chain that only opens with a post-quantum signature.

Every withdrawal is signed with a WOTS+ one-time key (keccak, w = 16, 67 chains). The signature commits the
next public key, so each key is used once and then retired. Your normal wallet only pays gas; it cannot move
the funds. Verification costs about 268k gas.

Site: https://permafrostvault.xyz · X: [@permafrostvault](https://x.com/permafrostvault)

## Layout

| Path | What |
|------|------|
| `contracts/` | Foundry: `PermafrostVault`, `PermafrostFactory`, `PermafrostReserve`, `WotsVerifier` + tests |
| `sdk/` | JS SDK + `permafrost` CLI (key tree, signing, vault calls) |
| `server/`, `serve.mjs` | Local server: site, read API (`/api/v1/*`), RPC proxy |
| `web-src/` → `web/` | Site source and build output |
| `test/` | Node tests, cross-SDK vectors, outsider checks |
| `docs/SPEC.md` | Protocol spec |

## Run

```bash
npm ci
cd contracts && forge install foundry-rs/forge-std --no-git && forge test && cd ..
npm test
npm run fork     # anvil mainnet fork on :8580 (needs anvil on PATH or ANVIL=...)
npm start        # site + API on :5380
```

## License

MIT
