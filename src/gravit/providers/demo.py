from __future__ import annotations

import hashlib
import math
from datetime import date, timedelta
from typing import Any

from .base import Provider


def _seed(*parts: str) -> float:
    h = hashlib.sha256("|".join(parts).encode()).hexdigest()
    return int(h[:8], 16) / 0xFFFFFFFF


class Demo(Provider):
    """Deterministic synthetic data. Free, offline, for testing agent flows."""

    name = "demo"

    def __init__(self, client=None):
        super().__init__(client)
        sym = {"symbol": {"type": "string", "description": "Ticker, e.g. AAPL"}}
        self.tool(
            "quote",
            self.quote,
            capability="equity.quote",
            title="Synthetic stock quote",
            description="Deterministic fake quote for any ticker. Free; use to test agent workflows offline.",
            params={"properties": sym, "required": ["symbol"]},
            price_usd=0.0,
            coverage="any ticker (synthetic)",
            freshness="synthetic",
            tags=("demo", "test", "price", "stock"),
        )
        self.tool(
            "history",
            self.history,
            capability="equity.history",
            title="Synthetic daily OHLCV",
            description="Deterministic fake daily OHLCV bars. Free; for offline testing.",
            params={
                "properties": {
                    **sym,
                    "days": {"type": "integer", "default": 30, "description": "Number of daily bars"},
                },
                "required": ["symbol"],
            },
            price_usd=0.0,
            coverage="any ticker (synthetic)",
            freshness="synthetic",
            tags=("demo", "test", "ohlc"),
        )

    def _base(self, symbol: str) -> float:
        return 20 + 480 * _seed(symbol.upper())

    def quote(self, symbol: str) -> dict[str, Any]:
        base = self._base(symbol)
        change = (_seed(symbol.upper(), date.today().isoformat()) - 0.5) * 0.06 * base
        return {
            "symbol": symbol.upper(),
            "price": round(base + change, 2),
            "previous_close": round(base, 2),
            "change_pct": round(change / base * 100, 3),
            "currency": "USD",
            "as_of": date.today().isoformat(),
            "synthetic": True,
        }

    def history(self, symbol: str, days: int = 30) -> dict[str, Any]:
        days = max(1, min(days, 365))
        base = self._base(symbol)
        bars = []
        start = date.today() - timedelta(days=days)
        for i in range(days):
            d = start + timedelta(days=i + 1)
            drift = math.sin(i / 5 + _seed(symbol) * 6) * 0.03 * base
            o = base + drift
            c = o * (1 + (_seed(symbol, d.isoformat()) - 0.5) * 0.02)
            bars.append(
                {
                    "date": d.isoformat(),
                    "open": round(o, 2),
                    "high": round(max(o, c) * 1.005, 2),
                    "low": round(min(o, c) * 0.995, 2),
                    "close": round(c, 2),
                    "volume": int(1e6 + 9e6 * _seed(symbol, "v", d.isoformat())),
                }
            )
        return {"symbol": symbol.upper(), "interval": "1d", "bars": bars, "synthetic": True}
