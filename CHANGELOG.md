# Changelog

All notable changes to the packages in this repository. Each package is versioned independently with changesets.

## 0.1.3 (2026-12-24)

`@qorechain/mcp`, `@qorechain/qore-cli`, the Python package `qorechain-mcp` and the container image.

- Refusal texts for chain v3.3.0: `pqc` code 8 (classical-only transaction from an account without an ML-DSA-87 key), 20 (hybrid signature required) and 231 (proof of possession missing or invalid; proving a key that is already proven also fails with 231, inside a block, so the fee is charged). Logs that carry only the chain's wording are recognised too.
- The TypeScript packages use QoreSign 0.3.2 (was 0.1.0). `get_pq_status` checks an ML-DSA-87 layer with the same key rules as the network, and a simulation answer with no gas figure is reported as `UPSTREAM_UNAVAILABLE` instead of showing zero gas.

## 0.1.2 (2026-12-17)

`@qorechain/mcp`, `@qorechain/qore-cli`, the Python package `qorechain-mcp` and the container image.

- The input guard that refuses recovery phrases and private keys now also finds a 32-byte hex key with an uppercase `0X`, inside a sentence or next to punctuation, and a recovery phrase with other words mixed in between its words (or any 12 to 24 wordlist words that carry a valid phrase checksum). A `memo` is also refused when it holds a long hex or base64 run or is mostly wordlist words. Ordinary memos, addresses and transaction hashes are unchanged.

## 0.1.1 (2026-11-16)

`@qorechain/mcp`, `@qorechain/qore-cli`, the Python package `qorechain-mcp` and the container image.

- `get_transaction` (and `qore tx get`) reports `success: false` when a
  linked-key execution (`MsgExecuteCosmos` / `MsgExecuteEVM`) inside a
  successful transaction was refused, with the chain's reason in `failure` and
  a new `execution_failures` list. From chain v3.2.8 such a refusal consumes
  the nonce and shows only as an `abstractaccount_execution_failed` event.

## 0.1.0 (2026-10-27)

First release of `@qorechain/mcp`, `@qorechain/qore-cli`, the Python package `qorechain-mcp` and the container image `ghcr.io/qorechain/qorechain-mcp`.

- Tools: `get_chain_info`, `get_block`, `get_transaction`, `get_address_info`, `get_pq_status`, `get_validators`, `get_staking_tiers`, `search`, `read_contract` (eth_call only), `estimate_fee`, `simulate_tx`, `prepare_transfer` (unsigned), plus `get_token_holders` and `request_faucet`, which answer `NOT_AVAILABLE_ON_CHAIN`.
- Mainnet and testnet; testnet is the default.
- `get_pq_status` checks that a transaction body carries exactly one hybrid ML-DSA-87 layer and verifies it locally against the signer's registered key (sign-bytes v1 or v2).
- Stable error codes; input that looks like a recovery phrase or private key is refused.
- stdio and Streamable HTTP (stateless, JSON responses) with optional API keys (SHA-256 hashes), per-key and per-IP rate limits, closed CORS; Fetch API, AWS Lambda and Node handlers.
- `qore` CLI with `--json` output identical to the tool output.
- Agent skills, tool reference, self-hosting and security docs, registry manifests.
- AWS deployment (`deploy/aws`): SAM template for Lambda behind API Gateway with usage plans, an anonymous tier, custom domain, alarms and optional WAF; `scripts/build-lambda.mjs` bundles the functions; `keys.sh` issues and revokes keys.
