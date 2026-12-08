"""HTTP API. Run with `gravit serve`."""

from __future__ import annotations

import os
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import __version__
from .gateway import Gateway
from .models import GravitError

_STATUS = {
    "tool_not_found": 404,
    "run_not_found": 404,
    "invalid_arguments": 422,
    "budget_exceeded": 402,
    "insufficient_funds": 402,
    "provider_unavailable": 503,
    "upstream_error": 502,
}


class RunBody(BaseModel):
    args: dict[str, Any] = Field(default_factory=dict)
    use_cache: bool = True


class RouteBody(BaseModel):
    capability: str
    args: dict[str, Any] = Field(default_factory=dict)
    prefer: str = "cheapest"


class LimitsBody(BaseModel):
    max_per_run_usd: float | None = None
    daily_limit_usd: float | None = None


class TopupBody(BaseModel):
    usd: float


def create_app(gateway: Gateway | None = None) -> FastAPI:
    gw = gateway or Gateway()
    app = FastAPI(
        title="Gravit",
        version=__version__,
        description="Agent-native financial data gateway: discover, compare and run finance tools from one wallet.",
    )
    token = os.environ.get("GRAVIT_API_KEY")

    def auth(authorization: str | None = Header(default=None)) -> None:
        if token and authorization != f"Bearer {token}":
            raise HTTPException(401, "Missing or invalid bearer token")

    @app.exception_handler(GravitError)
    async def _err(_: Request, e: GravitError) -> JSONResponse:
        return JSONResponse(e.to_dict(), status_code=_STATUS.get(e.code, 400))

    @app.get("/v1/health")
    def health() -> dict[str, Any]:
        return {"ok": True, "version": __version__, "tools": len(gw.registry.tools)}

    deps = [Depends(auth)]

    @app.get("/v1/discover", dependencies=deps)
    def discover(q: str = "", capability: str | None = None, limit: int = 10, include_unavailable: bool = False):
        return gw.discover(q, capability, limit, include_unavailable)

    @app.get("/v1/capabilities", dependencies=deps)
    def capabilities():
        return gw.capabilities()

    @app.get("/v1/tools/{tool_id}", dependencies=deps)
    def inspect(tool_id: str):
        return gw.inspect(tool_id)

    @app.get("/v1/compare/{capability}", dependencies=deps)
    def compare(capability: str):
        return gw.compare(capability)

    @app.post("/v1/tools/{tool_id}/run", dependencies=deps)
    def run(tool_id: str, body: RunBody):
        return gw.run(tool_id, body.args, body.use_cache)

    @app.post("/v1/route", dependencies=deps)
    def route(body: RouteBody):
        return gw.route(body.capability, body.args, body.prefer)

    @app.get("/v1/runs", dependencies=deps)
    def runs(limit: int = 20, tool_id: str | None = None):
        return gw.list_runs(limit, tool_id)

    @app.get("/v1/runs/{run_id}", dependencies=deps)
    def get_run(run_id: str):
        return gw.get_run(run_id)

    @app.get("/v1/registry")
    def registry():
        """Public, machine-readable tool catalogue (no auth)."""
        return gw.registry_export()

    @app.get("/v1/wallet", dependencies=deps)
    def wallet():
        return gw.wallet.status()

    @app.get("/v1/wallet/history", dependencies=deps)
    def history(limit: int = 20):
        return {"entries": gw.wallet.history(limit)}

    @app.post("/v1/wallet/limits", dependencies=deps)
    def limits(body: LimitsBody):
        return gw.wallet.set_limits(body.max_per_run_usd, body.daily_limit_usd)

    @app.post("/v1/wallet/topup", dependencies=deps)
    def topup(body: TopupBody):
        if body.usd <= 0:
            raise HTTPException(422, "usd must be positive")
        return gw.wallet.topup(body.usd, note="api topup")

    return app
