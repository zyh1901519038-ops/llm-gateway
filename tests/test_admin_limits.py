import asyncio

import httpx
import pytest
from conftest import auth, chat, trace

from backend.config import Settings
from backend.main import create_app
from backend.rate_limiter import RateLimiter

CHAT = "/v1/chat/completions"


async def create_key(client, **options):
    response = await client.post("/api/keys", json={"name": "temporary", **options})
    assert response.status_code == 201
    return response.json()


async def test_key_crud(client):
    keys = (await client.get("/api/keys")).json()
    assert [(key["rpm"], key["tpm"], key["budget_usd"]) for key in keys] == [
        (120, 80000, 50),
        (60, 40000, 15),
        (5, 2000, 0.05),
    ]
    key = await create_key(client, rpm=8)
    url = f"/api/keys/{key['id']}"
    headers = auth(key["api_key"])
    assert (
        await client.post(CHAT, json=chat("fast-route"), headers=headers)
    ).status_code == 200
    current = next(
        item
        for item in (await client.get("/api/keys")).json()
        if item["id"] == key["id"]
    )
    assert current["spent_usd"] > 0
    assert "api_key" not in current and "secret_hash" not in current
    patched = (
        await client.patch(
            url,
            json={
                "name": "changed",
                "rpm": 9,
                "tpm": 3000,
                "budget_usd": 2,
                "active": False,
                "reset_spend": True,
            },
        )
    ).json()
    assert patched["spent_usd"] == 0
    assert (patched["name"], patched["rpm"], patched["tpm"], patched["budget_usd"]) == (
        "changed",
        9,
        3000,
        2,
    )
    assert (await client.post(CHAT, json=chat(), headers=headers)).status_code == 401
    assert (await client.patch(url, json={"active": True})).json()["active"] is True
    assert (await client.delete(url)).status_code == 204
    assert (await client.delete(url)).status_code == 404
    assert (await client.patch(url, json={"rpm": 1})).status_code == 404
    assert (await client.post(CHAT, json=chat(), headers=headers)).status_code == 401


@pytest.mark.parametrize(
    "constraint,options,expected",
    [
        ("rpm_limit_exceeded", {"rpm": 1}, 1),
        ("tpm_limit_exceeded", {"tpm": 45, "rpm": 120}, 0),
        ("tpm_limit_exceeded", {"tpm": 170, "rpm": 120}, 2),
    ],
)
async def test_concurrent_rate_limits(client, constraint, options, expected):
    key = await create_key(client, **options)
    responses = await asyncio.gather(
        *(
            client.post(CHAT, json=chat("fast-route"), headers=auth(key["api_key"]))
            for _ in range(10)
        )
    )
    assert len([item for item in responses if item.status_code == 200]) == expected
    blocked = [item for item in responses if item.status_code == 429]
    assert len(blocked) == 10 - expected
    for response in blocked:
        assert int(response.headers["Retry-After"]) > 0
        error = response.json()["error"]
        assert (error["type"], error["code"]) == ("rate_limit_error", constraint)
    history = (
        await client.get(
            "/api/traces", params={"status_code": 429, "key_id": key["id"]}
        )
    ).json()
    assert history["total"] == len(blocked)
    assert all(item["error_code"] == constraint for item in history["items"])


def test_bucket_refills_and_reconciles_usage():
    now = [0]
    limiter = RateLimiter(lambda: now[0])
    assert limiter.admit("a", 2, 120, 100) is None
    assert limiter.admit("a", 2, 120, 31) == ("tpm_limit_exceeded", 6)
    limiter.reconcile("a", 100, 60)
    assert limiter.admit("a", 2, 120, 60) is None
    assert limiter.admit("a", 2, 120, 1) == ("rpm_limit_exceeded", 30)
    now[0] += 30
    assert limiter.admit("a", 2, 120, 60) is None
    assert limiter.admit("b", 2, 120, 120) is None


async def test_budget_enforced_and_traced(client):
    key = await create_key(client, budget_usd=0.000001)
    headers = auth(key["api_key"])
    accepted = await client.post(CHAT, json=chat("fast-route"), headers=headers)
    assert accepted.status_code == 200
    rejected = await client.post(CHAT, json=chat("fast-route"), headers=headers)
    assert rejected.status_code == 402
    assert rejected.json()["error"]["code"] == "budget_exceeded"
    assert (await trace(client, rejected))["error_code"] == "budget_exceeded"
    await client.patch("/api/keys/" + key["id"], json={"reset_spend": True})
    assert (
        await client.post(CHAT, json=chat("fast-route"), headers=headers)
    ).status_code == 200


