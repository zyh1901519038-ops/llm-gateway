import secrets
from dataclasses import asdict, replace
from typing import Annotated
from uuid import uuid4

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response

from .gateway import Gateway
from .metrics import overview
from .models import (
    CachePatch,
    CacheStatus,
    ChaosPatch,
    KeyCreate,
    KeyPatch,
    LabRequest,
    RoutingPatch,
)
from .workload import CACHE_QUERIES, run_batch


async def require_admin(
    request: Request, authorization: Annotated[str | None, Header()] = None
):
    settings = request.app.state.gateway.settings
    if settings.admin_api_key is None and settings.public_demo_mode:
        return
    expected = f"Bearer {settings.admin_api_key}".encode()
    if not settings.admin_api_key or not secrets.compare_digest(
        (authorization or "").encode(), expected
    ):
        raise HTTPException(403, "Admin credentials required")


router = APIRouter(prefix="/api", dependencies=[Depends(require_admin)])


async def get_gateway(request: Request) -> Gateway:
    return request.app.state.gateway


Engine = Annotated[Gateway, Depends(get_gateway)]


@router.get("/overview")
async def overview_endpoint(gateway: Engine):
    return overview(gateway)


@router.get("/traces")
async def traces(
    gateway: Engine,
    key_id: str | None = None,
    provider: str | None = None,
    cache_status: CacheStatus | None = None,
    status_code: Annotated[int | None, Query(ge=100, le=599)] = None,
    search: Annotated[str | None, Query(max_length=500)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    return gateway.db.traces(
        {
            "key_id": key_id,
            "provider": provider,
            "cache_status": cache_status,
            "status_code": status_code,
            "search": search,
        },
        limit,
        offset,
    )


@router.get("/traces/{request_id}")
async def trace_detail(request_id: str, gateway: Engine):
    row = gateway.db.one("SELECT * FROM traces WHERE request_id=?", (request_id,))
    if row is None:
        raise HTTPException(404, "Trace not found")
    return gateway.db.decode_trace(row)


@router.get("/providers")
async def providers(gateway: Engine):
    return [provider.snapshot() for provider in gateway.router.providers.values()]


def find_provider(name: str, gateway: Gateway):
    provider = gateway.router.providers.get(name)
    if provider is None:
        raise HTTPException(404, "Provider not found")
    return provider


@router.post("/providers/{name}/chaos")
async def update_chaos(name: str, patch: ChaosPatch, gateway: Engine):
    provider = find_provider(name, gateway)
    provider.chaos = replace(provider.chaos, **patch.model_dump(exclude_unset=True))
    return provider.snapshot()


@router.post("/providers/{name}/reset-circuit")
async def reset_circuit(name: str, gateway: Engine):
    provider = find_provider(name, gateway)
    provider.breaker.reset()
    return provider.snapshot()


@router.get("/routing")
async def routing(gateway: Engine):
    return {"policy": gateway.router.policy, **asdict(gateway.router.circuit)}


@router.put("/routing")
async def update_routing(patch: RoutingPatch, gateway: Engine):
    changes = patch.model_dump(exclude_unset=True)
    gateway.router.policy = changes.pop("policy", gateway.router.policy)
    for field, value in changes.items():
        setattr(gateway.router.circuit, field, value)
    return await routing(gateway)


def public_key(key: dict):
    return dict(key, active=bool(key["active"]))


@router.get("/keys")
async def keys(gateway: Engine):
    return [public_key(key) for key in gateway.db.keys()]


@router.post("/keys", status_code=201)
async def create_key(body: KeyCreate, gateway: Engine):
    key_id = uuid4().hex
    secret = f"sk-gw-{secrets.token_urlsafe(32)}"
    with gateway.db.conn:
        gateway.db.add_key(key_id, secret, **body.model_dump())
    return {**public_key(gateway.db.key(key_id)), "api_key": secret}


@router.patch("/keys/{key_id}")
async def update_key(key_id: str, patch: KeyPatch, gateway: Engine):
    changes = patch.model_dump(exclude_unset=True)
    if changes.pop("reset_spend", False):
        changes["spent_usd"] = 0.0
    key = gateway.db.update_key(key_id, changes)
    if key is None:
        raise HTTPException(404, "Key not found")
    return public_key(key)


@router.delete("/keys/{key_id}", status_code=204)
async def delete_key(key_id: str, gateway: Engine):
    with gateway.db.conn:
        cursor = gateway.db.conn.execute("DELETE FROM keys WHERE id=?", (key_id,))
        if cursor.rowcount == 0:
            raise HTTPException(404, "Key not found")
    gateway.limiter.buckets.pop(key_id, None)
    return Response(status_code=204)


@router.get("/cache/stats")
async def cache_stats(gateway: Engine):
    return gateway.cache.stats()


@router.post("/cache/clear")
async def clear_cache(gateway: Engine):
    gateway.cache.clear()
    return gateway.cache.stats()


@router.put("/cache/config")
async def update_cache(patch: CachePatch, gateway: Engine):
    cache = gateway.cache
    cache.config = replace(cache.config, **patch.model_dump(exclude_unset=True))
    if not cache.config.enabled:
        cache.clear()
    return cache.stats()


@router.post("/lab/load-test")
async def load_test(body: LabRequest, gateway: Engine, request: Request):
    api_key = body.api_key
    if api_key is None and gateway.settings.public_demo_mode:
        api_key = (
            "sk-gw-demo-tight" if body.scenario == "rate_limit" else "sk-gw-demo-prod"
        )
    if not api_key or gateway.auth(f"Bearer {api_key}") is None:
        raise HTTPException(401, "A valid virtual API key is required")
    names = gateway.router.names(body.model)
    if not names:
        raise HTTPException(404, "Model not found")
    prompts = [
        CACHE_QUERIES[index % len(CACHE_QUERIES)][(index // len(CACHE_QUERIES)) % 2]
        for index in range(body.total_requests)
    ]
    async with gateway.lab_lock:
        primary = gateway.router.providers["primary-gpt4o"]
        token = None
        if body.scenario == "failover":
            if not primary.mock or primary.name not in names or len(names) < 2:
                raise HTTPException(
                    409, "Failover lab requires a mock primary and a fallback route"
                )
            token = gateway.router.lab_outage.set(primary.name)
        try:
            transport = httpx.ASGITransport(app=request.app)
            async with httpx.AsyncClient(
                transport=transport, base_url="http://aegis.internal"
            ) as client:
                result = await run_batch(
                    client,
                    prompts,
                    body.concurrency,
                    body.model,
                    api_key,
                    bypass=body.scenario != "mixed_cache",
                    priming_count=len(CACHE_QUERIES)
                    if body.scenario == "mixed_cache"
                    else 0,
                )
        finally:
            if token is not None:
                gateway.router.lab_outage.reset(token)
    return {"scenario": body.scenario, "concurrency": body.concurrency, **result}
