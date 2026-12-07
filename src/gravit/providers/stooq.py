from __future__ import annotations

import csv
import io
from typing import Any

from ..models import UpstreamError
from .base import Provider

URL = "https://stooq.com/q/l/"


class Stooq(Provider):
    """Stooq free end-of-day / delayed quotes (CSV)."""

    name = "stooq"
    homepage = "https://stooq.com"

    def __init__(self, client=None):
        super().__init__(client)
        self.tool(
            "quote",
            self.quote,
            capability="equity.quote",
            title="Delayed stock quote (cheap)",
            description="Cheaper delayed quote for US/EU/JP equities, indices and some FX. US tickers use the .us suffix (added automatically).",
            params={
                "properties": {"symbol": {"type": "string", "description": "e.g. AAPL, msft.us, ^spx"}},
                "required": ["symbol"],
            },
            price_usd=0.001,
            coverage="US, EU, JP equities and indices",
            freshness="delayed / end of day",
            tags=("price", "stock", "cheap", "delayed"),
        )

    def quote(self, symbol: str) -> dict[str, Any]:
        s = symbol.lower()
        if "." not in s and not s.startswith("^"):
            s += ".us"
        r = self.get(URL, {"s": s, "f": "sd2t2ohlcv", "h": "", "e": "csv"})
        rows = list(csv.DictReader(io.StringIO(r.text)))
        if not rows or rows[0].get("Close") in (None, "", "N/D"):
            raise UpstreamError(f"stooq: no data for {symbol!r}", provider=self.name)
        row = rows[0]
        return {
            "symbol": row["Symbol"].upper(),
            "price": float(row["Close"]),
            "open": float(row["Open"]),
            "day_high": float(row["High"]),
            "day_low": float(row["Low"]),
            "volume": int(float(row["Volume"])) if row.get("Volume") not in (None, "", "N/D") else None,
            "as_of": f"{row['Date']}T{row['Time']}",
        }
