#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

import { run } from "./cli.js";

run(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    process.stderr.write("qore: fatal error\n");
    process.exitCode = 1;
  },
);
