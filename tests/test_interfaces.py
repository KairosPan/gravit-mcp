import asyncio
import json

from fastapi.testclient import TestClient

from gravit.cli import _parse_args
from gravit.mcp_server import build
from gravit.server import create_app


def test_http_api(gw, monkeypatch):
    c = TestClient(create_app(gw))
    assert c.get("/v1/health").json()["ok"]
    assert c.get("/v1/discover", params={"q": "bitcoin"}).json()["results"][0]["id"] == "coingecko.price"
    r = c.post("/v1/tools/yahoo.quote/run", json={"args": {"symbol": "AAPL"}})
    assert r.status_code == 200 and r.json()["data"]["price"] == 200.0
    run_id = r.json()["run_id"]
    assert c.get(f"/v1/runs/{run_id}").json()["data"]["price"] == 200.0
    assert c.get("/v1/runs/run_nope").status_code == 404
    assert len(c.get("/v1/registry").json()["tools"]) >= 15
    assert c.post("/v1/tools/yahoo.quote/run", json={"args": {}}).status_code == 422
    assert c.get("/v1/tools/nope").status_code == 404
    c.post("/v1/wallet/limits", json={"max_per_run_usd": 0.0001})
    r = c.post("/v1/tools/sec.filings/run", json={"args": {"ticker": "AAPL"}})
    assert r.status_code == 402 and r.json()["error"] == "budget_exceeded"


def test_http_auth(gw, monkeypatch):
    monkeypatch.setenv("GRAVIT_API_KEY", "secret")
    c = TestClient(create_app(gw))
    assert c.get("/v1/wallet").status_code == 401
    assert c.get("/v1/wallet", headers={"Authorization": "Bearer secret"}).status_code == 200
    assert c.get("/v1/health").status_code == 200


def test_mcp_tools(gw):
    mcp = build(gw)

    async def go():
        names = {t.name for t in await mcp.list_tools()}
        assert {"discover_tools", "inspect_tool", "compare_tools", "run_tool", "route", "wallet", "get_run", "list_runs"} <= names
        out = await mcp.call_tool("run_tool", {"tool_id": "frankfurter.rate", "args": {"symbols": "CNY"}})
        payload = json.loads(out.content[0].text)
        assert payload["data"]["rates"]["CNY"] == 7.1
        err = await mcp.call_tool("run_tool", {"tool_id": "nope"})
        assert json.loads(err.content[0].text)["error"] == "tool_not_found"

    asyncio.run(go())


def test_cli_arg_parsing():
    assert _parse_args(["symbol=AAPL", "days=5"]) == {"symbol": "AAPL", "days": 5}
    assert _parse_args(['{"symbol": "AAPL"}']) == {"symbol": "AAPL"}
