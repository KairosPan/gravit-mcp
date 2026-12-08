from __future__ import annotations

import os
from typing import Any

from ..models import InvalidArguments, UpstreamError
from .base import Provider

TICKERS = "https://www.sec.gov/files/company_tickers.json"
SUBMISSIONS = "https://data.sec.gov/submissions/CIK{cik}.json"
FACTS = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json"

# Headline us-gaap concepts, first match wins.
METRICS = {
    "revenue": ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet"],
    "net_income": ["NetIncomeLoss"],
    "operating_income": ["OperatingIncomeLoss"],
    "eps_diluted": ["EarningsPerShareDiluted"],
    "total_assets": ["Assets"],
    "total_liabilities": ["Liabilities"],
    "stockholders_equity": ["StockholdersEquity"],
    "cash": ["CashAndCashEquivalentsAtCarryingValue"],
    "operating_cash_flow": ["NetCashProvidedByUsedInOperatingActivities"],
}


class SecEdgar(Provider):
    """SEC EDGAR (free). SEC asks for a descriptive User-Agent with contact info:
    set GRAVIT_SEC_USER_AGENT="YourApp you@example.com"."""

    name = "sec"
    homepage = "https://www.sec.gov/edgar"

    def __init__(self, client=None):
        super().__init__(client)
        self.user_agent = os.environ.get("GRAVIT_SEC_USER_AGENT", "gravit/0.1 gravit@example.com")
        self._cik_cache: dict[str, dict[str, Any]] | None = None
        self.tool(
            "filings",
            self.filings,
            capability="filings.list",
            title="SEC filings (10-K, 10-Q, 8-K...)",
            description="Recent EDGAR filings for a US-listed company with direct document links.",
            params={
                "properties": {
                    "ticker": {"type": "string", "description": "US ticker or CIK"},
                    "form": {"type": "string", "description": "Filter by form type, e.g. 10-K, 10-Q, 8-K"},
                    "limit": {"type": "integer", "default": 10},
                },
                "required": ["ticker"],
            },
            price_usd=0.002,
            coverage="all SEC registrants",
            freshness="minutes after filing",
            tags=("sec", "edgar", "filings", "10k", "10q", "8k"),
        )
        self.tool(
            "fundamentals",
            self.fundamentals,
            capability="fundamentals.annual",
            title="Reported fundamentals (XBRL)",
            description=(
                "Annual reported financials from 10-K XBRL: revenue, net income, operating income, "
                "diluted EPS, assets, liabilities, equity, cash, operating cash flow."
            ),
            params={
                "properties": {
                    "ticker": {"type": "string", "description": "US ticker or CIK"},
                    "years": {"type": "integer", "default": 4},
                },
                "required": ["ticker"],
            },
            price_usd=0.004,
            coverage="US filers reporting XBRL",
            freshness="as filed",
            tags=("fundamentals", "financials", "earnings", "revenue", "balance"),
        )

        self.tool(
            "profile",
            self.profile,
            capability="company.profile",
            title="Company profile (SEC)",
            description="Legal name, tickers, exchanges, SIC industry, state of incorporation, fiscal year end, addresses and former names.",
            params={
                "properties": {"ticker": {"type": "string", "description": "US ticker or CIK"}},
                "required": ["ticker"],
            },
            price_usd=0.001,
            coverage="all SEC registrants",
            freshness="as filed",
            tags=("company", "profile", "industry", "sec"),
        )

    def _lookup(self, ticker: str) -> dict[str, Any]:
        t = ticker.strip().upper()
        if t.isdigit():
            return {"cik": t.zfill(10), "ticker": None, "name": None}
        if self._cik_cache is None:
            raw = self.get_json(TICKERS)
            self._cik_cache = {
                row["ticker"].upper(): {"cik": str(row["cik_str"]).zfill(10), "ticker": row["ticker"], "name": row["title"]}
                for row in raw.values()
            }
        try:
            return self._cik_cache[t]
        except KeyError:
            raise InvalidArguments(f"Unknown SEC ticker {ticker!r}", param="ticker") from None

    def filings(self, ticker: str, form: str | None = None, limit: int = 10) -> dict[str, Any]:
        co = self._lookup(ticker)
        d = self.get_json(SUBMISSIONS.format(cik=co["cik"]))
        recent = d.get("filings", {}).get("recent", {})
        cik_int = int(co["cik"])
        out = []
        for i, f in enumerate(recent.get("form", [])):
            if form and f.upper() != form.upper():
                continue
            acc = recent["accessionNumber"][i]
            doc = recent["primaryDocument"][i]
            out.append(
                {
                    "form": f,
                    "filed": recent["filingDate"][i],
                    "period": recent.get("reportDate", [None] * (i + 1))[i] or None,
                    "accession": acc,
                    "url": f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc.replace('-', '')}/{doc}",
                    "description": (recent.get("primaryDocDescription") or [""] * (i + 1))[i],
                }
            )
            if len(out) >= limit:
                break
        return {"cik": co["cik"], "name": d.get("name") or co["name"], "filings": out}

    def profile(self, ticker: str) -> dict[str, Any]:
        co = self._lookup(ticker)
        d = self.get_json(SUBMISSIONS.format(cik=co["cik"]))
        biz = (d.get("addresses") or {}).get("business") or {}
        return {
            "cik": co["cik"],
            "name": d.get("name"),
            "tickers": d.get("tickers", []),
            "exchanges": d.get("exchanges", []),
            "sic": d.get("sic"),
            "industry": d.get("sicDescription"),
            "state_of_incorporation": d.get("stateOfIncorporation"),
            "fiscal_year_end": d.get("fiscalYearEnd"),
            "website": d.get("website") or None,
            "phone": d.get("phone"),
            "business_address": ", ".join(
                x for x in [biz.get("street1"), biz.get("city"), biz.get("stateOrCountry"), biz.get("zipCode")] if x
            ),
            "former_names": [f.get("name") for f in d.get("formerNames", [])],
        }

    def fundamentals(self, ticker: str, years: int = 4) -> dict[str, Any]:
        co = self._lookup(ticker)
        d = self.get_json(FACTS.format(cik=co["cik"]))
        gaap = d.get("facts", {}).get("us-gaap", {})
        if not gaap:
            raise UpstreamError("sec: company has no us-gaap XBRL facts", provider=self.name)
        by_year: dict[int, dict[str, Any]] = {}
        units_used: dict[str, str] = {}
        for metric, concepts in METRICS.items():
            for concept in concepts:
                c = gaap.get(concept)
                if not c:
                    continue
                unit, rows = next(iter(c["units"].items()))
                found = False
                for r in rows:
                    if r.get("form") != "10-K" or r.get("fp") != "FY":
                        continue
                    # Keep full-year duration facts (or instant facts for balance sheet).
                    if "start" in r and r.get("frame") is None:
                        continue
                    fy = int(r["end"][:4])
                    by_year.setdefault(fy, {"fiscal_year_end": r["end"]})[metric] = r["val"]
                    found = True
                if found:
                    units_used[metric] = unit
                    break
        yrs = sorted(by_year, reverse=True)[: max(1, years)]
        return {
            "cik": co["cik"],
            "name": d.get("entityName") or co["name"],
            "units": units_used,
            "annual": [{"year": y, **by_year[y]} for y in yrs],
        }
