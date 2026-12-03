from typing import Annotated

from fastapi import APIRouter, Header, Request
from fastapi.responses import JSONResponse

from .gateway import error_body
from .models import ChatRequest
from .router import GROUPS

router = APIRouter()


@router.get("/health")
async def health(request: Request):
    gateway = request.app.state.gateway
    providers = [provider.snapshot() for provider in gateway.router.providers.values()]
    row = gateway.db.one(
        "SELECT count(*) AS total, "
        "coalesce(sum(cache_status IN ('HIT-EXACT', 'HIT-SEMANTIC')), 0) AS hits FROM traces"
    )
    return {
        "status": "ok"
        if any(provider["healthy"] for provider in providers)
        else "degraded",
        "public_demo_mode": gateway.settings.public_demo_mode,
        "providers": providers,
        "cache_hit_rate": row["hits"] / row["total"] if row["total"] else 0.0,
        "total_traces": row["total"],
    }


@router.get("/v1/models")
async def models(
    request: Request, authorization: Annotated[str | None, Header()] = None
):
    gateway = request.app.state.gateway
    if gateway.auth(authorization) is None:
        return JSONResponse(
            error_body(
                "Invalid or missing API key", "authentication_error", "invalid_api_key"
            ),
            status_code=401,
        )
    return {
        "object": "list",
        "data": [
            {"id": model, "object": "model", "created": 0, "owned_by": "aegis"}
            for model in (*GROUPS, *gateway.router.providers)
        ],
    }


@router.post("/v1/chat/completions")
async def complete(
    body: ChatRequest,
    request: Request,
    authorization: Annotated[str | None, Header()] = None,
    x_cache_bypass: Annotated[str | None, Header()] = None,
):
    return await request.app.state.gateway.complete(
        body, authorization, (x_cache_bypass or "").strip().lower() == "true"
    )
