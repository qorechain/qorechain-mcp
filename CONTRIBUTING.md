# Contributing

Thanks for helping. Issues and pull requests are welcome.

## Setup

Node.js 20 or 22 and pnpm 9.12.0.

```bash
pnpm install
pnpm build && pnpm lint && pnpm typecheck && pnpm test
```

Python package: see [python/README.md](python/README.md) (`pip install -e "python[dev]" && pytest python`).

## Layout

| Path | Contents |
|---|---|
| `packages/core` | the tools as pure functions (internal, bundled into the server and the CLI) |
| `packages/server` | `@qorechain/mcp` |
| `packages/cli` | `@qorechain/qore-cli` |
| `python` | the Python server (`qorechain-mcp` on PyPI) |
| `spec/tools.json` | tool schemas generated from the server; the Python server uses the same file |
| `skills`, `docs`, `examples`, `registry` | content |

## Rules for changes

- A tool's output is built field by field from the chain's answer; never forward an upstream JSON body or error text.
- Tools stay read-only. Nothing may sign, hold keys or broadcast.
- New error situations use the existing stable codes.
- Changing a tool's schema or description: run `pnpm build && node scripts/gen-tools-spec.mjs` and commit `spec/tools.json`, `python/src/qorechain_mcp/tools.json` and `docs/tools.md`. CI fails when they are stale.
- Changing a tool's output: update the golden files with `QORE_UPDATE_GOLDEN=1 pnpm --filter @qorechain/mcp-core test`; the Python tests compare against the same files.
- New upstream calls need recorded fixtures: add a scenario to `packages/core/test/helpers/scenarios.ts` and run `node scripts/record-fixtures.mjs`. Fixtures hold public chain data only.
- Add a changeset (`pnpm changeset`) for every change to a published package.
- Every source file starts with `// SPDX-License-Identifier: Apache-2.0` (or `#` in Python).
- Dependencies are pinned to exact versions that have been public for at least 14 days, under MIT, Apache-2.0, BSD or ISC licenses.

## Live tests

`QORE_LIVE_TEST=1 pnpm --filter @qorechain/mcp-core test` runs every tool against testnet and the read tools against mainnet.

By contributing you agree that your contributions are licensed under Apache-2.0.
