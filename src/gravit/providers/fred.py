from __future__ import annotations

import os
from typing import Any

from .base import Provider

BASE = "https://api.stlouisfed.org/fred"


class Fred(Provider):
    """St. Louis Fed FRED macro data. Needs a free FRED_API_KEY."""

    name = "fred"
    homepage = "https://fred.stlouisfed.org"
    requires_key = "FRED_API_KEY"

    def __init__(self, client=None):
        super().__init__(client)
        self.tool(
            "series",
            self.series,
            capability="macro.series",
            title="Macro time series (FRED)",
            description=(
                "Observations for any FRED series: CPIAUCSL (CPI), UNRATE (unemployment), "
                "GDP, FEDFUNDS, DGS10 (10y Treasury), T10Y2Y, etc."
            ),
            params={
                "properties": {
                    "series_id": {"type": "string", "description": "e.g. CPIAUCSL, UNRATE, DGS10"},
                    "limit": {"type": "integer", "default": 24},
                    "start": {"type": "string", "description": "YYYY-MM-DD"},
                },
                "required": ["series_id"],
            },
            price_usd=0.002,
            coverage="800k+ US & international economic series",
            freshness="as released",
            tags=("macro", "economy", "rates", "inflation", "cpi"),
        )
        self.tool(
            "search",
            self.search,
            capability="macro.search",
            title="Find macro series",
            description="Full-text search over FRED series to find the right series_id.",
            params={
                "properties": {
                    "query": {"type": "string"},
                    "limit": {"type": "integer", "default": 10},
                },
                "required": ["query"],
            },
            price_usd=0.001,
            coverage="FRED catalogue",
            tags=("macro", "search"),
        )

    def _p(self, **kw: Any) -> dict[str, Any]:
        return {"api_key": os.environ.get("FRED_API_KEY", ""), "file_type": "json", **kw}

    def series(self, series_id: str, limit: int = 24, start: str | None = None) -> dict[str, Any]:
        params = self._p(series_id=series_id.upper(), sort_order="desc", limit=max(1, min(limit, 1000)))
        if start:
            params["observation_start"] = start
        d = self.get_json(f"{BASE}/series/observations", params)
        obs = [
            {"date": o["date"], "value": None if o["value"] == "." else float(o["value"])}
            for o in d.get("observations", [])
        ]
        return {"series_id": series_id.upper(), "observations": obs}

    def search(self, query: str, limit: int = 10) -> dict[str, Any]:
        d = self.get_json(f"{BASE}/series/search", self._p(search_text=query, limit=limit))
        return {
            "results": [
                {
                    "id": s["id"],
                    "title": s["title"],
                    "frequency": s.get("frequency_short"),
                    "units": s.get("units_short"),
                    "last_updated": s.get("last_updated"),
                }
                for s in d.get("seriess", [])
            ]
        }
