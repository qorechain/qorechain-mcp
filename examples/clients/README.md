# MCP client configuration

Most MCP clients read an `mcpServers` object; the exact file and the key names for HTTP servers vary per client (`type: "http"` / `"streamable-http"`, `url`, `headers`), so check your client's documentation.

| File | Use |
|---|---|
| [stdio-npx.json](stdio-npx.json) | default: Node.js, testnet unless a call names mainnet |
| [stdio-mainnet-default.json](stdio-mainnet-default.json) | mainnet when a call names no network |
| [stdio-uvx.json](stdio-uvx.json) | Python (`uvx qorechain-mcp`) |
| [stdio-docker.json](stdio-docker.json) | the container image over stdio |
| [http-self-hosted.json](http-self-hosted.json) | a server you run with `qorechain-mcp serve` behind TLS, with an API key from an environment variable |

Never put a recovery phrase or private key in a client configuration; no QoreChain tool needs one.
