# Security

## What the server never does

- **Never signs.** There is no signing code path. `prepare_transfer` returns an unsigned SignDoc that the account owner signs in their own wallet.
- **Never holds or accepts keys.** Any input that looks like a recovery phrase or a raw private key is refused with `INVALID_INPUT` before anything is sent anywhere, and the error tells the user to treat the secret as exposed. A recovery phrase is 12 or more BIP-39 words with at most two other words between neighbours, or 12 to 24 BIP-39 words that carry a valid phrase checksum; outside a memo, any field with 12 or more BIP-39 words is refused. A private key is 32 bytes of hex anywhere in a value (with `0x` or `0X` or none, also inside a sentence or next to punctuation); a value that is exactly one 32-byte hash is accepted only in a hash field (`hash`, `target`, `query`, `read_contract` arguments). A `memo` is also refused when it holds a hex or base64 run of 32 bytes or more, or when 12 or more of its words, and at least half of them, are BIP-39 words.
- **Never broadcasts.** No tool submits a transaction.
- **Never changes EVM state.** `read_contract` uses `eth_call` only; there is no way to send a transaction through it.
- **Never forwards upstream text.** Every response is built field by field from the chain's answer. Error messages are written by the server; upstream error bodies, stack traces and library messages never reach the client. Unexpected failures become `INTERNAL_ERROR` with a generic message.
- **Never logs inputs.** HTTP logs carry the method, tool name, status and latency only.
- **Never stores API keys in plain text.** Only SHA-256 hashes are configured and kept in memory.

## What it does

- Reads public data from the QoreChain endpoints listed in the [README](../README.md), one request per upstream call, with a 10 s timeout, a 4 MiB response limit and no retries.
- Verifies hybrid ML-DSA-87 (FIPS 204) layers locally with [QoreSign](https://github.com/qorechain/qoresign) against the key registered on chain.
- In HTTP mode: optional API keys, per-key and per-IP rate limits (in memory, per instance), CORS closed by default, 512 KiB request limit.

## Notes for agent builders

- Testnet is the default network. Mainnet must be named explicitly, and `prepare_transfer` adds a warning for mainnet transfers.
- A memo is public and permanent; never put secrets in it.
- `get_pq_status` checks a layer against the key registered **now**; after a key rotation, older transactions no longer match.
- Rate limits of the public chain endpoints are not documented; the server applies its own.

## Reporting

See [SECURITY.md](../SECURITY.md): email security@qore.network, never a public issue.
