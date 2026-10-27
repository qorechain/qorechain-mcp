#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
//
// Bundle the AWS Lambda functions used by deploy/aws/template.yaml:
//   deploy/aws/build/server/index.mjs       the MCP server (createLambdaHandler)
//   deploy/aws/build/authorizer/index.mjs   the API Gateway REQUEST authorizer
//
// One self-contained ES module per function, for Node 22 on arm64 or x86_64.
// No source maps. The script fails when a bundle contains a source map
// reference or a local file system path.
//
//   pnpm install --frozen-lockfile
//   node scripts/build-lambda.mjs

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outRoot = join(root, "deploy", "aws", "build");
const pkg = JSON.parse(readFileSync(join(root, "packages", "server", "package.json"), "utf8"));

const functions = [
  { name: "server", entry: join(root, "deploy", "aws", "src", "handler.mjs") },
  { name: "authorizer", entry: join(root, "deploy", "aws", "src", "authorizer.mjs") },
];

// Patterns that must never appear in a published bundle.
const forbidden = [
  { what: "source map reference", re: /sourceMappingURL/ },
  { what: "local path", re: /\/Users\/|\/home\/[a-z]|[A-Za-z]:\\\\Users\\\\|\/private\/var\/|\/tmp\/[A-Za-z0-9]/ },
  { what: "repository path", re: new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) },
];

rmSync(outRoot, { recursive: true, force: true });

for (const fn of functions) {
  const outdir = join(outRoot, fn.name);
  mkdirSync(outdir, { recursive: true });
  const outfile = join(outdir, "index.mjs");
  await build({
    entryPoints: [fn.entry],
    outfile,
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    minify: true,
    sourcemap: false,
    legalComments: "eof",
    charset: "utf8",
    absWorkingDir: root,
    define: { __PKG_VERSION__: JSON.stringify(pkg.version) },
    // Some dependencies call require() on Node built-ins; give the ES module one.
    banner: { js: 'import { createRequire as __qcCreateRequire } from "node:module"; const require = __qcCreateRequire(import.meta.url);' },
    logLevel: "warning",
  });

  const text = readFileSync(outfile, "utf8");
  for (const f of forbidden) {
    const m = f.re.exec(text);
    if (m) {
      console.error(`build-lambda: ${fn.name} bundle contains a ${f.what} near offset ${m.index}`);
      process.exit(1);
    }
  }
  const sha = createHash("sha256").update(text).digest("hex");
  const kib = (statSync(outfile).size / 1024).toFixed(0);
  console.log(`${fn.name.padEnd(10)} deploy/aws/build/${fn.name}/index.mjs  ${kib} KiB  sha256 ${sha}`);
}
console.log(`@qorechain/mcp ${pkg.version} bundled for AWS Lambda (Node 22).`);
