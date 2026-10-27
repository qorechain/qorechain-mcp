#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Check an account and a transaction with the qore CLI and jq.
# Usage: ./pq-check.sh <qor1-address> <tx-hash> [testnet|mainnet]
set -euo pipefail

addr="${1:?address}"
tx="${2:?transaction hash}"
net="${3:-testnet}"
qore() { npx -y @qorechain/qore-cli "$@" --network "$net" --json; }

qore account "$addr" | jq '{exists, balances: [.balances[] | {denom, amount, display}], pq_key_registered}'

qore pq status "$addr" | jq '.address_status | {registered, algorithm, key_type, possession_proven, evm_window: .evm_window.live}'

qore pq status "$tx" | jq '.transaction_status | {tier, has_exactly_one_pqc_layer, signer, verified: .verification.verified, reason: .verification.reason}'

# Unsigned transfer to self, then its fee (nothing is signed or sent).
qore prepare-transfer --from "$addr" --to "$addr" --amount 0.000001 > /tmp/qore-transfer.json
jq '{readable, warnings}' /tmp/qore-transfer.json
qore simulate /tmp/qore-transfer.json | jq '{ok, gas_used, suggested_gas_limit, refusal}'
