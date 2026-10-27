# @qorechain/mcp

<!-- mcp-name: io.github.qorechain/qorechain-mcp -->

MCP server with read access to QoreChain: blocks, transactions, accounts, validators, staking tiers, the status of the hybrid secp256k1 + ML-DSA-87 (FIPS 204) signature, EVM contract reads, simulation and fee estimates, and unsigned transfers for the user's own wallet. It never signs, never holds keys and never broadcasts.

```json
{ "mcpServers": { "qorechain": { "command": "npx", "args": ["-y", "@qorechain/mcp"] } } }
```

| Command | What it does |
|---|---|
| `qorechain-mcp` | stdio transport (what MCP clients start) |
| `qorechain-mcp serve --port 8787` | Streamable HTTP, stateless, JSON responses: `POST /mcp`, `GET /healthz`; optional `--api-keys-file`, `--rate-limit`, `--allowed-origin`, `--trust-proxy` |
| `qorechain-mcp hash-key` | SHA-256 of an API key from stdin, for `--api-keys-file` |

`--network mainnet|testnet` sets the network for calls that name none (default testnet).

Tools: `get_chain_info`, `get_block`, `get_transaction`, `get_address_info`, `get_pq_status`, `get_validators`, `get_staking_tiers`, `search`, `read_contract`, `estimate_fee`, `simulate_tx`, `prepare_transfer`, and the explicit "not available" tools `get_token_holders` and `request_faucet`.

Library use:

```ts
import { createServer, createHttpHandler, createLambdaHandler, startNodeServer } from "@qorechain/mcp";

const handle = createHttpHandler({ apiKeyHashes: ["<sha256 hex>"], rateLimitPerMinute: 120 }); // (Request) => Promise<Response>
export const handler = createLambdaHandler({});                                                 // API Gateway v1 and Function URL v2
```

Documentation, tool schemas and self-hosting: <https://github.com/qorechain/qorechain-mcp>.

Apache-2.0. Copyright 2026 QoreChain Association.
