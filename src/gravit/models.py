from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(frozen=True)
class ToolSpec:
    """A single callable finance tool exposed by a provider.

    Tools that answer the same question (e.g. two providers that both return a
    stock quote) share a ``capability`` so an agent can compare them.
    """

    id: str  # globally unique, "<provider>.<name>"
    provider: str
    capability: str  # e.g. "equity.quote", "fx.rate", "filings.list"
    title: str
    description: str
    params: dict[str, Any]  # JSON Schema for the arguments
    price_usd: float  # charged per successful run
    coverage: str = ""  # human readable: markets / asset classes
    freshness: str = ""  # e.g. "real-time", "15m delayed", "daily close"
    requires_key: str | None = None  # env var needed, if any
    tags: tuple[str, ...] = field(default_factory=tuple)

    def summary(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "provider": self.provider,
            "capability": self.capability,
            "title": self.title,
            "price_usd": self.price_usd,
            "freshness": self.freshness,
        }

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["tags"] = list(self.tags)
        return d


class GravitError(Exception):
    """Base error. ``code`` is stable and machine-readable for agents."""

    code = "error"

    def __init__(self, message: str, **details: Any):
        super().__init__(message)
        self.details = details

    def to_dict(self) -> dict[str, Any]:
        return {"error": self.code, "message": str(self), **self.details}


class ToolNotFound(GravitError):
    code = "tool_not_found"


class RunNotFound(GravitError):
    code = "run_not_found"


class InvalidArguments(GravitError):
    code = "invalid_arguments"


class BudgetExceeded(GravitError):
    code = "budget_exceeded"


class InsufficientFunds(GravitError):
    code = "insufficient_funds"


class ProviderUnavailable(GravitError):
    code = "provider_unavailable"


class UpstreamError(GravitError):
    code = "upstream_error"
