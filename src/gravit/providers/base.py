from __future__ import annotations

import os
from collections.abc import Callable
from typing import Any

import httpx

from ..models import InvalidArguments, ProviderUnavailable, ToolSpec, UpstreamError

_TYPES = {
    "string": str,
    "integer": int,
    "number": (int, float),
    "boolean": bool,
    "array": list,
}


def validate(schema: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    """Tiny JSON-Schema subset validator: required, type, enum, defaults."""
    props = schema.get("properties", {})
    out: dict[str, Any] = {}
    unknown = set(args) - set(props)
    if unknown:
        raise InvalidArguments(f"Unknown arguments: {sorted(unknown)}", allowed=sorted(props))
    for name in schema.get("required", []):
        if args.get(name) in (None, ""):
            raise InvalidArguments(f"Missing required argument {name!r}", param=name)
    for name, p in props.items():
        if name in args and args[name] is not None:
            v = args[name]
            t = p.get("type")
            if t == "integer" and isinstance(v, str) and v.lstrip("-").isdigit():
                v = int(v)
            if t == "number" and isinstance(v, str):
                try:
                    v = float(v)
                except ValueError:
                    pass
            if t in _TYPES and (not isinstance(v, _TYPES[t]) or (t != "boolean" and isinstance(v, bool))):
                raise InvalidArguments(f"Argument {name!r} must be {t}", param=name)
            if "enum" in p and v not in p["enum"]:
                raise InvalidArguments(f"Argument {name!r} must be one of {p['enum']}", param=name)
            out[name] = v
        elif "default" in p:
            out[name] = p["default"]
    return out


class Provider:
    """Base class for a data provider.

    Subclasses declare tools via ``tool(...)`` in ``__init__`` and implement one
    handler per tool. Handlers return JSON-serializable dicts.
    """

    name = "base"
    homepage = ""
    requires_key: str | None = None
    user_agent = "gravit/0.1 (+https://github.com/KairosPan/gravit-mcp)"

    def __init__(self, client: httpx.Client | None = None):
        self._client = client
        self._specs: dict[str, ToolSpec] = {}
        self._handlers: dict[str, Callable[..., dict[str, Any]]] = {}

    # -- declaration ----------------------------------------------------
    def tool(
        self,
        name: str,
        handler: Callable[..., dict[str, Any]],
        *,
        capability: str,
        title: str,
        description: str,
        params: dict[str, Any],
        price_usd: float,
        coverage: str = "",
        freshness: str = "",
        tags: tuple[str, ...] = (),
    ) -> None:
        spec = ToolSpec(
            id=f"{self.name}.{name}",
            provider=self.name,
            capability=capability,
            title=title,
            description=description,
            params={"type": "object", **params},
            price_usd=price_usd,
            coverage=coverage,
            freshness=freshness,
            requires_key=self.requires_key,
            tags=tags,
        )
        self._specs[spec.id] = spec
        self._handlers[spec.id] = handler

    def tools(self) -> list[ToolSpec]:
        return list(self._specs.values())

    def available(self) -> bool:
        return self.requires_key is None or bool(os.environ.get(self.requires_key))

    def run(self, tool_id: str, args: dict[str, Any]) -> dict[str, Any]:
        if not self.available():
            raise ProviderUnavailable(
                f"Provider {self.name!r} needs environment variable {self.requires_key}",
                provider=self.name,
                requires_key=self.requires_key,
            )
        spec = self._specs[tool_id]
        clean = validate(spec.params, args)
        return self._handlers[tool_id](**clean)

    # -- http helpers ---------------------------------------------------
    @property
    def client(self) -> httpx.Client:
        if self._client is None:
            self._client = httpx.Client(
                timeout=15.0,
                headers={"User-Agent": self.user_agent, "Accept": "application/json"},
                follow_redirects=True,
            )
        return self._client

    def get(self, url: str, params: dict[str, Any] | None = None, **kw: Any) -> httpx.Response:
        try:
            r = self.client.get(url, params=params, **kw)
        except httpx.HTTPError as e:
            raise UpstreamError(f"{self.name}: request failed: {e}", provider=self.name) from e
        if r.status_code == 404:
            raise UpstreamError(f"{self.name}: not found", provider=self.name, status=404)
        if r.status_code >= 400:
            raise UpstreamError(
                f"{self.name}: HTTP {r.status_code}", provider=self.name, status=r.status_code
            )
        return r

    def get_json(self, url: str, params: dict[str, Any] | None = None, **kw: Any) -> Any:
        r = self.get(url, params, **kw)
        try:
            return r.json()
        except ValueError as e:
            raise UpstreamError(f"{self.name}: invalid JSON", provider=self.name) from e
