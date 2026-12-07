from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from ..models import UpstreamError
from .base import Provider

CHART = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"

RANGES = ["1d", "5d", "1mo", "3mo", "6mo", "1y", "2y", "5y", "10y", "ytd", "max"]
INTERVALS = ["1m", "5m", "15m", "30m", "60m", "1d", "1wk", "1mo"]


class Yahoo(Provider):
    """Yahoo Finance public chart endpoint (unofficial; best-effort)."""

    name = "yahoo"
    homepage = "https://finance.yahoo.com"
    user_agent = "Mozilla/5.0 (compatible; gravit/0.1)"

    def __init__(self, client=None):
        super().__init__(client)
        sym = {"symbol": {"type": "string", "description": "Yahoo symbol, e.g. AAPL, 0700.HK, 600519.SS, ^GSPC"}}
        self.tool(
            "quote",
            self.quote,
            capability="equity.quote",
            title="Stock / ETF / index quote",
            description="Latest price, previous close, day range and volume for global equities, ETFs and indices.",
            params={"properties": sym, "required": ["symbol"]},
            price_usd=0.002,
            coverage="global equities, ETFs, indices (US, HK, CN A-shares, EU, JP...)",
            freshness="real-time to 15m delayed depending on exchange",
            tags=("price", "stock", "etf", "index", "global"),
        )
        self.tool(
            "history",
            self.history,
            capability="equity.history",
            title="Historical OHLCV bars",
            description="Historical open/high/low/close/volume candles at intraday to monthly intervals.",
            params={
                "properties": {
                    **sym,
                    "range": {"type": "string", "enum": RANGES, "default": "1mo"},
                    "interval": {"type": "string", "enum": INTERVALS, "default": "1d"},
                },
                "required": ["symbol"],
            },
            price_usd=0.003,
            coverage="global equities, ETFs, indices",
            freshness="intraday",
            tags=("ohlc", "candles", "history", "global"),
        )

    def _chart(self, symbol: str, range_: str, interval: str) -> dict[str, Any]:
        data = self.get_json(CHART.format(symbol=symbol), {"range": range_, "interval": interval})
        chart = data.get("chart", {})
        if chart.get("error") or not chart.get("result"):
            raise UpstreamError(
                f"yahoo: no data for {symbol!r}", provider=self.name, upstream=chart.get("error")
            )
        return chart["result"][0]

    def quote(self, symbol: str) -> dict[str, Any]:
        res = self._chart(symbol, "1d", "1d")
        m = res["meta"]
        price = m.get("regularMarketPrice")
        prev = m.get("chartPreviousClose") or m.get("previousClose")
        return {
            "symbol": m.get("symbol", symbol),
            "name": m.get("longName") or m.get("shortName"),
            "price": price,
            "previous_close": prev,
            "change_pct": round((price - prev) / prev * 100, 3) if price and prev else None,
            "day_high": m.get("regularMarketDayHigh"),
            "day_low": m.get("regularMarketDayLow"),
            "volume": m.get("regularMarketVolume"),
            "currency": m.get("currency"),
            "exchange": m.get("fullExchangeName") or m.get("exchangeName"),
            "as_of": _ts(m.get("regularMarketTime")),
        }

    def history(self, symbol: str, range: str = "1mo", interval: str = "1d") -> dict[str, Any]:
        res = self._chart(symbol, range, interval)
        ts = res.get("timestamp") or []
        q = (res.get("indicators", {}).get("quote") or [{}])[0]
        bars = []
        for i, t in enumerate(ts):
            c = (q.get("close") or [None])[i] if i < len(q.get("close") or []) else None
            if c is None:
                continue
            bars.append(
                {
                    "time": _ts(t),
                    "open": _r(q["open"][i]),
                    "high": _r(q["high"][i]),
                    "low": _r(q["low"][i]),
                    "close": _r(c),
                    "volume": q["volume"][i],
                }
            )
        return {
            "symbol": res["meta"].get("symbol", symbol),
            "currency": res["meta"].get("currency"),
            "interval": interval,
            "bars": bars,
        }


def _ts(t: int | None) -> str | None:
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="seconds") if t else None


def _r(x: float | None) -> float | None:
    return round(x, 4) if x is not None else None
