# Quickstart

Connect an MCP client to QoreChain in under 10 minutes. You need Node.js 20 or later (`node --version`).

## 1. Check that the server starts

```bash
npx -y @qorechain/mcp --version
```

## 2. Add it to your MCP client

Most clients that start local servers read a JSON configuration with an `mcpServers` object. Add:

```json
{
  "mcpServers": {
    "qorechain": {
      "command": "npx",
      "args": ["-y", "@qorechain/mcp"]
    }
  }
}
```

The server talks to the client over stdio. Restart the client (or reload its MCP servers) and check that 14 tools named `get_chain_info`, `get_transaction`, `get_pq_status` and so on are listed. More client snippets: [examples/clients](../examples/clients).

Tool calls go to testnet unless they name `"network": "mainnet"`. To make mainnet the default for every call, start the server with `--network mainnet`:

```json
{ "command": "npx", "args": ["-y", "@qorechain/mcp", "--network", "mainnet"] }
```

Python stacks can run the same server with `uvx qorechain-mcp` (see [python](../python)).

## 3. Try it

Ask your agent:

- "What is the latest block on QoreChain mainnet?" (`get_block`)
- "Show the balances of qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08 on testnet." (`get_address_info`)
- "Does testnet transaction F642F59F2A2FEDA2B3A61A3CF49F8B5F792D65985027997004FEBB22A6F42152 carry a valid ML-DSA-87 layer?" (`get_pq_status`)
- "Prepare a 1.5 QOR testnet transfer from my address to qor1... and estimate the fee." (`prepare_transfer`, `estimate_fee`): you get an unsigned document to sign in your own wallet.

## 4. Optional: the CLI

```bash
npx -y @qorechain/qore-cli block --network mainnet
npx -y @qorechain/qore-cli tx get <hash> --json
```

`--json` prints exactly what the MCP tool returns.

## Troubleshooting

- **`UPSTREAM_UNAVAILABLE`**: the public endpoint did not answer in time (10 s). Try again.
- **`NOT_FOUND` on an old testnet block**: testnet nodes prune history; the error names the lowest available height.
- **No tools listed**: run `npx -y @qorechain/mcp --help` in a terminal to check that Node and npm work, then check the client's MCP log.
