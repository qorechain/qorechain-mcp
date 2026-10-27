// SPDX-License-Identifier: Apache-2.0
//
// Public QoreChain endpoints. Every tool reads one of these two networks.

export type NetworkName = "mainnet" | "testnet";

export const NETWORK_NAMES: readonly NetworkName[] = ["mainnet", "testnet"];

export interface NetworkConfig {
  name: NetworkName;
  /** Native chain id. */
  chainId: string;
  /** EVM chain id (EIP-155). */
  evmChainId: number;
  /** REST gateway. */
  rest: string;
  /** Consensus RPC. */
  rpc: string;
  /** EVM JSON-RPC. */
  evm: string;
  /** Block explorer. */
  explorer: string;
}

export const NETWORKS: Readonly<Record<NetworkName, NetworkConfig>> = {
  mainnet: {
    name: "mainnet",
    chainId: "qorechain-vladi",
    evmChainId: 9801,
    rest: "https://api.qore.host",
    rpc: "https://rpc.qore.host",
    evm: "https://evm.qore.host",
    explorer: "https://explore.qore.network",
  },
  testnet: {
    name: "testnet",
    chainId: "qorechain-diana",
    evmChainId: 9800,
    rest: "https://api-testnet.qore.host",
    rpc: "https://rpc-testnet.qore.host",
    evm: "https://evm-testnet.qore.host",
    explorer: "https://explore.qore.network",
  },
};

/** Native denomination and its display unit (1 QOR = 10^6 uqor). */
export const BASE_DENOM = "uqor";
export const DISPLAY_DENOM = "QOR";
export const DISPLAY_EXPONENT = 6;

/** Testnet faucet (QoreChain dashboard, sign-in required). There is no mainnet faucet. */
export const FAUCET_URL = "https://dashboard.qorechain.io/faucet";
export const FAUCET_DOCS_URL = "https://docs.qorechain.io/dashboard/faucet";

/** EVM precompiles for hybrid ML-DSA-87 checks. Active on testnet only at the time of writing. */
export const PQC_PRECOMPILES = {
  verify: "0x0000000000000000000000000000000000000A01",
  keyStatus: "0x0000000000000000000000000000000000000A02",
} as const;

export function resolveNetwork(
  name: NetworkName | undefined,
  fallback: NetworkName,
  overrides?: Partial<Record<NetworkName, Partial<Omit<NetworkConfig, "name">>>>,
): NetworkConfig {
  const n = name ?? fallback;
  return { ...NETWORKS[n], ...(overrides?.[n] ?? {}), name: n };
}

// The explorer keeps the selected network in its own switcher (mainnet by
// default); the links below do not carry it.
export function explorerTxUrl(net: NetworkConfig, hash: string): string {
  return `${net.explorer}/tx/${hash}`;
}

export function explorerBlockUrl(net: NetworkConfig, height: string): string {
  return `${net.explorer}/block/${height}`;
}

export function explorerAddressUrl(net: NetworkConfig, address: string): string {
  return `${net.explorer}/address/${address}`;
}
