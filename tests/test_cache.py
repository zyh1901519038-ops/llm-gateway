import numpy as np
import pytest
from conftest import auth, chat, trace

from backend.cache import CacheQuery, ResponseCache, vectorize
from backend.models import ChatRequest
from backend.workload import CACHE_QUERIES

CHAT = "/v1/chat/completions"


@pytest.mark.parametrize("pair", CACHE_QUERIES)
def test_english_and_chinese_vector_similarity(pair):
    left, right = map(vectorize, pair)
    assert np.linalg.norm(left) == pytest.approx(1)
    assert 0.85 <= np.dot(left, right) < 0.999


@pytest.mark.parametrize("pair", [CACHE_QUERIES[0], CACHE_QUERIES[2]])
async def test_semantic_hit(client, pair):
    first = await client.post(CHAT, json=chat("fast-route", pair[0]))
    second = await client.post(CHAT, json=chat("fast-route", pair[1]))
    assert first.headers["X-Cache"] == "MISS"
    assert second.headers["X-Cache"] == "HIT-SEMANTIC"
    assert first.json()["id"] != second.json()["id"]
    assert first.json()["choices"] == second.json()["choices"]
    row = await trace(client, second)
    assert 0.85 <= row["similarity"] <= 1.0
    assert row["cost_usd"] == 0
    assert row["saved_cost_usd"] > 0


async def test_disjoint_prompts_miss(client):
    first = await client.post(
        CHAT, json=chat("fast-route", "Design an industrial hydraulic crane")
    )
    second = await client.post(
        CHAT, json=chat("fast-route", "How does SQLite WAL mode work?")
    )
    assert first.headers["X-Cache"] == second.headers["X-Cache"] == "MISS"
    assert first.json()["choices"] != second.json()["choices"]


async def test_exact_normalization_and_budget_savings(client):
    first = await client.post(CHAT, json=chat("fast-route", "Explain   SQLite WAL."))
    same = await client.post(CHAT, json=chat("fast-route", " Explain SQLite WAL. "))
    assert same.headers["X-Cache"] == "HIT-EXACT"
    first_trace, second_trace = await trace(client, first), await trace(client, same)
    assert second_trace["saved_cost_usd"] == first_trace["cost_usd"]
    assert second_trace["cost_usd"] == 0
    prod = (await client.get("/api/keys")).json()[0]
    assert prod["spent_usd"] == first_trace["cost_usd"]


@pytest.mark.parametrize(
    "variant", ["key", "model", "temperature", "context", "max_tokens"]
)
async def test_cache_partitions(client, variant):
    payload = chat("fast-route")
    await client.post(CHAT, json=payload)
    headers = {}
    if variant == "key":
        headers = auth("sk-gw-demo-dev")
    elif variant == "model":
        payload["model"] = "fast-mini"
    elif variant == "context":
        payload["messages"].insert(
            0, {"role": "system", "content": "Answer in Spanish"}
        )
    elif variant == "max_tokens":
        payload["max_tokens"] = 5
    else:
        payload["temperature"] = 0
    response = await client.post(CHAT, json=payload, headers=headers)
    assert response.headers["X-Cache"] == "MISS"
    if variant == "max_tokens":
        assert response.json()["choices"][0]["finish_reason"] == "length"
        assert response.json()["usage"]["completion_tokens"] <= 5


async def test_bypass_skips_read_and_write(client):
    payload = chat("fast-route")
    first = await client.post(CHAT, json=payload, headers={"X-Cache-Bypass": "true"})
    second = await client.post(CHAT, json=payload)
    third = await client.post(CHAT, json=payload, headers={"X-Cache-Bypass": "TRUE"})
    fourth = await client.post(CHAT, json=payload)
    assert [item.headers["X-Cache"] for item in (first, second, third, fourth)] == [
        "BYPASS",
        "MISS",
        "BYPASS",
        "HIT-EXACT",
    ]
    stats = (await client.get("/api/cache/stats")).json()
    assert stats["exact_hits"] == 1
    assert stats["misses"] == 1
    assert stats["bypasses"] == 2


def make_query(text):
    return CacheQuery.from_request("prod", ChatRequest(**chat(text=text)))


def test_ttl_expires_exact_and_semantic_together():
    now = [5.0]
    cache = ResponseCache(lambda: now[0])
    cache.config.ttl_seconds = 3
    left, right = map(make_query, CACHE_QUERIES[0])
    cache.put(left, {}, "fast-mini", 0.1, cache.generation)
    now[0] += 2.99
    assert cache.lookup(right)[0] == "HIT-SEMANTIC"
    now[0] += 0.01
    assert cache.lookup(left)[0] == cache.lookup(right)[0] == "MISS"
    assert cache.stats()["entries"] == 0


def test_lru_prefers_exact_and_semantic_read_entries():
    cache = ResponseCache()
    cache.config.max_entries = 2
    first, paraphrase = map(make_query, CACHE_QUERIES[0])
    second = make_query("flamingos around wetlands")
    third = make_query("build a hydraulic crane")
    for query in (first, second):
        cache.put(query, {}, "fast-mini", 0.1, cache.generation)
    assert cache.lookup(paraphrase)[0] == "HIT-SEMANTIC"
    cache.put(third, {}, "fast-mini", 0.1, cache.generation)
    assert cache.lookup(first)[0] == cache.lookup(third)[0] == "HIT-EXACT"
    assert cache.lookup(second)[0] == "MISS"


def test_clear_prevents_stale_inflight_repopulation():
    cache = ResponseCache()
    generation = cache.generation
    cache.clear()
    cache.put(make_query("initial"), {}, "fast-mini", 0.1, generation)
    assert cache.stats()["entries"] == 0
