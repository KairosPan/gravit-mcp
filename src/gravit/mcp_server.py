"""MCP server. Run with `gravit mcp` (stdio) or `gravit mcp --http`."""

from __future__ import annotations

from typing import Any

from mcp.server.mcpserver import MCPServer

from .gateway import Gateway
from .models import GravitError

INSTRUCTIONS = """Gravit gives you financial data through one wallet.
Workflow: discover_tools(query) -> inspect_tool(tool_id) -> (optional) compare_tools(capability)
-> run_tool(tool_id, args). Or call route(capability, args) to auto-pick the cheapest working
provider. Every paid run is charged to the wallet; check wallet() before large batches.
Repeated identical calls within 30s are free (cached), and get_run(run_id) re-reads any past
result for free. Errors come back as
{"error": code, "message": ...}; on budget_exceeded ask the user to raise limits."""


def build(gateway: Gateway | None = None) -> MCPServer:
    gw = gateway or Gateway()
    mcp = MCPServer("gravit", instructions=INSTRUCTIONS)

    def safe(fn, *a, **k) -> dict[str, Any]:
        try:
            return fn(*a, **k)
        except GravitError as e:
            return e.to_dict()

    @mcp.tool()
    def discover_tools(query: str = "", capability: str | None = None, limit: int = 10) -> dict[str, Any]:
        """Search finance tools by natural language (e.g. "apple stock price", "10-K filings",
        "USD to CNY", "bitcoin", "US inflation"). Returns ranked tool ids with prices."""
        return safe(gw.discover, query, capability, limit)

    @mcp.tool()
    def list_capabilities() -> dict[str, Any]:
        """List every capability (equity.quote, fx.rate, filings.list, ...) and the tools offering it."""
        return gw.capabilities()

    @mcp.tool()
    def inspect_tool(tool_id: str) -> dict[str, Any]:
        """Show a tool's parameter schema, price, coverage, freshness and alternatives."""
        return safe(gw.inspect, tool_id)

    @mcp.tool()
    def compare_tools(capability: str) -> dict[str, Any]:
        """Compare all providers for one capability by price, freshness and coverage."""
        return safe(gw.compare, capability)

    @mcp.tool()
    def run_tool(tool_id: str, args: dict[str, Any] | None = None) -> dict[str, Any]:
        """Execute a tool. Charged to the wallet on success. Example:
        run_tool("yahoo.quote", {"symbol": "AAPL"})."""
        return safe(gw.run, tool_id, args or {})

    @mcp.tool()
    def route(capability: str, args: dict[str, Any] | None = None, prefer: str = "cheapest") -> dict[str, Any]:
        """Run the best available provider for a capability, with automatic fallback.
        prefer: "cheapest" (default) or "priciest" (usually fresher data)."""
        return safe(gw.route, capability, args or {}, prefer)

    @mcp.tool()
    def get_run(run_id: str) -> dict[str, Any]:
        """Fetch a past run (args, status, cost, full result) by run_id, so you can re-read
        data without paying again."""
        return safe(gw.get_run, run_id)

    @mcp.tool()
    def list_runs(limit: int = 20, tool_id: str | None = None) -> dict[str, Any]:
        """List recent runs (without result payloads)."""
        return gw.list_runs(limit, tool_id)

    @mcp.tool()
    def wallet() -> dict[str, Any]:
        """Current balance, today's spend and the spend limits."""
        return gw.wallet.status()

    @mcp.tool()
    def wallet_history(limit: int = 20) -> dict[str, Any]:
        """Recent charges and top-ups (an audit trail of what you spent and why)."""
        return {"entries": gw.wallet.history(limit)}

    return mcp
