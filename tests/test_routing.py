import asyncio
from collections import Counter
from dataclasses import replace

import httpx
import pytest
from conftest import chat, trace

from backend.circuit_breaker import CircuitBreaker, CircuitConfig
from backend.router import Router

CHAT = "/v1/chat/completions"
CHAOS = "/api/providers/primary-gpt4o/chaos"


def test_breaker_opens_probes_and_closes():
    now = [10.0]
    breaker = CircuitBreaker(CircuitConfig(3, 15.0, 2), lambda: now[0])
    for index in range(3):
        breaker.finish(breaker.acquire(), 100, f"error {index}")
    assert breaker.state == "OPEN"
    assert breaker.opened_at
    assert breaker.last_failure_reason == "error 2"
    assert breaker.acquire() is None
    now[0] += 15
    first, second = breaker.acquire(), breaker.acquire()
    assert breaker.state == "HALF_OPEN"
    assert breaker.acquire() is None
    breaker.finish(first, 125)
    assert breaker.state == "HALF_OPEN"
    breaker.finish(second, 75)
    assert breaker.state == "CLOSED"
    assert breaker.ewma_latency_ms == 115
    assert breaker.consecutive_failures == 0


def test_breaker_failed_probe_reopens_and_ignores_stale_success():
    clock = [0.0]
    breaker = CircuitBreaker(CircuitConfig(1, 1, 2), lambda: clock[0])
    breaker.finish(breaker.acquire(), 10, "outage")
    clock[0] += 1
    first, second = breaker.acquire(), breaker.acquire()
    breaker.finish(first, 10, "probe failed")
    breaker.finish(second, 5)
    assert breaker.state == "OPEN"
    assert breaker.last_failure_reason == "probe failed"
    assert breaker.ewma_latency_ms is None
    clock[0] += 1
    next_probe = breaker.acquire()
    breaker.abandon(next_probe)
    assert breaker.acquire() == next_probe


def test_breaker_consecutive_success_resets_failures():
    breaker = CircuitBreaker(CircuitConfig(failure_threshold=2))
    breaker.finish(breaker.acquire(), 10, "outage")
    breaker.finish(breaker.acquire(), 10)
    breaker.finish(breaker.acquire(), 10, "outage")
    assert breaker.state == "CLOSED"
    assert breaker.consecutive_failures == 1


@pytest.mark.parametrize(
    "model,name",
    [
        ("gpt-4o-route", "primary-gpt4o"),
        ("deepseek-route", "backup-deepseek"),
        ("fast-route", "fast-mini"),
    ],
)
def test_priority_routes(model, name):
    router = Router(None, True, 1)
    assert router.choose(list(router.names(model))).name == name


def test_weighted_routing_filters_failures_and_respects_weights(monkeypatch):
    import random

    router = Router(None, True, 1)
    router.policy = "weighted"
    names = list(router.providers)
    deterministic = random.Random(23)
    monkeypatch.setattr("backend.router.random.choices", deterministic.choices)
    counts = Counter(router.choose(names).name for _ in range(1000))
    assert 440 < counts["primary-gpt4o"] < 560
    assert 300 < counts["backup-deepseek"] < 400
    assert 100 < counts["fast-mini"] < 200
    router.providers["primary-gpt4o"].chaos.enabled = False
    assert all(router.choose(names).name != "primary-gpt4o" for _ in range(30))


def test_lowest_latency_uses_ewma_when_available():
    router = Router(None, True, 1)
    router.policy = "lowest_latency"
    names = list(router.providers)
    assert router.choose(names).name == "fast-mini"
    router.providers["fast-mini"].breaker.ewma_latency_ms = 250
    router.providers["primary-gpt4o"].breaker.ewma_latency_ms = 10
    assert router.choose(names).name == "primary-gpt4o"


@pytest.mark.parametrize("status", [429, 502, 503, 504])
async def test_chaos_fallback_attempt_chain(client, status):
    await client.post(CHAOS, json={"force_status": status})
    response = await client.post(CHAT, json=chat(), headers={"X-Cache-Bypass": "true"})
    assert response.status_code == 200
    assert response.headers["X-Gateway-Provider"] == "backup-deepseek"
    assert response.headers["X-Gateway-Fallback-Count"] == "1"
    row = await trace(client, response)
    assert [attempt["status"] for attempt in row["attempts"]] == [status, 200]
    assert row["attempts"][0]["error"] == "Injected upstream failure"
    assert row["attempts"][0]["latency_ms"] >= 100
    assert row["attempts"][0]["circuit_state"] == "CLOSED"
    assert row["fallback_count"] == 1


async def test_circuit_skips_open_provider_and_reset(client):
    await client.put("/api/routing", json={"failure_threshold": 1})
    await client.post(CHAOS, json={"error_rate": 1, "extra_latency_ms": 150})
    payload = chat(stream=True)
    headers = {"X-Cache-Bypass": "true"}
    first = await client.post(CHAT, json=payload, headers=headers)
    next_response = await client.post(CHAT, json=payload, headers=headers)
    first_trace = await trace(client, first)
    next_trace = await trace(client, next_response)
    assert first_trace["attempts"][0]["circuit_state_after"] == "OPEN"
    assert [row["provider"] for row in next_trace["attempts"]] == ["backup-deepseek"]
    assert next_trace["ttft_ms"] < first_trace["ttft_ms"]
    await client.post(CHAOS, json={"error_rate": 0, "extra_latency_ms": 0})
    reset = await client.post("/api/providers/primary-gpt4o/reset-circuit")
    assert reset.json()["circuit_state"] == "CLOSED"
    response = await client.post(CHAT, json=chat(), headers=headers)
    assert response.headers["X-Gateway-Provider"] == "primary-gpt4o"


async def test_disabled_and_unavailable_providers(client):
    for name in ("primary-gpt4o", "backup-deepseek", "fast-mini"):
        await client.post(f"/api/providers/{name}/chaos", json={"enabled": False})
    response = await client.post(CHAT, json=chat())
    assert response.status_code == 503
    assert (await trace(client, response))["attempts"] == []
    assert (await client.get("/health")).json()["status"] == "degraded"


async def test_simultaneous_failures_do_not_extend_cooldown(client):
    await client.put("/api/routing", json={"failure_threshold": 2})
    await client.post(CHAOS, json={"force_status": 502})
    calls = [
        client.post(CHAT, json=chat(), headers={"X-Cache-Bypass": "true"})
        for _ in range(10)
    ]
    responses = await asyncio.gather(*calls)
    assert all(response.status_code == 200 for response in responses)
    providers = (await client.get("/api/providers")).json()
    primary = providers[0]
    assert primary["circuit_state"] == "OPEN"
    assert primary["consecutive_failures"] == 2
    assert primary["attempts"] == primary["failures"] == 10
    assert (
        len({response.headers["X-Gateway-Request-Id"] for response in responses}) == 10
    )


async def test_timeout_falls_back_to_next_provider():
    async with httpx.AsyncClient() as client:
        router = Router(client, True, 0.15)
        primary = router.providers["primary-gpt4o"]
        primary.spec = replace(primary.spec, base_latency_ms=500)
        backup = router.providers["backup-deepseek"]
        backup.spec = replace(backup.spec, base_latency_ms=10)
        from backend.models import ChatRequest

        records = []
        attempt, _, events = await router.start(ChatRequest(**chat()), records)
        await events.aclose()
        attempt.finish()
    assert [(record["provider"], record["status"]) for record in records] == [
        ("primary-gpt4o", 504),
        ("backup-deepseek", 200),
    ]
