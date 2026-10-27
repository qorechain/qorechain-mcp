# SPDX-License-Identifier: Apache-2.0
"""qorechain-mcp: MCP server with read access to QoreChain (stdio)."""

from __future__ import annotations

import argparse
import sys

from ._version import __version__


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="qorechain-mcp",
        description="MCP server with read access to QoreChain, over stdio. It never signs, holds keys or broadcasts.",
    )
    parser.add_argument("command", nargs="?", default="stdio", choices=["stdio"], help="transport (stdio)")
    parser.add_argument("--network", choices=["testnet", "mainnet"], default="testnet", help="network for calls that name none (default: testnet)")
    parser.add_argument("--version", action="version", version=__version__)
    args = parser.parse_args(argv)

    import anyio

    from .server import run_stdio

    try:
        anyio.run(run_stdio, args.network)
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
