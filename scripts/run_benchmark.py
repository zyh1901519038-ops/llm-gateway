"""Run four isolated workloads against the real FastAPI ASGI request path."""

import argparse
import asyncio
import json
import os
import platform
import sys
from contextlib import asynccontextmanager, contextmanager
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

import httpx

from backend.config import Settings
from backend.main import create_app
from backend.metrics import summarize_batch
from backend.workload import CACHE_QUERIES, run_batch

MODEL = "gpt-4o-route"
PROD = "sk-gw-demo-prod"
TIGHT = "sk-gw-demo-tight"


@contextmanager
def simulated_providers():
    names = [
        f"{prefix}_{suffix}"
        for prefix in ("OPENAI", "DEEPSEEK", "MINI")
        for suffix in ("API_KEY", "MODEL", "BASE_URL")
    ]
    previous = {name: os.environ.pop(name) for name in names if name in os.environ}
    try:
        yield
    finally:
        os.environ.update(previous)


@asynccontextmanager
async def isolated_client(db_path: Path):
    app = create_app(Settings(db_path=str(db_path), seed_demo_data=False))
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://benchmark",
        ) as client,
    ):
        yield client


async def benchmark(total: int, concurrency: int) -> dict:
    scenarios = {}
    prompts = [CACHE_QUERIES[i % len(CACHE_QUERIES)][0] for i in range(total)]
    with (
        TemporaryDirectory(prefix="aegis-benchmark-") as temporary,
        simulated_providers(),
    ):
        workspace = Path(temporary)
        async with isolated_client(workspace / "baseline.db") as client:
            scenarios["baseline_direct"] = await run_batch(
                client,
                prompts,
                concurrency,
                "primary-gpt4o",
                PROD,
                bypass=True,
            )

        async with isolated_client(workspace / "cache.db") as client:
            # Warm one copy of each fixture before issuing the measured paired queries.
            warm = await run_batch(
                client, prompts[: len(CACHE_QUERIES)], concurrency, MODEL, PROD
            )
            assert warm["successful_requests"] == len(CACHE_QUERIES)
            paired = [
                CACHE_QUERIES[i % len(CACHE_QUERIES)][(i // len(CACHE_QUERIES)) % 2]
                for i in range(total)
            ]
            scenarios["dual_layer_cache"] = await run_batch(
                client, paired, concurrency, MODEL, PROD
            )

        async with isolated_client(workspace / "failover.db") as client:
            response = await client.post(
                "/api/providers/primary-gpt4o/chaos", json={"force_status": 502}
            )
            response.raise_for_status()
            started = perf_counter()
            # Three sequential failures make the transition observable before the concurrent burst.
            cold = await run_batch(client, prompts[:3], 1, MODEL, PROD, bypass=True)
            remaining = await run_batch(
                client, prompts[3:], concurrency, MODEL, PROD, bypass=True
            )
            duration = perf_counter() - started
            history = (await client.get("/api/traces", params={"limit": 100})).json()[
                "items"
            ]
            scenarios["primary_outage"] = {
                **summarize_batch(
                    [dict(row, rate_limited=False) for row in history], duration
                ),
                "latency_source": "gateway trace",
                "pre_open_fallback_p50_ms": cold["p50_latency_ms"],
                "post_open_p50_ms": remaining["p50_latency_ms"],
                "primary_attempts": sum(
                    attempt["provider"] == "primary-gpt4o"
                    for row in history
                    for attempt in row["attempts"]
                ),
                "primary_circuit_state": (await client.get("/api/providers")).json()[0][
                    "circuit_state"
                ],
            }

        async with isolated_client(workspace / "burst.db") as client:
            scenarios["rate_limit_burst"] = await run_batch(
                client,
                prompts,
                concurrency,
                MODEL,
                TIGHT,
                bypass=True,
            )

    assert scenarios["baseline_direct"]["successful_requests"] == total
    assert scenarios["dual_layer_cache"]["cache_counts"].get("HIT-EXACT", 0)
    assert scenarios["dual_layer_cache"]["cache_counts"].get("HIT-SEMANTIC", 0)
    assert scenarios["primary_outage"]["primary_attempts"] == 3
    assert scenarios["primary_outage"]["primary_circuit_state"] == "OPEN"
    assert scenarios["primary_outage"]["successful_requests"] == total
    assert scenarios["rate_limit_burst"]["rate_limited_count"] == total - 5
    return {
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "python": platform.python_version(),
        "platform": platform.platform(),
        "requests_per_scenario": total,
        "concurrency": concurrency,
        "cache_warmup_requests": len(CACHE_QUERIES),
        "scenarios": scenarios,
    }


def markdown(result: dict) -> str:
    labels = {
        "baseline_direct": "Direct primary, cache bypassed",
        "dual_layer_cache": "Warmed exact and semantic cache",
        "primary_outage": "Primary 502 outage",
        "rate_limit_burst": "Tight-key burst",
    }
    lines = [
        "# Aegis Gateway benchmark",
        "",
        f"Measured {result['generated_at']} with Python {result['python']} on {result['platform']}.",
        f"Each workload sent {result['requests_per_scenario']} requests with concurrency up to "
        f"{result['concurrency']}. Workloads used separate temporary SQLite databases and the "
        "FastAPI ASGI interface with built-in simulated providers.",
        "",
        "| Scenario | 2xx | 429 | P50 (ms) | P95 (ms) | Requests/s | Exact hits | Semantic hits |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for key, scenario in result["scenarios"].items():
        counts = scenario["cache_counts"]
        lines.append(
            f"| {labels[key]} | {scenario['successful_requests']} | {scenario['status_429_count']} | "
            f"{scenario['p50_latency_ms']:.2f} | {scenario['p95_latency_ms']:.2f} | "
            f"{scenario['requests_per_second']:.2f} | {counts.get('HIT-EXACT', 0)} | "
            f"{counts.get('HIT-SEMANTIC', 0)} |"
        )
    outage, baseline, cache, burst = (
        result["scenarios"][name]
        for name in (
            "primary_outage",
            "baseline_direct",
            "dual_layer_cache",
            "rate_limit_burst",
        )
    )
    lines.extend(
        [
            "",
            f"- Cache P50 fell from {baseline['p50_latency_ms']:.2f} ms to "
            f"{cache['p50_latency_ms']:.2f} ms. The cache workload starts with "
            f"{result['cache_warmup_requests']} unmeasured warm-up requests, then sends repeats and "
            "English and Chinese paraphrases.",
            f"- The first {outage['primary_attempts']} primary failures all recovered on the backup. "
            f"The circuit remained {outage['primary_circuit_state']} through the rest of the workload. "
            f"Client P50 was {outage['pre_open_fallback_p50_ms']:.2f} ms before the circuit opened "
            f"and {outage['post_open_p50_ms']:.2f} ms afterward.",
            f"- The tight key admitted {burst['successful_requests']} requests and rejected "
            f"{burst['rate_limited_count']} with the token-bucket rate limit.",
            "",
            "Latency percentiles cover successful requests and exclude client semaphore wait. The primary-outage "
            "table row uses gateway trace latency, and the other rows use client-observed ASGI latency. "
            "Throughput includes the whole measured workload, including rejected requests. Simulated provider "
            "delays and local scheduling drive these results.",
            "",
            "Run from the repository root with `python -m scripts.run_benchmark`. "
            "Structured measurements are in [benchmark_results.json](benchmark_results.json).",
            "",
        ]
    )
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--requests", type=int, default=48)
    parser.add_argument("--concurrency", type=int, default=12)
    parser.add_argument(
        "--output", type=Path, default=Path(__file__).resolve().parents[1] / "docs"
    )
    args = parser.parse_args()
    if not 12 <= args.requests <= 100 or not 1 <= args.concurrency <= 20:
        parser.error("use 12–100 requests and concurrency 1–20")
    result = asyncio.run(benchmark(args.requests, args.concurrency))
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "benchmark_results.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    report = markdown(result)
    (args.output / "benchmark_report.md").write_text(report, encoding="utf-8")
    print(
        report.encode(sys.stdout.encoding or "utf-8", errors="replace").decode(
            sys.stdout.encoding or "utf-8"
        )
    )


if __name__ == "__main__":
    main()
