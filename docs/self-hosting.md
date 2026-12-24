# Self-hosting over HTTP

`qorechain-mcp serve` runs the MCP Streamable HTTP transport in **stateless** mode with JSON responses:

- `POST /mcp`: MCP requests (one server instance per request; no sessions, no server-sent event stream)
- `GET /healthz`: `{"status":"ok"}`

```bash
npx -y @qorechain/mcp serve --port 8787
# qorechain-mcp 0.1.3 listening on http://127.0.0.1:8787/mcp (auth: none, rate limit: 60)
```

| Option | Default | Meaning |
|---|---|---|
| `--port` | 8787 | TCP port |
| `--host` | 127.0.0.1 | bind address; `0.0.0.0` to listen on every interface |
| `--api-keys-file` | none | file of SHA-256 hashes of accepted keys; when set, requests need `Authorization: Bearer <key>` |
| `--rate-limit` | 60 | requests per minute per API key and per client IP; `0` disables |
| `--allowed-origin` | none | browser origin allowed to call the endpoint (repeatable) |
| `--trust-proxy` | off | take the client IP from `X-Forwarded-For` |
| `--network` | testnet | network for tool calls that name none |

## API keys

The server stores only SHA-256 hashes of keys, never the keys themselves.

```bash
openssl rand -hex 32 > my.key                       # give this key to the client
qorechain-mcp hash-key < my.key >> api-keys.txt     # the server keeps only the hash
qorechain-mcp serve --api-keys-file api-keys.txt
```

`api-keys.txt` holds one 64-hex hash per line (an optional `sha256:` prefix is accepted, `#` starts a comment). Clients send `Authorization: Bearer <key>`. A missing or unknown key gets HTTP 401 with a JSON-RPC error whose message starts with `UNAUTHORIZED`.

## Rate limits

Token buckets in memory: one per API key and one per client IP, each allowing `--rate-limit` requests per minute (with the same burst). Over the limit the server answers HTTP 429 with `Retry-After` and a JSON-RPC error whose message starts with `RATE_LIMITED`.

Limits are **per instance**: several instances behind a load balancer, or serverless functions, each count on their own. Put a shared limit in your proxy or gateway if you need a global one.

The server makes one request per upstream call to the public chain endpoints (no retries) with a 10 s timeout and a 4 MiB response limit. Request bodies are limited to 512 KiB.

## Browsers and CORS

CORS is closed by default: a request with an `Origin` header that is not listed with `--allowed-origin` is refused with HTTP 403. This also protects a server bound to localhost against DNS rebinding. Non-browser MCP clients send no `Origin` and are not affected.

## Reverse proxy

Terminate TLS in a reverse proxy and keep the server on localhost:

```nginx
location /mcp {
    proxy_pass http://127.0.0.1:8787/mcp;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_buffering off;
    client_max_body_size 512k;
}
location = /healthz { proxy_pass http://127.0.0.1:8787/healthz; }
```

Start the server with `--trust-proxy` so per-IP limits see the client address. Only use `--trust-proxy` when every request comes through a proxy that overwrites `X-Forwarded-For`.

## Logs

One JSON line per request on stderr: time, JSON-RPC method, tool name, status (HTTP status, or the tool outcome `ok` / error code) and latency. Inputs, outputs, keys and IPs are never logged.

## Container

```bash
docker run --rm -p 8787:8787 ghcr.io/qorechain/qorechain-mcp:0.1.3
docker run --rm -p 8787:8787 -v "$PWD/api-keys.txt:/keys.txt:ro" \
  ghcr.io/qorechain/qorechain-mcp:0.1.3 serve --host 0.0.0.0 --api-keys-file /keys.txt
```

The image ([Dockerfile](../Dockerfile)) runs as a non-root user, listens on 0.0.0.0:8787 inside the container and has a health check on `/healthz`. Images are published from release tags only.

## AWS

[`deploy/aws`](../deploy/aws/README.md) deploys the server as AWS Lambda behind an API Gateway REST API with one stack: custom domain, API keys stored only as SHA-256 hashes, per-key throttles and daily quotas, an optional anonymous tier, access logs without bodies or IPs, alarms and an optional AWS WAF web ACL. `node scripts/build-lambda.mjs` builds the functions.

## Embedding

`@qorechain/mcp` exports the pieces for other runtimes:

```ts
import { createHttpHandler, createLambdaHandler, createServer, startNodeServer } from "@qorechain/mcp";

// Fetch API handler: (request: Request, info?: { clientIp }) => Promise<Response>
const handle = createHttpHandler({ apiKeyHashes: [process.env.KEY_HASH!], rateLimitPerMinute: 120 });

// AWS Lambda: API Gateway REST proxy (v1) and Function URL / HTTP API (v2) events
export const handler = createLambdaHandler({ apiKeyHashes: [process.env.KEY_HASH!] });

// Any MCP transport
const server = createServer({ defaultNetwork: "mainnet" });
```

Options shared by all of them: `defaultNetwork`, `endpoints` (point a network at your own nodes), `upstream` (`timeoutMs`, `maxResponseBytes`, `fetch`), `onToolCall` (tool name, status and latency only).
