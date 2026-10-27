// SPDX-License-Identifier: Apache-2.0

declare const __PKG_VERSION__: string | undefined;

/** Package version, set at build time. */
export const VERSION: string = typeof __PKG_VERSION__ === "string" ? __PKG_VERSION__ : "0.0.0-dev";
