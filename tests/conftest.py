import json

import httpx
import pytest

from gravit import Gateway
from gravit.providers import default_providers
from gravit.wallet import Wallet


def fake_upstream(request: httpx.Request) -> httpx.Response:
    url = str(request.url)
    host = request.url.host
    if host == "query1.finance.yahoo.com" and "/chart/" in url:
        meta = {
            "symbol": "AAPL",
            "longName": "Apple Inc.",
            "regularMarketPrice": 200.0,
            "chartPreviousClose": 190.0,
            "currency": "USD",
            "regularMarketTime": 1765000000,
        }
        return httpx.Response(200, json={"chart": {"result": [{
            "meta": meta,
            "timestamp": [1765000000, 1765086400],
            "indicators": {"quote": [{"open": [1, 2], "high": [2, 3], "low": [0.5, 1.5], "close": [1.5, None], "volume": [10, 20]}]},
        }], "error": None}})
    if host == "query1.finance.yahoo.com" and "/search" in url:
        return httpx.Response(200, json={
            "quotes": [{"symbol": "0700.HK", "longname": "Tencent Holdings Limited", "quoteType": "EQUITY", "exchDisp": "HKSE"}],
            "news": [{"title": "Tencent results", "publisher": "Reuters", "providerPublishTime": 1765000000,
                      "link": "https://example.com/a", "relatedTickers": ["0700.HK"]}],
        })
    if host == "stooq.com":
        return httpx.Response(200, text="Symbol,Date,Time,Open,High,Low,Close,Volume\nAAPL.US,2026-12-04,22:00:00,198,201,197,199.5,1000\n")
    if host == "api.frankfurter.app":
        return httpx.Response(200, json={"base": "USD", "date": "2026-12-04", "rates": {"CNY": 7.1}})
    if host == "api.coingecko.com":
        return httpx.Response(200, json={"bitcoin": {"usd": 100000, "usd_24h_change": 1.2}})
    if host == "www.sec.gov" and url.endswith("company_tickers.json"):
        return httpx.Response(200, json={"0": {"cik_str": 320193, "ticker": "AAPL", "title": "Apple Inc."}})
    if host == "data.sec.gov" and "submissions" in url:
        return httpx.Response(200, json={"name": "Apple Inc.", "tickers": ["AAPL"], "exchanges": ["Nasdaq"],
            "sic": "3571", "sicDescription": "Electronic Computers", "fiscalYearEnd": "0927",
            "addresses": {"business": {"street1": "One Apple Park Way", "city": "Cupertino", "stateOrCountry": "CA"}},
            "formerNames": [{"name": "APPLE COMPUTER INC"}], "filings": {"recent": {
            "form": ["8-K", "10-K"],
            "filingDate": ["2026-11-01", "2026-10-31"],
            "reportDate": ["", "2026-09-27"],
            "accessionNumber": ["0000320193-26-000001", "0000320193-26-000002"],
            "primaryDocument": ["a.htm", "b.htm"],
            "primaryDocDescription": ["8-K", "10-K"],
        }}})
    if host == "data.sec.gov" and "companyfacts" in url:
        rev = [{"start": "2025-09-29", "end": "2026-09-27", "val": 400, "form": "10-K", "fp": "FY", "frame": "CY2026"},
               {"start": "2024-09-29", "end": "2025-09-28", "val": 390, "form": "10-K", "fp": "FY", "frame": "CY2025"},
               {"start": "2026-06-01", "end": "2026-09-27", "val": 100, "form": "10-Q", "fp": "Q4"}]
        return httpx.Response(200, json={"entityName": "Apple Inc.", "facts": {"us-gaap": {
            "Revenues": {"units": {"USD": rev}},
            "Assets": {"units": {"USD": [{"end": "2026-09-27", "val": 350, "form": "10-K", "fp": "FY", "frame": "CY2026Q3I"}]}},
        }}})
    if host == "api.stlouisfed.org":
        return httpx.Response(200, json={"observations": [{"date": "2026-10-01", "value": "320.1"}, {"date": "2026-09-01", "value": "."}]})
    return httpx.Response(404)


@pytest.fixture
def client():
    return httpx.Client(transport=httpx.MockTransport(fake_upstream))


@pytest.fixture
def gw(tmp_path, client, monkeypatch):
    monkeypatch.setenv("FRED_API_KEY", "test")
    providers = default_providers()
    for p in providers:
        p._client = client
    return Gateway(providers=providers, wallet=Wallet(tmp_path / "w.db", initial_credit_usd=1.0))
