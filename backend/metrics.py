from collections import Counter
from time import time

import numpy as np


def ratio(numerator: int, denominator: int) -> float:
    return numerator / denominator if denominator else 0.0


def percentile(values, q: int) -> float | None:
    return float(np.percentile(values, q)) if len(values) else None


def overview(gateway) -> dict:
    db = gateway.db
    stats = db.one("""
        SELECT count(*) AS total_requests,
               count(CASE WHEN status_code BETWEEN 200 AND 299 THEN 1 END) AS successes,
               count(CASE WHEN cache_status='HIT-EXACT' THEN 1 END) AS exact_cache_hits,
               count(CASE WHEN cache_status='HIT-SEMANTIC' THEN 1 END) AS semantic_cache_hits,
               count(CASE WHEN fallback_count>0 THEN 1 END) AS fallback_requests,
               count(CASE WHEN fallback_count>0 AND status_code BETWEEN 200 AND 299 THEN 1 END)
                   AS recovered_requests,
               coalesce(sum(fallback_count), 0) AS fallback_count,
               coalesce(sum(cost_usd), 0) AS total_cost_usd,
               coalesce(sum(saved_cost_usd), 0) AS total_saved_cost_usd,
               count(CASE WHEN error_code IN ('rpm_limit_exceeded', 'tpm_limit_exceeded') THEN 1 END)
                   AS rate_limited_count
        FROM traces
    """)
    latency = db.rows(
        "SELECT latency_ms, ttft_ms FROM traces WHERE status_code BETWEEN 200 AND 299"
    )
    values = [row["latency_ms"] for row in latency]
    ttft = [row["ttft_ms"] for row in latency if row["ttft_ms"] is not None]
    last_hour = int(time()) // 3600
    buckets = db.rows(
        """
        SELECT CAST(created_at / 3600 AS INTEGER) AS hour, count(*) AS requests,
               sum(status_code BETWEEN 200 AND 299) AS successes,
               sum(cache_status IN ('HIT-EXACT', 'HIT-SEMANTIC')) AS cache_hits,
               sum(cost_usd) AS cost_usd
        FROM traces WHERE created_at >= ? GROUP BY hour
    """,
        ((last_hour - 23) * 3600,),
    )
    by_hour = {row["hour"]: row for row in buckets}
    total = stats["total_requests"]
    return {
        **stats,
        "success_rate": ratio(stats["successes"], total),
        "exact_cache_hit_rate": ratio(stats["exact_cache_hits"], total),
        "semantic_cache_hit_rate": ratio(stats["semantic_cache_hits"], total),
        "cache_hit_rate": ratio(
            stats["exact_cache_hits"] + stats["semantic_cache_hits"], total
        ),
        "fallback_recovery_rate": ratio(
            stats["recovered_requests"], stats["fallback_requests"]
        ),
        "p50_latency_ms": percentile(values, 50),
        "p95_latency_ms": percentile(values, 95),
        "p50_ttft_ms": percentile(ttft, 50),
        "p95_ttft_ms": percentile(ttft, 95),
        "time_series": [
            {
                "timestamp": hour * 3600,
                **{
                    field: by_hour.get(hour, {}).get(field, 0)
                    for field in ("requests", "successes", "cache_hits", "cost_usd")
                },
            }
            for hour in range(last_hour - 23, last_hour + 1)
        ],
        "providers": [
            provider.snapshot() for provider in gateway.router.providers.values()
        ],
    }


def summarize_batch(results: list[dict], duration_sec: float):
    statuses = Counter(result["status_code"] for result in results)
    cache = Counter(result["cache_status"] for result in results)
    providers = Counter(result["provider"] for result in results if result["provider"])
    latencies = [
        item["latency_ms"] for item in results if 200 <= item["status_code"] < 300
    ]
    fallback_requests = sum(result["fallback_count"] > 0 for result in results)
    return {
        "total_requests": len(results),
        "successful_requests": sum(
            200 <= item["status_code"] < 300 for item in results
        ),
        "status_counts": dict(statuses),
        "cache_counts": dict(cache),
        "provider_counts": dict(providers),
        "cache_hit_rate": ratio(
            cache["HIT-EXACT"] + cache["HIT-SEMANTIC"], len(results)
        ),
        "fallback_count": sum(result["fallback_count"] for result in results),
        "fallback_requests": fallback_requests,
        "fallback_recovery_rate": ratio(
            sum(
                result["fallback_count"] > 0 and 200 <= result["status_code"] < 300
                for result in results
            ),
            fallback_requests,
        ),
        "status_429_count": statuses[429],
        "rate_limited_count": sum(result["rate_limited"] for result in results),
        "p50_latency_ms": percentile(latencies, 50),
        "p95_latency_ms": percentile(latencies, 95),
        "duration_sec": duration_sec,
        "requests_per_second": len(results) / duration_sec,
    }
