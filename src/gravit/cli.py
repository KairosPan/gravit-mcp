"""gravit CLI: shell access for agents and humans. All output is JSON."""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any

from .gateway import Gateway
from .models import GravitError


def _out(obj: Any) -> None:
    json.dump(obj, sys.stdout, indent=2, ensure_ascii=False, default=str)
    sys.stdout.write("\n")


def _parse_args(pairs: list[str]) -> dict[str, Any]:
    """Accept key=value pairs or a single JSON object."""
    if len(pairs) == 1 and pairs[0].lstrip().startswith("{"):
        return json.loads(pairs[0])
    out: dict[str, Any] = {}
    for p in pairs:
        if "=" not in p:
            raise SystemExit(f"argument {p!r} must look like key=value")
        k, v = p.split("=", 1)
        try:
            out[k] = json.loads(v)
        except json.JSONDecodeError:
            out[k] = v
    # Ticker-like strings that parse as numbers (e.g. a CIK) are fine as ints; validator coerces.
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="gravit", description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)

    d = sub.add_parser("discover", help="search tools in natural language")
    d.add_argument("query", nargs="*")
    d.add_argument("--capability")
    d.add_argument("--limit", type=int, default=10)
    d.add_argument("--all", action="store_true", help="include tools missing API keys")

    sub.add_parser("capabilities", help="list capabilities")

    i = sub.add_parser("inspect", help="show a tool's schema and price")
    i.add_argument("tool_id")

    c = sub.add_parser("compare", help="compare providers for a capability")
    c.add_argument("capability")

    r = sub.add_parser("run", help="run a tool: gravit run yahoo.quote symbol=AAPL")
    r.add_argument("tool_id")
    r.add_argument("args", nargs="*")
    r.add_argument("--no-cache", action="store_true")

    ro = sub.add_parser("route", help="auto-pick a provider: gravit route equity.quote symbol=AAPL")
    ro.add_argument("capability")
    ro.add_argument("args", nargs="*")
    ro.add_argument("--prefer", default="cheapest", choices=["cheapest", "priciest"])

    rs = sub.add_parser("runs", help="list past runs, or show one: gravit runs [RUN_ID]")
    rs.add_argument("run_id", nargs="?")
    rs.add_argument("--limit", type=int, default=20)
    rs.add_argument("--tool")

    sub.add_parser("registry", help="print the full machine-readable tool catalogue")

    w = sub.add_parser("wallet", help="balance, history, limits, topup")
    w.add_argument("action", nargs="?", default="status", choices=["status", "history", "limits", "topup"])
    w.add_argument("--max-per-run", type=float)
    w.add_argument("--daily-limit", type=float)
    w.add_argument("--usd", type=float)

    s = sub.add_parser("serve", help="start the HTTP API")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8402)

    m = sub.add_parser("mcp", help="start the MCP server (stdio by default)")
    m.add_argument("--http", action="store_true", help="serve Streamable HTTP instead of stdio")
    m.add_argument("--port", type=int, default=8403)

    a = ap.parse_args(argv)

    if a.cmd == "serve":
        import uvicorn

        from .server import create_app

        uvicorn.run(create_app(), host=a.host, port=a.port)
        return 0
    if a.cmd == "mcp":
        from .mcp_server import build

        if a.http:
            build().run(transport="streamable-http", port=a.port)
        else:
            build().run()
        return 0

    gw = Gateway()
    try:
        if a.cmd == "discover":
            _out(gw.discover(" ".join(a.query), a.capability, a.limit, a.all))
        elif a.cmd == "capabilities":
            _out(gw.capabilities())
        elif a.cmd == "inspect":
            _out(gw.inspect(a.tool_id))
        elif a.cmd == "compare":
            _out(gw.compare(a.capability))
        elif a.cmd == "run":
            _out(gw.run(a.tool_id, _parse_args(a.args), use_cache=not a.no_cache))
        elif a.cmd == "route":
            _out(gw.route(a.capability, _parse_args(a.args), a.prefer))
        elif a.cmd == "runs":
            _out(gw.get_run(a.run_id) if a.run_id else gw.list_runs(a.limit, a.tool))
        elif a.cmd == "registry":
            _out(gw.registry_export())
        elif a.cmd == "wallet":
            if a.action == "history":
                _out({"entries": gw.wallet.history()})
            elif a.action == "limits":
                _out(gw.wallet.set_limits(a.max_per_run, a.daily_limit))
            elif a.action == "topup":
                if not a.usd:
                    raise SystemExit("--usd is required")
                _out(gw.wallet.topup(a.usd, note="cli topup"))
            else:
                _out(gw.wallet.status())
    except GravitError as e:
        _out(e.to_dict())
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
