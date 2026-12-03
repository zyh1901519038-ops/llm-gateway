from time import time

from .db import Database
from .providers import SPECS

DEMO_KEYS = (
    ("demo-prod", "sk-gw-demo-prod", "Production", 120, 80000, 50.0),
    ("demo-dev", "sk-gw-demo-dev", "Development", 60, 40000, 15.0),
    ("demo-tight", "sk-gw-demo-tight", "Rate-limit demo", 5, 2000, 0.05),
)

PROMPTS = (
    "Explain SQLite WAL mode.",
    "How does semantic caching work?",
    "How does a circuit breaker recover?",
    "Explain rate limiting with a token bucket.",
    "如何使用异步并发？",
    "How should I measure gateway TTFT?",
)


def seed(db: Database, demo_keys: bool, demo_traces: bool):
    with db.conn:
        # A write first serializes the initialization check across app startups.
        db.conn.execute("BEGIN IMMEDIATE")
        if demo_keys and not db.one("SELECT name FROM metadata WHERE name='demo_keys'"):
            for key in DEMO_KEYS:
                db.add_key(*key)
            db.conn.execute("INSERT INTO metadata VALUES ('demo_keys')")
        if demo_traces and not db.one("SELECT 1 FROM traces LIMIT 1"):
            now = time()
            primary, backup, fast = SPECS
            for index in range(60):
                kind = index % 10
                blocked = kind == 9
                fallback = kind in {7, 8}
                cache = (
                    "HIT-EXACT"
                    if kind in {3, 4}
                    else "HIT-SEMANTIC"
                    if kind == 5
                    else "MISS"
                )
                cached = cache.startswith("HIT")
                provider = backup if fallback else fast if kind == 6 else primary
                latency = (
                    0.8 if blocked or cached else provider.base_latency_ms + index % 17
                )
                attempts = []
                if fallback:
                    attempts.append(
                        {
                            "provider": primary.name,
                            "model": primary.model,
                            "status": 502,
                            "status_code": 502,
                            "latency_ms": 124.0,
                            "error": "Injected upstream failure",
                            "circuit_state": "CLOSED",
                            "circuit_state_after": "OPEN" if kind == 8 else "CLOSED",
                        }
                    )
                    latency += 124
                if not cached and not blocked:
                    attempts.append(
                        {
                            "provider": provider.name,
                            "model": provider.model,
                            "status": 200,
                            "status_code": 200,
                            "latency_ms": latency - (124 if fallback else 0),
                            "error": None,
                            "circuit_state": "CLOSED",
                            "circuit_state_after": "CLOSED",
                        }
                    )
                prompt, completion = (
                    (0, 0) if blocked else (16 + index % 8, 63 + index % 30)
                )
                cost = (
                    prompt * provider.input_per_million
                    + completion * provider.output_per_million
                ) / 1e6
                db.save_trace(
                    {
                        "request_id": f"seed-{index:03}",
                        "created_at": now - (60 - index) * 360,
                        "key_id": "demo-tight" if blocked else DEMO_KEYS[index % 2][0],
                        "model": "fast-route" if kind == 6 else "gpt-4o-route",
                        "provider": None if blocked else provider.name,
                        "upstream_model": None if blocked else provider.model,
                        "status_code": 429 if blocked else 200,
                        "cache_status": "BYPASS" if blocked else cache,
                        "similarity": 0.88 + (index % 6) / 100
                        if cache == "HIT-SEMANTIC"
                        else None,
                        "stream": bool(index % 4 == 0),
                        "latency_ms": latency,
                        "ttft_ms": None if blocked else latency * 0.85,
                        "prompt_tokens": prompt,
                        "completion_tokens": completion,
                        "total_tokens": prompt + completion,
                        "cost_usd": 0 if cached else cost,
                        "saved_cost_usd": cost if cached else 0,
                        "fallback_count": int(fallback),
                        "attempts": attempts,
                        "request_preview": PROMPTS[index % len(PROMPTS)],
                        "response_preview": ""
                        if blocked
                        else (
                            "Measure the gateway request time and track upstream behavior under load."
                        ),
                        "error_code": "rpm_limit_exceeded" if blocked else None,
                    }
                )
