# CLI run on the local fork

Fork only (anvil, chain 4663, 127.0.0.1:8580). Words below are a throwaway test seed on the fork, not real funds.

```
$ permafrost address --words-file words.txt
fingerprint:   0x868ccd8f
vault address: 0xF522F35dd6C0674654cDC96Af05cD64dF6cd7C11

$ permafrost create --words-file words.txt
created vault 0xF522F35dd6C0674654cDC96Af05cD64dF6cd7C11
tx 0x81cdb466f000739819f9feb199d1dfb855650602789cd240bc127a1bbcaec45b  gas 241664
first pkHash 0x11d5723dbf8e0799c0afc0b24ba4bfb906ddaf135a507f39eb0abe0a82c8bf78

# deposit 0.1 ETH (plain transfer from the fork relayer)
  {"jsonrpc":"2.0","id":1,"result":"0xe62b3069b6e894cbfa5c0606bd7def7d84ae3cd02f241b26ee31ac7e8695c68c"}

$ permafrost status --vault 0xF522F35dd6C0674654cDC96Af05cD64dF6cd7C11
vault:   0xF522F35dd6C0674654cDC96Af05cD64dF6cd7C11
nonce:   0  (one-time keys used)
pkHash:  0x11d5723dbf8e0799c0afc0b24ba4bfb906ddaf135a507f39eb0abe0a82c8bf78
ETH:     0.1

$ permafrost withdraw --words-file words.txt --vault 0xF522F35dd6C0674654cDC96Af05cD64dF6cd7C11 --asset eth --to 0x000000000000000000000000000000000000bEEF --amount 0.05
withdrew 0.05 (fee 0.0001, recipient gets 0.0499) to 0x000000000000000000000000000000000000bEEF
key 0 used and burned; next pkHash 0x7b4239a2c0c237a0e3728825a8c65b97a7c01a32cb78bdb06953a982dcb84c42
tx 0x17a24ac4fcc0f309ec95f1b4cc00dcaadd4194f8b1d828a43aa1ef6b063a5d5a  gas 243138

$ permafrost rotate --words-file words.txt --vault 0xF522F35dd6C0674654cDC96Af05cD64dF6cd7C11
rotated: key 1 burned, next pkHash 0x55ae7f2bf1a21d7235b5d9ed21747b2b4cbda61db24a9c3684133022a6e6a9af
tx 0x902ee8485f4840000f8b78e0a6e626f434747dad77c768ce70228fb86bb3025e  gas 194959

$ permafrost status --vault 0xF522F35dd6C0674654cDC96Af05cD64dF6cd7C11
vault:   0xF522F35dd6C0674654cDC96Af05cD64dF6cd7C11
nonce:   2  (one-time keys used)
pkHash:  0x55ae7f2bf1a21d7235b5d9ed21747b2b4cbda61db24a9c3684133022a6e6a9af
ETH:     0.05

# recipient balance (wei, expect 0.05 ETH minus 20 bps = 49900000000000000)
{"jsonrpc":"2.0","id":1,"result":"0xb319107794de32"}

$ permafrost status --vault 0x.. --rpc https://rpc.example.com
error: refused: this CLI only talks to a local fork (127.0.0.1 or localhost), never a public rpc
```
