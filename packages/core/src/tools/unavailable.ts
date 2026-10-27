// SPDX-License-Identifier: Apache-2.0
//
// Tools that agents ask for but the public chain endpoints cannot answer.
// They exist so the answer is explicit instead of a missing tool.

import { z } from "zod";
import { ToolError } from "../errors.js";
import { FAUCET_DOCS_URL, FAUCET_URL, NETWORKS } from "../networks.js";
import { defineTool, networkField, READ_ONLY } from "../tool.js";

export const getTokenHolders = defineTool({
  name: "get_token_holders",
  title: "Token holders (not available)",
  description:
    "Not available: listing the holders of a token needs an indexer, and the public QoreChain endpoints do not provide one. " +
    "Always returns NOT_AVAILABLE_ON_CHAIN. To read one account's balances use get_address_info; to browse, use the explorer " +
    "at https://explore.qore.network.",
  inputShape: {
    network: networkField,
    token: z.string().max(256).optional().describe("Denom or 0x token contract (ignored)."),
  },
  annotations: { ...READ_ONLY, openWorldHint: false, title: "Token holders (not available)" },
  handler: async () => {
    throw new ToolError(
      "NOT_AVAILABLE_ON_CHAIN",
      "Token holder lists need an indexer, and the public QoreChain endpoints do not provide one. Use get_address_info for a given address, or browse the explorer.",
      { explorer_url: NETWORKS.mainnet.explorer },
    );
  },
});

export const requestFaucet = defineTool({
  name: "request_faucet",
  title: "Testnet faucet (not available here)",
  description:
    "Not available through this server: testnet QOR comes from the faucet on the QoreChain dashboard, which needs the user to " +
    `sign in (${FAUCET_URL}). There is no mainnet faucet. Always returns NOT_AVAILABLE_ON_CHAIN with the faucet link.`,
  inputShape: {
    network: networkField,
    address: z.string().max(512).optional().describe("Address to fund (ignored)."),
  },
  annotations: { ...READ_ONLY, openWorldHint: false, title: "Testnet faucet (not available here)" },
  handler: async () => {
    throw new ToolError(
      "NOT_AVAILABLE_ON_CHAIN",
      `This server cannot request faucet funds. Testnet QOR comes from the faucet on the QoreChain dashboard after signing in: ${FAUCET_URL}. There is no mainnet faucet.`,
      { faucet_url: FAUCET_URL, docs_url: FAUCET_DOCS_URL },
    );
  },
});