async def test_overview_trace_filtering_and_cache_management(client):
    initial = (await client.get("/api/overview")).json()
    assert initial["total_requests"] == 0
    assert initial["p95_latency_ms"] is None
    assert len(initial["time_series"]) == 24
    await client.put("/api/cache/config", json={"ttl_seconds": 10, "max_entries": 2})
    for _ in range(2):
        await client.post(CHAT, json=chat("fast-route", "SQLite WAL checkpoint"))
    key = await create_key(client, budget_usd=0)
    await client.post(CHAT, json=chat("fast-route"), headers=auth(key["api_key"]))
    listing = (
        await client.get(
            "/api/traces",
            params={
                "key_id": "demo-prod",
                "provider": "fast-mini",
                "search": "sqlite",
                "status_code": 200,
                "limit": 1,
                "offset": 1,
            },
        )
    ).json()
    assert listing["total"] == 2
    assert len(listing["items"]) == 1
    assert listing["items"][0]["cache_status"] == "MISS"
    assert (
        await client.get("/api/traces", params={"cache_status": "HIT-EXACT"})
    ).json()["total"] == 1
    assert (await client.get("/api/traces/missing")).status_code == 404
    overview = (await client.get("/api/overview")).json()
    assert overview["total_requests"] == 3
    assert overview["success_rate"] == pytest.approx(2 / 3)
    assert overview["exact_cache_hits"] == 1
    assert overview["total_cost_usd"] == overview["total_saved_cost_usd"] > 0
    assert overview["p95_latency_ms"] >= overview["p50_latency_ms"]
    assert overview["time_series"][-1]["requests"] == 3
    assert (await client.get("/health")).json()["total_traces"] == 3
    assert (await client.post("/api/cache/clear")).json()["entries"] == 0
    await client.put("/api/cache/config", json={"enabled": False})
    response = await client.post(CHAT, json=chat("fast-route", "SQLite WAL checkpoint"))
    assert response.headers["X-Cache"] == "BYPASS"


@pytest.mark.parametrize(
    "method,path,payload,status",
    [
        ("PUT", "/api/cache/config", {"ttl_seconds": 0}, 422),
        ("PUT", "/api/cache/config", {"enabled": None}, 422),
        ("PUT", "/api/cache/config", {"similarity_threshold": 2}, 422),
        ("PUT", "/api/routing", {"policy": "random"}, 422),
        ("PUT", "/api/routing", {"half_open_max_calls": 0}, 422),
        ("POST", "/api/providers/fast-mini/chaos", {"force_status": 200}, 422),
        ("POST", "/api/providers/missing/reset-circuit", {}, 404),
        ("POST", "/api/keys", {"name": "x", "tpm": -1}, 422),
        ("POST", "/api/lab/load-test", {"total_requests": 101}, 422),
        ("POST", "/api/lab/load-test", {"concurrency": 21}, 422),
        ("POST", "/api/lab/load-test", {"api_key": "bad"}, 401),
    ],
)
async def test_admin_validation(client, method, path, payload, status):
    assert (await client.request(method, path, json=payload)).status_code == status


async def test_runtime_routing_changes(client):
    routing = await client.put(
        "/api/routing",
        json={
            "policy": "lowest_latency",
            "failure_threshold": 2,
            "half_open_max_calls": 3,
            "recovery_timeout_sec": 4,
        },
    )
    assert routing.json() == (await client.get("/api/routing")).json()
    assert routing.json()["half_open_max_calls"] == 3
    response = await client.post(CHAT, json=chat())
    assert response.headers["X-Gateway-Provider"] == "fast-mini"


@pytest.mark.parametrize("scenario", ["mixed_cache", "failover", "rate_limit"])
async def test_lab_scenarios(client, scenario):
    await client.put("/api/routing", json={"failure_threshold": 1})
    result = await client.post(
        "/api/lab/load-test",
        json={
            "scenario": scenario,
            "total_requests": 14,
            "concurrency": 2,
            "model": "fast-route" if scenario != "failover" else "gpt-4o-route",
        },
    )
    assert result.status_code == 200
    summary = result.json()
    assert summary["scenario"] == scenario
    assert summary["total_requests"] == 14
    assert summary["p95_latency_ms"] >= summary["p50_latency_ms"]
    if scenario == "mixed_cache":
        assert summary["cache_hit_rate"] > 0
    elif scenario == "failover":
        assert summary["fallback_recovery_rate"] == 1
        assert summary["provider_counts"] == {"backup-deepseek": 14}
        assert (await client.get("/api/providers")).json()[0]["chaos"][
            "force_status"
        ] is None
    else:
        assert summary["rate_limited_count"] == summary["status_429_count"] == 9


async def test_wal_seeding_and_key_persistence(tmp_path):
    settings = Settings(str(tmp_path / "persistent.db"))
    for initial in (True, False):
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            db = app.state.gateway.db
            assert db.one("PRAGMA journal_mode")["journal_mode"] == "wal"
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://test",
            ) as client:
                assert (await client.get("/health")).json()["total_traces"] == 60
                if initial:
                    key = await create_key(client)
                    await client.delete("/api/keys/demo-dev")
                else:
                    listing = (await client.get("/api/keys")).json()
                    assert len(listing) == 3
                    assert key["id"] in {item["id"] for item in listing}
                    assert db.auth(key["api_key"])["id"] == key["id"]
                    assert db.auth("sk-gw-demo-dev") is None


async def test_concurrent_charge_and_trace_transaction(client):
    key = await create_key(client, rpm=30)
    responses = await asyncio.gather(
        *(
            client.post(
                CHAT,
                json=chat("fast-route"),
                headers={**auth(key["api_key"]), "X-Cache-Bypass": "true"},
            )
            for _ in range(20)
        )
    )
    assert all(response.status_code == 200 for response in responses)
    rows = (await client.get("/api/traces", params={"key_id": key["id"]})).json()
    assert rows["total"] == 20
    updated = next(
        item
        for item in (await client.get("/api/keys")).json()
        if item["id"] == key["id"]
    )
    assert updated["spent_usd"] == pytest.approx(
        sum(row["cost_usd"] for row in rows["items"])
    )
