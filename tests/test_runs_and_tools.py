import pytest

from gravit.models import InvalidArguments, RunNotFound


def test_runs_are_recorded_and_retrievable(gw):
    r = gw.run("yahoo.quote", {"symbol": "AAPL"})
    run = gw.get_run(r["run_id"])
    assert run["status"] == "succeeded" and run["cost_usd"] == 0.002
    assert run["data"]["price"] == 200.0 and run["args"] == {"symbol": "AAPL"}
    cached = gw.run("yahoo.quote", {"symbol": "AAPL"})
    assert gw.get_run(cached["run_id"])["status"] == "cached"
    with pytest.raises(InvalidArguments) as e:
        gw.run("yahoo.quote", {})
    failed = gw.get_run(e.value.details["run_id"])
    assert failed["status"] == "failed" and failed["cost_usd"] == 0
    assert failed["error"]["error"] == "invalid_arguments"
    listed = gw.list_runs()["runs"]
    assert [x["status"] for x in listed] == ["failed", "cached", "succeeded"]
    assert "data" not in listed[0]
    with pytest.raises(RunNotFound):
        gw.get_run("run_missing")


def test_registry_export(gw):
    reg = gw.registry_export()
    ids = [t["id"] for t in reg["tools"]]
    assert ids == sorted(ids) and "sec.profile" in ids
    assert all("params" in t and "price_usd" in t for t in reg["tools"])


def test_symbol_search_news_profile(gw):
    assert gw.discover("find ticker for Tencent")["results"][0]["id"] == "yahoo.search"
    assert gw.discover("latest news headlines")["results"][0]["id"] == "yahoo.news"
    m = gw.run("yahoo.search", {"query": "Tencent"})["data"]["matches"][0]
    assert m["symbol"] == "0700.HK" and m["exchange"] == "HKSE"
    n = gw.run("yahoo.news", {"query": "Tencent"})["data"]["articles"][0]
    assert n["publisher"] == "Reuters" and n["tickers"] == ["0700.HK"]
    p = gw.run("sec.profile", {"ticker": "AAPL"})["data"]
    assert p["industry"] == "Electronic Computers"
    assert p["business_address"] == "One Apple Park Way, Cupertino, CA"
    assert p["former_names"] == ["APPLE COMPUTER INC"]
