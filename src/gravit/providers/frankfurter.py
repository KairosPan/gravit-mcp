from __future__ import annotations

from typing import Any

from .base import Provider

BASE = "https://api.frankfurter.app"


class Frankfurter(Provider):
    """ECB reference FX rates via frankfurter.app (free, no key)."""

    name = "frankfurter"
    homepage = "https://www.frankfurter.app"

    def __init__(self, client=None):
        super().__init__(client)
        self.tool(
            "rate",
            self.rate,
            capability="fx.rate",
            title="FX reference rates",
            description="Latest (or a given date's) ECB reference exchange rates for ~30 major currencies, incl. CNY, HKD, JPY.",
            params={
                "properties": {
                    "base": {"type": "string", "default": "USD"},
                    "symbols": {"type": "string", "description": "Comma-separated, e.g. EUR,CNY. Empty = all."},
                    "date": {"type": "string", "description": "YYYY-MM-DD; omit for latest"},
                },
            },
            price_usd=0.001,
            coverage="~30 major currencies (ECB)",
            freshness="daily (16:00 CET)",
            tags=("fx", "currency", "forex"),
        )
        self.tool(
            "history",
            self.history,
            capability="fx.history",
            title="FX rate time series",
            description="Daily ECB reference rates between two dates.",
            params={
                "properties": {
                    "start": {"type": "string", "description": "YYYY-MM-DD"},
                    "end": {"type": "string", "description": "YYYY-MM-DD; omit for today"},
                    "base": {"type": "string", "default": "USD"},
                    "symbols": {"type": "string", "description": "Comma-separated, e.g. EUR,CNY"},
                },
                "required": ["start"],
            },
            price_usd=0.002,
            coverage="~30 major currencies (ECB)",
            freshness="daily",
            tags=("fx", "currency", "history"),
        )

    def rate(self, base: str = "USD", symbols: str | None = None, date: str | None = None) -> dict[str, Any]:
        params = {"from": base.upper()}
        if symbols:
            params["to"] = symbols.upper()
        d = self.get_json(f"{BASE}/{date or 'latest'}", params)
        return {"base": d.get("base"), "date": d.get("date"), "rates": d.get("rates", {})}

    def history(
        self, start: str, end: str | None = None, base: str = "USD", symbols: str | None = None
    ) -> dict[str, Any]:
        params = {"from": base.upper()}
        if symbols:
            params["to"] = symbols.upper()
        d = self.get_json(f"{BASE}/{start}..{end or ''}", params)
        return {"base": d.get("base"), "start": d.get("start_date"), "end": d.get("end_date"), "rates": d.get("rates", {})}
