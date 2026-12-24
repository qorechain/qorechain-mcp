# SPDX-License-Identifier: Apache-2.0
#
# QoreChain MCP server, Streamable HTTP on :8787 (POST /mcp, GET /healthz).
#   docker build -t qorechain-mcp .
#   docker run --rm -p 8787:8787 qorechain-mcp
#   docker run -i --rm qorechain-mcp stdio            # stdio transport instead
# Extra flags go after "serve", e.g. --api-keys-file /keys.txt --rate-limit 120.

ARG NODE_IMAGE=node:22.23.3-alpine3.24@sha256:0a7108bf6c7bf5de370ffb1a3ed6be93d405b43ff159f681a8d18c0e2bc2e402

FROM ${NODE_IMAGE} AS build
WORKDIR /src
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/server/package.json packages/server/
RUN pnpm install --frozen-lockfile --filter "@qorechain/mcp..." --filter qorechain-mcp-monorepo
COPY packages/core packages/core
COPY packages/server packages/server
RUN pnpm --filter @qorechain/mcp build \
 && pnpm --filter @qorechain/mcp deploy --prod /out \
 && rm -rf /out/src /out/test /out/tsconfig*.json /out/tsup.config.ts /out/vitest.config.ts

FROM ${NODE_IMAGE}
ARG VERSION=0.1.3
LABEL org.opencontainers.image.title="qorechain-mcp" \
      org.opencontainers.image.description="MCP server with read access to QoreChain" \
      org.opencontainers.image.source="https://github.com/qorechain/qorechain-mcp" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.vendor="QoreChain Association" \
      org.opencontainers.image.version="${VERSION}" \
      io.modelcontextprotocol.server.name="io.github.qorechain/qorechain-mcp"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out /app
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8787/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "/app/dist/bin.js"]
CMD ["serve", "--host", "0.0.0.0", "--port", "8787"]
