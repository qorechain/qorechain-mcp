<!-- SPDX-License-Identifier: Apache-2.0 -->

# Hosting the MCP server on AWS

This directory deploys `@qorechain/mcp` as a public, rate-limited Streamable HTTP endpoint (for example `https://mcp.example.org/mcp`) with one CloudFormation stack. Everything account specific is a parameter.

| File | What it is |
|---|---|
| `template.yaml` | AWS SAM template: functions, REST API, usage plans, custom domain, logs, alarms, optional WAF |
| `src/handler.mjs` | Lambda entry point of the server (`createLambdaHandler`), configured from environment variables |
| `src/authorizer.mjs` | API Gateway authorizer that maps a Bearer key to its usage plan |
| `keys.sh` | issue, list, revoke and delete API keys |
| `../../scripts/build-lambda.mjs` | bundles both functions into `build/` (esbuild, no source maps) |

## Architecture

```
client ── HTTPS ──> API Gateway REST API (regional, custom domain, TLS 1.2)
                      │  optional AWS WAF: per-IP rate rules, IP reputation list
                      │  REQUEST authorizer (Lambda, 128 MB): Bearer key -> SHA-256 -> usage key
                      │  usage plans: per-key throttle + daily quota; one shared anonymous plan
                      ▼
                    Lambda "server" (Node 22, arm64, alias "live")
                      │  stateless: one MCP server per request, JSON responses
                      ▼
                    public chain endpoints: api, rpc, evm .qore.host (and their -testnet twins)
```

- **Compute.** AWS Lambda, Node 22 on arm64, running one esbuild bundle (about 830 KiB). The server is stateless, so any instance answers any request. Cold starts are short (the bundle loads in tens of milliseconds; a cold start adds a few hundred milliseconds of runtime start-up). No VPC: the function only reaches the public chain endpoints over HTTPS.
- **API keys and limits.** The REST API uses the `AUTHORIZER` API key source. Clients send `Authorization: Bearer <key>`, as for the self-hosted server. The authorizer computes `SHA-256(key)` and hands it to API Gateway as the usage key, and API keys are registered with that hash as their value. Plaintext keys are stored nowhere, including in AWS. Unknown or disabled keys get HTTP 401. Requests without a header count against the anonymous usage plan, shared by all anonymous clients, or get 401 when the anonymous tier is disabled.
- **Abuse controls.** Per-key throttle and daily quota (standard plan), a stricter shared anonymous plan, a stage-wide ceiling, an in-memory per-IP backstop inside the function, and optionally AWS WAF with per-IP rate rules (stricter for requests without a key) and the AWS IP reputation list. Request bodies over 512 KiB get HTTP 413 from the server; upstream calls time out after 10 s; the function after `FunctionTimeout` (20 s); API Gateway after 29 s.
- **Logs.** The function logs one JSON line per request: JSON-RPC method, tool name, status, latency. The access log adds request id, status, latencies, principal (`key` or `anonymous`) and the API key id. No bodies, headers, keys or client IPs are logged. API Gateway execution logging stays off. Retention is `LogRetentionDays` (30 by default).
- **Alarms.** API 5xx, function errors, authorizer errors, function throttles, and many HTTP 429 answers (a metric filter on the access log). They notify `AlarmTopicArn` when set.

### Why this design

| Option | Per-key quotas | Anonymous tier | Per-IP limits | Price per million requests (gateway only) |
|---|---|---|---|---|
| **REST API + authorizer + usage plans (chosen)** | yes, managed by API Gateway | yes, its own plan | WAF (optional) and in-function backstop | $3.50 |
| HTTP API + Lambda, keys checked in the function | no (in-memory, per instance) | no (keys are all or nothing) | no WAF on HTTP APIs | $1.00 |
| Function URL + CloudFront | no | no | WAF on CloudFront | about $1.00 plus transfer; the Function URL itself stays public, because CloudFront origin access control needs clients to sign POST bodies |

The REST API costs more per request, but it is the only option where keys, per-key throttles, daily quotas and the anonymous tier are enforced by AWS rather than per Lambda instance, and it accepts a WAF web ACL directly.

## Prerequisites

- AWS SAM CLI, Node 22 and pnpm 9.
- A region with API Gateway, Lambda and ACM. The certificate must live in the same region as the stack (regional custom domain).
- API Gateway access logging needs the account-level CloudWatch role (`aws apigateway get-account` shows `cloudwatchRoleArn`). Set it once per account and region if it is missing.
- For a custom domain: a Route 53 public hosted zone for it (the stack creates the certificate validation record and the alias), or an existing ACM certificate and a DNS provider where you add one CNAME.

## Build

```bash
pnpm install --frozen-lockfile
node scripts/build-lambda.mjs        # writes deploy/aws/build/{server,authorizer}/index.mjs
```

The script fails if a bundle contains a source map reference or a local file path.

## Deploy

```bash
cd deploy/aws
sam deploy \
  --template-file template.yaml \
  --stack-name qorechain-mcp \
  --region us-east-1 \
  --s3-bucket <artifact-bucket> --s3-prefix qorechain-mcp \
  --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND \
  --no-fail-on-empty-changeset \
  --parameter-overrides \
    DomainName=mcp.example.org \
    HostedZoneId=<route53-zone-id> \
    AlarmTopicArn=<sns-topic-arn> \
    DefaultNetwork=testnet
```

Add `--no-execute-changeset` to review the change set first, then run `sam deploy` again (or execute it in the console). `--resolve-s3` instead of `--s3-bucket` lets SAM create a managed artifact bucket.

Without `CertificateArn` the stack requests a DNS-validated certificate and waits until it is issued (usually a few minutes). Without `HostedZoneId` it needs `CertificateArn` and creates no DNS record: add a CNAME from the domain to the `RegionalDomainName` output.

