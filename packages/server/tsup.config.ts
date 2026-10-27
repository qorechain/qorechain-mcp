// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  entry: { index: "src/index.ts", bin: "src/bin.ts" },
  format: ["esm"],
  dts: { entry: { index: "src/index.ts" }, resolve: [/^@qorechain\/mcp-core/] },
  tsconfig: "tsconfig.build.json",
  sourcemap: false,
  clean: true,
  target: "node20",
  platform: "node",
  splitting: true,
  // The core package is internal: bundle it, keep everything else external.
  noExternal: [/^@qorechain\/mcp-core/],
  define: { __PKG_VERSION__: JSON.stringify(pkg.version) },
});
