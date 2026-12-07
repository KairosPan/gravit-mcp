from __future__ import annotations

import os
from typing import Any

from .base import Provider

BASE = "https://api.coingecko.com/api/v3"

# Common ticker -> CoinGecko id. Anything else is passed through as an id.
IDS = {
    "BTC": "bitcoin",
    "ETH": "ethereum",
    "SOL": "solana",
    "BNB": "binancecoin",
    "XRP": "ripple",
    "DOGE": "dogecoin",
    "ADA": "cardano",
    "USDT": "tether",
    "USDC": "usd-coin",
    "TRX": "tron",
    "TON": "the-open-network",
    "AVAX": "avalanche-2",
    "LINK": "chainlink",
    "DOT": "polkadot",
    "MON": "monad",
}


class CoinGecko(Provider):
    """CoinGecko public API. Set COINGECKO_API_KEY (demo key) for higher limits."""

    name = "coingecko"
    homepage = "https://www.coingecko.com"

    def __init__(self, client=None):
        super().__init__(client)
        self.tool(
            "price",
            self.price,
            capability="crypto.price",
            title="Crypto spot price",
            description="Spot price, 24h change, market cap and volume for one or more coins.",
            params={
                "properties": {
                    "coins": {"type": "string", "description": "Comma-separated tickers or CoinGecko ids, e.g. BTC,ETH,solana"},
                    "vs": {"type": "string", "default": "usd"},
                },
                "required": ["coins"],
            },
            price_usd=0.001,
            coverage="10k+ crypto assets",
            freshness="~1 minute",
            tags=("crypto", "bitcoin", "token", "price"),
        )
        self.tool(
            "history",
            self.history,
            capability="crypto.history",
            title="Crypto price history",
            description="Historical prices for a coin over the last N days.",
            params={
                "properties": {
                    "coin": {"type": "string", "description": "Ticker or CoinGecko id"},
                    "days": {"type": "integer", "default": 30},
                    "vs": {"type": "string", "default": "usd"},
                },
                "required": ["coin"],
            },
            price_usd=0.002,
            coverage="10k+ crypto assets",
            freshness="hourly / daily",
            tags=("crypto", "history"),
        )

    def _headers(self) -> dict[str, str]:
        key = os.environ.get("COINGECKO_API_KEY")
        return {"x-cg-demo-api-key": key} if key else {}

    @staticmethod
    def _id(c: str) -> str:
        c = c.strip()
        return IDS.get(c.upper(), c.lower())

    def price(self, coins: str, vs: str = "usd") -> dict[str, Any]:
        ids = [self._id(c) for c in coins.split(",") if c.strip()]
        d = self.get_json(
            f"{BASE}/simple/price",
            {
                "ids": ",".join(ids),
                "vs_currencies": vs.lower(),
                "include_24hr_change": "true",
                "include_market_cap": "true",
                "include_24hr_vol": "true",
                "include_last_updated_at": "true",
            },
            headers=self._headers(),
        )
        v = vs.lower()
        return {
            "vs": v,
            "prices": {
                cid: {
                    "price": row.get(v),
                    "change_24h_pct": row.get(f"{v}_24h_change"),
                    "market_cap": row.get(f"{v}_market_cap"),
                    "volume_24h": row.get(f"{v}_24h_vol"),
                    "last_updated_at": row.get("last_updated_at"),
                }
                for cid, row in d.items()
            },
        }

    def history(self, coin: str, days: int = 30, vs: str = "usd") -> dict[str, Any]:
        cid = self._id(coin)
        d = self.get_json(
            f"{BASE}/coins/{cid}/market_chart",
            {"vs_currency": vs.lower(), "days": max(1, min(days, 365))},
            headers=self._headers(),
        )
        return {"coin": cid, "vs": vs.lower(), "prices": d.get("prices", [])}
