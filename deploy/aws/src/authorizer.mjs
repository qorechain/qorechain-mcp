// SPDX-License-Identifier: Apache-2.0
//
// API Gateway REQUEST authorizer for the QoreChain MCP server. Bundled by
// scripts/build-lambda.mjs into deploy/aws/build/authorizer/index.mjs.
//
// The REST API uses the AUTHORIZER API key source: this function tells API
// Gateway which API key (and so which usage plan, with its throttle and quota)
// a request counts against. It never sees a stored key:
//
//   Authorization: Bearer <key>   the usage key is SHA-256(<key>) in hex. API
//                                 keys in API Gateway are created with that
//                                 hash as their value (deploy/aws/keys.sh), so
//                                 plaintext keys are stored nowhere. An unknown
//                                 hash is refused by API Gateway (HTTP 401).
//   no Authorization header       the anonymous usage key (ANONYMOUS_USAGE_KEY),
//                                 when the anonymous tier is enabled; else 401.
//   anything else                 401.
//
// Nothing is logged: not the header, not the hash.

import { createHash } from "node:crypto";

const ANONYMOUS_USAGE_KEY = (process.env.ANONYMOUS_USAGE_KEY ?? "").trim();
const BEARER = /^Bearer\s+(\S{1,512})\s*$/i;

function header(event, name) {
  for (const [k, v] of Object.entries(event.headers ?? {})) {
    if (k.toLowerCase() === name && typeof v === "string") return v;
  }
  return undefined;
}

function allow(principalId, usageIdentifierKey, methodArn) {
  return {
    principalId,
    usageIdentifierKey,
    policyDocument: {
      Version: "2012-10-17",
      Statement: [{ Action: "execute-api:Invoke", Effect: "Allow", Resource: methodArn }],
    },
  };
}

export async function handler(event) {
  const auth = header(event, "authorization");
  if (auth === undefined || auth.trim() === "") {
    if (ANONYMOUS_USAGE_KEY) return allow("anonymous", ANONYMOUS_USAGE_KEY, event.methodArn);
    throw new Error("Unauthorized");
  }
  const m = BEARER.exec(auth);
  if (!m) throw new Error("Unauthorized");
  const hash = createHash("sha256").update(m[1], "utf8").digest("hex");
  return allow("key", hash, event.methodArn);
}
