from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any

from .models import GravitError, InvalidArguments, RunNotFound, ToolNotFound
from .providers import Provider, default_providers
from .registry import Registry
from .wallet import Wallet

DEFAULT_HOME = Path(os.environ.get("GRAVIT_HOME", Path.home() / ".gravit"))


class Gateway:
    """The single integration point agents talk to.

    discover -> inspect -> compare -> run, with every paid run charged to a
    wallet under spend controls. Identical calls within ``cache_ttl`` seconds
    are served from cache for free.
    """

    def __init__(
        self,
        providers: list[Provider] | None = None,
        wallet: Wallet | None = None,
        cache_ttl: float = 30.0,
    ):
        self.registry = Registry(providers if providers is not None else default_providers())
        self.wallet = wallet or Wallet(DEFAULT_HOME / "wallet.db")
        self.cache_ttl = cache_ttl
        self._cache: dict[str, tuple[float, dict[str, Any]]] = {}

    # -- discovery ------------------------------------------------------
    def discover(
        self, query: str = "", capability: str | None = None, limit: int = 10, include_unavailable: bool = False
    ) -> dict[str, Any]:
        hits = self.registry.discover(query, capability, limit, include_unavailable)
        return {
            "query": query,
            "results": [
                {**spec.summary(), "score": round(score, 3), "available": self.registry.is_available(spec)}
                for score, spec in hits
            ],
            "hint": "Call inspect(tool_id) for parameters, compare(capability) for alternatives, then run(tool_id, args).",
        }

    def capabilities(self) -> dict[str, Any]:
        caps: dict[str, list[str]] = {}
        for spec in self.registry.tools.values():
            caps.setdefault(spec.capability, []).append(spec.id)
        return {"capabilities": {k: sorted(v) for k, v in sorted(caps.items())}}

    def inspect(self, tool_id: str) -> dict[str, Any]:
        spec = self.registry.get(tool_id)
        return {
            **spec.to_dict(),
            "available": self.registry.is_available(spec),
            "alternatives": [s.id for s in self.registry.alternatives(spec.capability) if s.id != spec.id],
        }

    def compare(self, capability: str) -> dict[str, Any]:
        alts = self.registry.alternatives(capability)
        if not alts:
            raise ToolNotFound(f"No tools for capability {capability!r}", capability=capability)
        return {
            "capability": capability,
            "options": [
                {
                    "id": s.id,
                    "provider": s.provider,
                    "price_usd": s.price_usd,
                    "freshness": s.freshness,
                    "coverage": s.coverage,
                    "available": self.registry.is_available(s),
                    "requires_key": s.requires_key,
                }
                for s in alts
            ],
        }

    # -- execution ------------------------------------------------------
    def run(self, tool_id: str, args: dict[str, Any] | None = None, use_cache: bool = True) -> dict[str, Any]:
        """Execute a tool. Every attempt is recorded as a run that can be fetched
        later with ``get_run``; only successful, uncached runs are charged."""
        args = args or {}
        if not isinstance(args, dict):
            raise InvalidArguments("args must be an object")
        spec = self.registry.get(tool_id)
        key = tool_id + "|" + json.dumps(args, sort_keys=True, default=str)
        now = time.time()
        if use_cache and key in self._cache and now - self._cache[key][0] < self.cache_ttl:
            data = self._cache[key][1]
            run_id = self.wallet.record_run(tool_id, args, "cached", 0.0, 0, data)
            return {
                "run_id": run_id,
                "tool_id": tool_id,
                "status": "cached",
                "cost_usd": 0.0,
                "cached": True,
                "data": data,
                "wallet": self.wallet.status(),
            }
        started = time.time()
        try:
            if spec.price_usd > 0:
                self.wallet.check(spec.price_usd, tool_id)  # fail fast before hitting upstream
            data = self.registry.provider_for(tool_id).run(tool_id, args)
            latency_ms = int((time.time() - started) * 1000)
            if spec.price_usd > 0:
                self.wallet.charge(spec.price_usd, tool_id, {"args": args, "latency_ms": latency_ms})
        except GravitError as e:
            latency_ms = int((time.time() - started) * 1000)
            e.details["run_id"] = self.wallet.record_run(
                tool_id, args, "failed", 0.0, latency_ms, error=e.to_dict()
            )
            raise
        run_id = self.wallet.record_run(tool_id, args, "succeeded", spec.price_usd, latency_ms, data)
        self._cache[key] = (now, data)
        return {
            "run_id": run_id,
            "tool_id": tool_id,
            "status": "succeeded",
            "cost_usd": spec.price_usd,
            "cached": False,
            "latency_ms": latency_ms,
            "data": data,
            "wallet": self.wallet.status(),
        }

    def get_run(self, run_id: str) -> dict[str, Any]:
        run = self.wallet.get_run(run_id)
        if run is None:
            raise RunNotFound(f"No run {run_id!r}", run_id=run_id)
        return run

    def list_runs(self, limit: int = 20, tool_id: str | None = None) -> dict[str, Any]:
        return {"runs": self.wallet.list_runs(limit, tool_id)}

    def registry_export(self) -> dict[str, Any]:
        """Machine-readable catalogue of every tool (like a public registry)."""
        return {
            "name": "gravit",
            "tools": [
                {**s.to_dict(), "available": self.registry.is_available(s)}
                for s in sorted(self.registry.tools.values(), key=lambda s: s.id)
            ],
        }

    def route(
        self, capability: str, args: dict[str, Any] | None = None, prefer: str = "cheapest", exclude_demo: bool = True
    ) -> dict[str, Any]:
        """Run the best available tool for a capability, falling back on failure."""
        alts = [s for s in self.registry.alternatives(capability) if self.registry.is_available(s)]
        if exclude_demo:
            alts = [s for s in alts if s.provider != "demo"] or alts
        if prefer == "priciest":  # usually = fresher / richer data
            alts = list(reversed(alts))
        if not alts:
            raise ToolNotFound(f"No available tools for capability {capability!r}", capability=capability)
        attempts: list[dict[str, Any]] = []
        for spec in alts:
            try:
                result = self.run(spec.id, args)
                result["attempts"] = attempts
                return result
            except GravitError as e:
                attempts.append({"tool_id": spec.id, **e.to_dict()})
                if e.code in ("budget_exceeded", "insufficient_funds") and prefer == "cheapest":
                    break  # pricier options will fail too
        raise GravitError("All providers failed", capability=capability, attempts=attempts)
