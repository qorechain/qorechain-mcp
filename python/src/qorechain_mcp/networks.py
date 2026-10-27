# SPDX-License-Identifier: Apache-2.0
"""Public QoreChain endpoints."""

from __future__ import annotations

from dataclasses import dataclass, replace

NETWORK_NAMES = ("mainnet", "testnet")


@dataclass(frozen=True)
class Network:
    name: str
    chain_id: str
    evm_chain_id: int
    rest: str
    rpc: str
    evm: str
    explorer: str


NETWORKS = {
    "mainnet": Network("mainnet", "qorechain-vladi", 9801, "https://api.qore.host", "https://rpc.qore.host", "https://evm.qore.host", "https://explore.qore.network"),
    "testnet": Network(
        "testnet",
        "qorechain-diana",
        9800,
        "https://api-testnet.qore.host",
        "https://rpc-testnet.qore.host",
        "https://evm-testnet.qore.host",
        "https://explore.qore.network",
    ),
}

BASE_DENOM = "uqor"
DISPLAY_DENOM = "QOR"
DISPLAY_EXPONENT = 6
FAUCET_URL = "https://dashboard.qorechain.io/faucet"
FAUCET_DOCS_URL = "https://docs.qorechain.io/dashboard/faucet"
PQC_PRECOMPILE_VERIFY = "0x0000000000000000000000000000000000000A01"
PQC_PRECOMPILE_KEY_STATUS = "0x0000000000000000000000000000000000000A02"


def resolve_network(name: str | None, fallback: str, overrides: dict[str, dict[str, object]] | None = None) -> Network:
    n = name or fallback
    net = NETWORKS[n]
    if overrides and n in overrides:
        net = replace(net, **overrides[n])  # type: ignore[arg-type]
    return net


def explorer_tx_url(net: Network, h: str) -> str:
    return f"{net.explorer}/tx/{h}"


def explorer_block_url(net: Network, height: str) -> str:
    return f"{net.explorer}/block/{height}"


def explorer_address_url(net: Network, address: str) -> str:
    return f"{net.explorer}/address/{address}"
