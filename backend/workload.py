import asyncio
from time import perf_counter

import httpx

from .metrics import summarize_batch
from .router import elapsed_ms

CACHE_QUERIES = (
    (
        "Explain how a circuit breaker recovers after upstream failures.",
        "Please describe how a circuit breaker recovers after repeated upstream failures.",
    ),
    (
        "Explain SQLite WAL mode and checkpoint scheduling.",
        "Could you explain SQLite WAL mode and automatic checkpoint scheduling?",
    ),
    ("解释一下语义缓存相似度阈值与过期时间", "请说明语义缓存相似度阈值与过期时间设置"),
    (
        "Describe request concurrency using Python async semaphores.",
        "Please explain request concurrency using Python async semaphore limits.",
    ),
    (
        "Explain token bucket rate limiting for API requests.",
        "Could you describe token bucket rate limiting for incoming API requests?",
    ),
    (
        "Explain weighted provider routing and automatic failover.",
        "Please describe weighted provider routing and automatic failover logic.",
    ),
)


async def run_batch(
    client: httpx.AsyncClient,
    prompts: list[str],
    concurrency: int,
    model: str,
    api_key: str | None,
    *,
    bypass: bool = False,
    priming_count: int = 0,
):
    semaphore = asyncio.Semaphore(concurrency)
    headers = {"X-Cache-Bypass": "true"} if bypass else {}
    if api_key is not None:
        headers["Authorization"] = f"Bearer {api_key}"

    async def request(prompt: str):
        async with semaphore:
            start = perf_counter()
            response = await client.post(
                "/v1/chat/completions",
                headers=headers,
                json={
                    "model": model,
                    "messages": [{"role": "user", "content": prompt}],
                },
            )
            latency = elapsed_ms(start)
        error = response.json().get("error", {})
        return {
            "status_code": response.status_code,
            "cache_status": response.headers.get("X-Cache", "BYPASS"),
            "provider": response.headers.get("X-Gateway-Provider"),
            "fallback_count": int(
                response.headers.get("X-Gateway-Fallback-Count", "0")
            ),
            "latency_ms": latency,
            "rate_limited": error.get("code")
            in {"rpm_limit_exceeded", "tpm_limit_exceeded"},
        }

    started = perf_counter()
    results = []
    if priming_count:
        results.extend(
            await asyncio.gather(
                *(request(prompt) for prompt in prompts[:priming_count])
            )
        )
    results.extend(
        await asyncio.gather(*(request(prompt) for prompt in prompts[priming_count:]))
    )
    return summarize_batch(results, perf_counter() - started)