Main parameters (see the template for all):

| Parameter | Default | Meaning |
|---|---|---|
| `DomainName`, `HostedZoneId`, `CertificateArn` | empty | custom domain, its zone, an existing certificate |
| `DefaultNetwork` | testnet | network for tool calls that name none |
| `AnonymousTier` | Enabled | serve requests without a key under the anonymous plan |
| `AnonymousRateLimit` / `AnonymousBurstLimit` / `AnonymousDailyQuota` | 5 / 10 / 20000 | shared by all anonymous clients |
| `KeyRateLimit` / `KeyBurstLimit` / `KeyDailyQuota` | 10 / 20 / 100000 | per API key (standard plan) |
| `StageRateLimit` / `StageBurstLimit` | 50 / 100 | ceiling for the whole API |
| `InstanceRateLimitPerMinute` | 300 | in-function per-IP backstop, per instance |
| `ReservedConcurrency` | 0 (unreserved) | reserve and cap the server's concurrency |
| `EnableWaf` | false | WAF web ACL (fixed monthly cost, see below) |
| `LogRetentionDays` | 30 | log retention |
| `DisableExecuteApiEndpoint` | false | answer only on the custom domain |

## API keys

```bash
deploy/aws/keys.sh issue  --stack qorechain-mcp --name acme      # writes ./acme.key (mode 600)
deploy/aws/keys.sh list   --stack qorechain-mcp
deploy/aws/keys.sh revoke --stack qorechain-mcp --name acme      # disable; enable undoes it
deploy/aws/keys.sh delete --stack qorechain-mcp --name acme
```

`issue` generates 32 random bytes, hashes them with `qorechain-mcp hash-key`, registers the hash as an API key on the standard usage plan and writes the plaintext key to a local file once. A different plan (for example a partner plan you add to the template) is chosen with `--plan-id`. Revocation takes effect within about a minute; there is no authorizer cache.

Clients configure the key as a header:

```json
{ "mcpServers": { "qorechain": { "type": "http", "url": "https://mcp.example.org/mcp",
  "headers": { "Authorization": "Bearer <key>" } } } }
```

## Verify

```bash
URL=https://mcp.example.org      # or the ExecuteApiUrl output before DNS is in place
PV='mcp-protocol-version: 2025-06-18'

curl -s "$URL/healthz"
curl -s -X POST "$URL/mcp" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
curl -s -X POST "$URL/mcp" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H "$PV" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
curl -s -X POST "$URL/mcp" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H "$PV" \
  -H "authorization: Bearer $(cat acme.key)" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_chain_info","arguments":{}}}'
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$URL/mcp" -H 'content-type: application/json' \
  -H 'authorization: Bearer wrong' -d '{}'                                   # 401
```

## Rollback

- **Code.** Every deploy publishes a new function version behind the alias `live`, which API Gateway calls. To go back without a deploy: `aws lambda list-versions-by-function --function-name <ServerFunctionName>` and `aws lambda update-alias --function-name <ServerFunctionName> --name live --function-version <previous>`. The next `sam deploy` moves the alias forward again; deploying an older build also rolls back.
- **Stack.** A failed update rolls back automatically. `aws cloudformation cancel-update-stack` stops one in progress.
- **Traffic.** To shed load at once, lower `StageRateLimit` or disable the anonymous tier (`AnonymousTier=Disabled`), or set `ReservedConcurrency` low.
- **Removal.** `sam delete --stack-name <stack>` removes everything, including the alias record and the certificate the stack created. API keys created by `keys.sh` are not part of the stack; delete them first.

## Cost

Prices: AWS Price List API, us-east-1, October 2026. API Gateway REST $3.50 per million requests (first 333 million); Lambda on arm64 $0.20 per million requests and $0.0000133334 per GB-second; CloudWatch Logs $0.50 per GB ingested and $0.03 per GB-month stored; alarms $0.10 each per month; custom metrics $0.30 each per month; WAF $5.00 per web ACL and $1.00 per rule per month plus $0.60 per million requests. ACM public certificates and Route 53 alias queries to API Gateway are free. Free tiers are ignored.

Per request, with a 512 MB function averaging 400 ms (a tool call that waits on a chain endpoint; `initialize` and `tools/list` take a few milliseconds):

| Item | Arithmetic | Per million requests |
|---|---|---|
| API Gateway | 1 x $3.50 / M | $3.50 |
| Lambda requests | 2 invocations (server + authorizer) x $0.20 / M | $0.40 |
| Server compute | 0.5 GB x 0.4 s = 0.2 GB-s x $0.0000133334 | $2.67 |
| Authorizer compute | 0.125 GB x 0.005 s x $0.0000133334 | $0.01 |
| Logs | about 1.2 KB per request = 1.2 GB x $0.50, plus storage | $0.64 |
| **Variable total** | | **about $7.22** |

Fixed per month: 5 alarms ($0.50) and 1 custom metric ($0.30) = $0.80. WAF when enabled: $5 + 3 rules x $1 = $8.00, plus $0.60 per million requests.

| Requests per month | Without WAF | With WAF |
|---|---|---|
| 1,000 | $0.80 + $0.01 = **$0.81** | $8.81 |
| 100,000 | $0.80 + $0.72 = **$1.52** | $9.58 |
| 1,000,000 | $0.80 + $7.22 = **$8.02** | $16.62 |

The usage plans cap the worst case: with the defaults, the anonymous tier serves at most 20,000 requests a day (about 600,000 a month, about $4.30).

## Teardown

```bash
deploy/aws/keys.sh list --stack qorechain-mcp     # delete issued keys first
sam delete --stack-name qorechain-mcp --region us-east-1
```
