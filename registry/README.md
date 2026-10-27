# Registry manifests

Ready to submit, **not submitted**. Nothing here creates accounts or publishes anything. Submit only after the npm packages (and, where listed, the PyPI package and the container image) of the same version are published.

| Catalog | File | Status |
|---|---|---|
| Official MCP Registry | [official/server.json](official/server.json) | ready |
| Smithery | [smithery/smithery.yaml](smithery/smithery.yaml) | ready |
| Glama | [glama/glama.json](glama/glama.json) | ready |
| Docker MCP Catalog | [docker-mcp-catalog/server.yaml](docker-mcp-catalog/server.yaml) | draft (needs the release commit) |
| mcp.so, Cline MCP Marketplace, PulseMCP, awesome-mcp-servers | no file; steps below | |

The hosted endpoint `https://mcp.qorechain.io/mcp` is **planned**. Its `remotes` entry is kept apart in [official/server.remote-planned.json](official/server.remote-planned.json) and goes into `server.json` only once the endpoint is live.

## Official MCP Registry (registry.modelcontextprotocol.io)

Namespace `io.github.qorechain/*` is proven by GitHub login as a member of the `qorechain` organisation.

Ownership checks done by the registry, already in place:
- npm: `"mcpName": "io.github.qorechain/qorechain-mcp"` in `packages/server/package.json`.
- PyPI: the line `mcp-name: io.github.qorechain/qorechain-mcp` in `python/README.md` (the PyPI description).
- Container: the label `io.modelcontextprotocol.server.name="io.github.qorechain/qorechain-mcp"` in the [Dockerfile](../Dockerfile).

Steps:
1. Publish `@qorechain/mcp`, `qorechain-mcp` (PyPI) and `ghcr.io/qorechain/qorechain-mcp` at the version in `server.json`. Remove any package entry that is not published yet.
2. Install the publisher CLI (`mcp-publisher`, from the releases of github.com/modelcontextprotocol/registry).
3. `cd registry/official && mcp-publisher login github` (a `qorechain` organisation member, with the organisation membership visible to the OAuth app).
4. `mcp-publisher publish` and check `https://registry.modelcontextprotocol.io/v0/servers?search=io.github.qorechain`.
5. For each release, bump `version` (top level and per package) and publish again.

## Smithery (smithery.ai)

1. Copy `smithery/smithery.yaml` to the repository root on the release commit.
2. Sign in to smithery.ai with GitHub, choose "Add server", select `qorechain/qorechain-mcp`.
3. Check the scan lists the 14 tools; no secrets are needed.

## Glama (glama.ai/mcp/servers)

1. Copy `glama/glama.json` to the repository root (it names the maintainers who can claim the listing).
2. Glama indexes public GitHub MCP servers on its own; if the server is not listed, use "Add server" on glama.ai/mcp/servers with the repository URL.
3. Claim the listing with a maintainer's GitHub account; the container build Glama runs uses the Dockerfile in the repository root.

## Docker MCP Catalog (github.com/docker/mcp-registry)

1. Fork `docker/mcp-registry`, run `task create -- --category blockchain https://github.com/qorechain/qorechain-mcp` (Docker builds and signs the image from our Dockerfile), or pass `--image ghcr.io/qorechain/qorechain-mcp:<version>` to use ours.
2. Compare the generated `servers/qorechain/server.yaml` with the draft here (the container runs `stdio` for the catalog).
3. Test with `task catalog -- qorechain` and `docker mcp catalog import`, then open the pull request.

## mcp.so

1. Open https://mcp.so/submit, type "MCP Server", enter `https://github.com/qorechain/qorechain-mcp` and the name "QoreChain". Use the free submission (the paid option is not needed).

## Cline MCP Marketplace

1. Open an issue with the template at https://github.com/cline/mcp-marketplace/issues/new?template=mcp-server-submission.yml.
2. Fields: repository URL, a 400x400 PNG logo (the QoreChain icon), and why it is useful for Cline users.
3. Before submitting, check that Cline installs the server from the README alone.

## PulseMCP

PulseMCP has paused direct submissions and recommends the Official MCP Registry, which it plans to ingest. Publish there first; no separate step.

## awesome-mcp-servers (github.com/punkpeye/awesome-mcp-servers)

1. Fork, add one line under the finance/blockchain section in alphabetical order, with the list's legend icons for TypeScript, local service and cloud service between the link and the dash:
   `- [qorechain/qorechain-mcp](https://github.com/qorechain/qorechain-mcp) <icons> - Read QoreChain blocks, transactions, accounts and hybrid ML-DSA-87 signature status; simulate and prepare unsigned transfers.`
2. Open the pull request.
