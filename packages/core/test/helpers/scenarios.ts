// SPDX-License-Identifier: Apache-2.0
//
// Recorded scenarios: one tool call each, against public chain data.

export interface Scenario {
  id: string;
  tool: string;
  input: Record<string, unknown>;
}

// Public testnet data: a hybrid-signed transfer from the testnet faucet
// account, an EVM-lane transaction and a failed transaction.
export const HYBRID_TX = "F642F59F2A2FEDA2B3A61A3CF49F8B5F792D65985027997004FEBB22A6F42152";
export const EVM_TX_HASH = "0xbe1fbd6830d7ddad8a13b26601e6227254c6f8dc7e7bd25ec7d332336e3e2a87";
// Block 11062267: native code 0, eth_getTransactionReceipt status 0x0.
export const REVERTED_EVM_TX = "0x485717e15ccb69cdb03d264774ad5db79459356c09c02484341a7f727fac83c7";
export const FAILED_TX = "EC5C56690AD2D00D1ABD0BAAB7884257CA990D037A2F2223419500E242CB0BA4";
export const MISSING_TX = "0000000000000000000000000000000000000000000000000000000000000000";
export const FAUCET_ACCOUNT = "qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08";
export const FAUCET_ACCOUNT_HEX = "0xF1E70C24817E00aee286f7275e14e61cABD20741";
export const RECIPIENT = "qor15erfwy90xguwulf43tuhhms2drwu7un6c977nw";
export const EVM_SENDER = "0x9858effd232b4033e47d90003d41ec34ecaeda94";
export const BLOCK_WITH_TX = "8972405";

export const SCENARIOS: Scenario[] = [
  { id: "chain-info-testnet", tool: "get_chain_info", input: { network: "testnet" } },
  { id: "chain-info-mainnet", tool: "get_chain_info", input: { network: "mainnet" } },
  { id: "block-testnet", tool: "get_block", input: { network: "testnet", height: BLOCK_WITH_TX } },
  { id: "block-latest-mainnet", tool: "get_block", input: { network: "mainnet" } },
  { id: "block-pruned-testnet", tool: "get_block", input: { network: "testnet", height: "5" } },
  { id: "tx-hybrid", tool: "get_transaction", input: { network: "testnet", hash: HYBRID_TX } },
  { id: "tx-evm", tool: "get_transaction", input: { network: "testnet", hash: EVM_TX_HASH } },
  { id: "tx-evm-reverted", tool: "get_transaction", input: { network: "testnet", hash: REVERTED_EVM_TX } },
  { id: "tx-failed", tool: "get_transaction", input: { network: "testnet", hash: FAILED_TX } },
  { id: "tx-missing", tool: "get_transaction", input: { network: "testnet", hash: MISSING_TX } },
  { id: "address-bech32", tool: "get_address_info", input: { network: "testnet", address: FAUCET_ACCOUNT } },
  { id: "address-hex-contract", tool: "get_address_info", input: { network: "testnet", address: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" } },
  { id: "pq-address", tool: "get_pq_status", input: { network: "testnet", target: FAUCET_ACCOUNT } },
  { id: "pq-tx-hybrid", tool: "get_pq_status", input: { network: "testnet", target: HYBRID_TX } },
  { id: "pq-tx-evm", tool: "get_pq_status", input: { network: "testnet", target: EVM_TX_HASH } },
  { id: "validators-mainnet", tool: "get_validators", input: { network: "mainnet", limit: 5 } },
  { id: "staking-tiers-mainnet", tool: "get_staking_tiers", input: { network: "mainnet", holder: FAUCET_ACCOUNT } },
  { id: "search-height", tool: "search", input: { network: "testnet", query: BLOCK_WITH_TX } },
  { id: "search-hash", tool: "search", input: { network: "testnet", query: HYBRID_TX } },
  { id: "search-address", tool: "search", input: { network: "testnet", query: FAUCET_ACCOUNT_HEX } },
  { id: "read-contract-precompile", tool: "read_contract", input: { network: "testnet", to: "0x0000000000000000000000000000000000000A02", function: "pqcKeyStatus(address)", args: [EVM_SENDER], returns: ["bool", "uint8", "bytes"] } },
  { id: "estimate-fee-transfer", tool: "estimate_fee", input: { network: "testnet", transfer: { from: FAUCET_ACCOUNT, to: RECIPIENT, amount: "1.5" } } },
  { id: "prepare-transfer", tool: "prepare_transfer", input: { network: "testnet", from: FAUCET_ACCOUNT, to: RECIPIENT, amount: "1.5", memo: "test" } },
  { id: "prepare-transfer-mainnet-insufficient", tool: "prepare_transfer", input: { network: "mainnet", from: "qor1tuvretves20x6uaun0kylnkpfgdz3swe7vssqt", to: RECIPIENT, amount: "1000000" } },
];

/** Scenario whose input depends on another scenario's output (filled at record time). */
export const SIMULATE_SCENARIO_ID = "simulate-prepared";
