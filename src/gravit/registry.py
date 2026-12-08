from __future__ import annotations

import re
from collections.abc import Iterable

from .models import ToolNotFound, ToolSpec
from .providers.base import Provider

_WORD = re.compile(r"[a-z0-9]+")

# Small synonym map so natural-language agent queries hit the right tools.
_SYNONYMS = {
    "price": ["quote", "last"],
    "stock": ["equity", "shares"],
    "share": ["equity", "stock"],
    "ohlc": ["history", "candles", "bars"],
    "candles": ["history", "ohlc"],
    "chart": ["history"],
    "historical": ["history"],
    "currency": ["fx", "forex"],
    "forex": ["fx"],
    "exchange": ["fx"],
    "btc": ["crypto", "bitcoin"],
    "bitcoin": ["crypto"],
    "eth": ["crypto", "ethereum"],
    "token": ["crypto"],
    "10k": ["filings", "sec", "annual"],
    "10q": ["filings", "sec", "quarterly"],
    "8k": ["filings", "sec"],
    "edgar": ["sec", "filings"],
    "earnings": ["fundamentals", "financials"],
    "revenue": ["fundamentals", "financials"],
    "income": ["fundamentals", "financials"],
    "balance": ["fundamentals", "financials"],
    "inflation": ["macro", "cpi"],
    "rates": ["macro", "fx"],
    "gdp": ["macro"],
    "ticker": ["symbol", "lookup"],
    "lookup": ["search", "symbol"],
    "find": ["search"],
    "headlines": ["news"],
    "industry": ["profile", "company"],
    "sector": ["profile", "company"],
    "unemployment": ["macro"],
}


def _tokens(text: str) -> list[str]:
    return _WORD.findall(text.lower())


def _expand(tokens: Iterable[str]) -> set[str]:
    out: set[str] = set()
    for t in tokens:
        out.add(t)
        out.update(_SYNONYMS.get(t, []))
    return out


class Registry:
    def __init__(self, providers: Iterable[Provider]):
        self.providers: dict[str, Provider] = {}
        self.tools: dict[str, ToolSpec] = {}
        for p in providers:
            self.add(p)

    def add(self, provider: Provider) -> None:
        self.providers[provider.name] = provider
        for spec in provider.tools():
            self.tools[spec.id] = spec

    def get(self, tool_id: str) -> ToolSpec:
        try:
            return self.tools[tool_id]
        except KeyError:
            raise ToolNotFound(
                f"No tool named {tool_id!r}. Use discover to find tools.",
                tool_id=tool_id,
            ) from None

    def provider_for(self, tool_id: str) -> Provider:
        return self.providers[self.get(tool_id).provider]

    def is_available(self, spec: ToolSpec) -> bool:
        return self.providers[spec.provider].available()

    def discover(
        self,
        query: str = "",
        capability: str | None = None,
        limit: int = 10,
        include_unavailable: bool = False,
    ) -> list[tuple[float, ToolSpec]]:
        """Rank tools by keyword relevance to a natural-language query."""
        q = _expand(_tokens(query))
        scored: list[tuple[float, ToolSpec]] = []
        for spec in self.tools.values():
            if capability and not spec.capability.startswith(capability):
                continue
            if not include_unavailable and not self.is_available(spec):
                continue
            if not q:
                scored.append((1.0, spec))
                continue
            cap = set(_tokens(spec.capability))
            title = set(_tokens(spec.title)) | set(spec.tags)
            body = set(_tokens(spec.description + " " + spec.coverage + " " + spec.provider))
            score = 3.0 * len(q & cap) + 2.0 * len(q & title) + 1.0 * len(q & body)
            if score > 0:
                # Cheaper tools win ties.
                scored.append((score - spec.price_usd, spec))
        scored.sort(key=lambda x: (-x[0], x[1].price_usd, x[1].id))
        return scored[:limit]

    def alternatives(self, capability: str) -> list[ToolSpec]:
        return sorted(
            (s for s in self.tools.values() if s.capability == capability),
            key=lambda s: (s.price_usd, s.id),
        )
