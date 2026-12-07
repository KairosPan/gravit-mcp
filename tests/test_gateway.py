import pytest

from gravit.models import BudgetExceeded, InsufficientFunds, InvalidArguments, ToolNotFound


def ids(res):
    return [r["id"] for r in res["results"]]


def test_discover_natural_language(gw):
    assert ids(gw.discover("apple stock price"))[0].endswith(".quote")
    assert "sec.filings" in ids(gw.discover("latest 10-K filing"))
    assert ids(gw.discover("USD to CNY exchange rate"))[0] == "frankfurter.rate"
    assert ids(gw.discover("bitcoin price"))[0] == "coingecko.price"
    assert "fred.series" in ids(gw.discover("US inflation CPI"))
    assert "sec.fundamentals" in ids(gw.discover("revenue and earnings"))


def test_unavailable_tools_hidden(gw, monkeypatch):
    monkeypatch.delenv("FRED_API_KEY")
    assert "fred.series" not in ids(gw.discover("inflation"))
    assert "fred.series" in ids(gw.discover("inflation", include_unavailable=True))


def test_inspect_and_compare(gw):
    spec = gw.inspect("yahoo.quote")
    assert spec["params"]["required"] == ["symbol"]
    assert set(spec["alternatives"]) == {"demo.quote", "stooq.quote"}
    prices = [o["price_usd"] for o in gw.compare("equity.quote")["options"]]
    assert prices == sorted(prices)
    with pytest.raises(ToolNotFound):
        gw.inspect("nope.nope")


def test_run_charges_wallet_and_caches(gw):
    before = gw.wallet.status()["balance_usd"]
    r = gw.run("yahoo.quote", {"symbol": "AAPL"})
    assert r["data"]["price"] == 200.0
    assert r["data"]["change_pct"] == pytest.approx(5.263, abs=1e-3)
    assert r["cost_usd"] == 0.002 and r["run_id"].startswith("run_")
    assert gw.wallet.status()["balance_usd"] == pytest.approx(before - 0.002)
    again = gw.run("yahoo.quote", {"symbol": "AAPL"})
    assert again["cached"] and again["cost_usd"] == 0
    assert gw.wallet.status()["balance_usd"] == pytest.approx(before - 0.002)


def test_failed_run_is_not_charged(gw):
    before = gw.wallet.status()["balance_usd"]
    with pytest.raises(InvalidArguments):
        gw.run("yahoo.quote", {})
    with pytest.raises(InvalidArguments):
        gw.run("yahoo.history", {"symbol": "AAPL", "range": "forever"})
    assert gw.wallet.status()["balance_usd"] == before


def test_budget_controls(gw):
    gw.wallet.set_limits(max_per_run_usd=0.001)
    with pytest.raises(BudgetExceeded):
        gw.run("sec.fundamentals", {"ticker": "AAPL"})
    gw.wallet.set_limits(max_per_run_usd=1, daily_limit_usd=0.003)
    gw.run("frankfurter.rate", {"symbols": "CNY"})
    gw.run("yahoo.quote", {"symbol": "AAPL"})
    with pytest.raises(BudgetExceeded):
        gw.run("coingecko.price", {"coins": "BTC"})


def test_insufficient_funds(tmp_path, client):
    from gravit import Gateway
    from gravit.providers import Yahoo
    from gravit.wallet import Wallet

    gw = Gateway(providers=[Yahoo(client)], wallet=Wallet(tmp_path / "x.db", initial_credit_usd=0))
    with pytest.raises(InsufficientFunds):
        gw.run("yahoo.quote", {"symbol": "AAPL"})


def test_route_prefers_cheapest_real_provider(gw):
    r = gw.route("equity.quote", {"symbol": "AAPL"})
    assert r["tool_id"] == "stooq.quote" and r["data"]["price"] == 199.5


def test_route_falls_back(gw, monkeypatch):
    from gravit.models import UpstreamError

    stooq = gw.registry.providers["stooq"]

    def boom(**_):
        raise UpstreamError("down")

    monkeypatch.setitem(stooq._handlers, "stooq.quote", boom)
    r = gw.route("equity.quote", {"symbol": "AAPL"})
    assert r["tool_id"] == "yahoo.quote"
    assert r["attempts"][0]["tool_id"] == "stooq.quote"


def test_providers_parse(gw):
    h = gw.run("yahoo.history", {"symbol": "AAPL"})["data"]
    assert len(h["bars"]) == 1  # null close dropped
    f = gw.run("sec.filings", {"ticker": "aapl", "form": "10-K"})["data"]
    assert f["filings"][0]["url"].endswith("/320193/000032019326000002/b.htm")
    fu = gw.run("sec.fundamentals", {"ticker": "AAPL"})["data"]
    assert fu["annual"][0] == {"year": 2026, "fiscal_year_end": "2026-09-27", "revenue": 400, "total_assets": 350}
    assert fu["annual"][1]["revenue"] == 390
    assert gw.run("fred.series", {"series_id": "cpiaucsl"})["data"]["observations"][1]["value"] is None
    assert gw.run("coingecko.price", {"coins": "BTC"})["data"]["prices"]["bitcoin"]["price"] == 100000
    assert gw.run("demo.history", {"symbol": "X", "days": 5})["data"]["bars"].__len__() == 5


def test_history_is_audited(gw):
    gw.run("yahoo.quote", {"symbol": "AAPL"})
    entries = gw.wallet.history()
    assert entries[0]["kind"] == "charge" and entries[0]["tool_id"] == "yahoo.quote"
    assert entries[0]["meta"]["args"] == {"symbol": "AAPL"}
