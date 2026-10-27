# @qorechain/qore-cli

`qore`: read QoreChain from the terminal. Every command runs one tool of the QoreChain MCP server, and `--json` prints exactly what that tool returns.

```bash
npx -y @qorechain/qore-cli tx get <hash>
npx -y @qorechain/qore-cli pq status <address|txhash> --json
npx -y @qorechain/qore-cli account <address> --network mainnet
```

| Command | Tool |
|---|---|
| `chain`, `features` | `get_chain_info` |
| `block [height]` | `get_block` |
| `tx get <hash>` | `get_transaction` |
| `account <address>` | `get_address_info` |
| `pq status <address\|txhash>` | `get_pq_status` |
| `validators [--status S] [--limit N]` | `get_validators` |
| `staking-tiers [--holder A]` | `get_staking_tiers` |
| `search <query>` | `search` |
| `read-contract --to 0x.. (--data 0x.. \| --function "f(address)" --arg V) [--returns T]` | `read_contract` |
| `simulate <txfile.json\|base64>` | `simulate_tx` |
| `estimate-fee (<txfile\|base64> \| --from A --to B --amount X)` | `estimate_fee` |
| `prepare-transfer --from A --to B --amount X [--memo M]` | `prepare_transfer` |

Global options: `--network testnet|mainnet` (default testnet), `--json`, `--timeout <ms>`. Exit codes: 0 ok, 1 tool error (with a stable code such as `NOT_FOUND`), 2 usage error. Nothing is ever signed or broadcast; `simulate` accepts the file written by `prepare-transfer --json`.

Documentation: <https://github.com/qorechain/qorechain-mcp>.

Apache-2.0. Copyright 2026 QoreChain Association.
