# Aegis LLM Gateway

[![CI](https://github.com/zyh1901519038-ops/llm-gateway/actions/workflows/ci.yml/badge.svg)](https://github.com/zyh1901519038-ops/llm-gateway/actions/workflows/ci.yml)
[![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=0F172A)](https://react.dev/)
[![License: MIT](https://img.shields.io/badge/license-MIT-4F46E5.svg)](LICENSE)

**Aegis LLM Gateway** is an OpenAI-compatible AI traffic control plane built with **FastAPI**, **pure-NumPy semantic caching**, **SQLite (WAL)**, and a **React 18 + TypeScript** observability console. It sits between your applications and upstream LLM providers to enforce per-tenant quotas, absorb repeat and paraphrased prompts at sub-3ms latency, isolate upstream outages with three-state circuit breakers, and surface every routing decision in real time.

---

## Architecture

```mermaid
flowchart LR
    Client["Client / OpenAI SDK"] --> Edge["FastAPI Edge (/v1/chat/completions)"]
    Edge --> Auth["Virtual Key Auth & Budget Check"]
    Auth --> Limiter["Dual RPM / TPM Token Bucket"]
    Limiter --> Cache["Dual-Layer Cache (SHA-256 + NumPy Cosine)"]
    Cache -- "HIT-EXACT / HIT-SEMANTIC" --> Response["SSE or JSON Response + X-Gateway-* Headers"]
    Cache -- "MISS / BYPASS" --> Router["Multi-Strategy Router (priority / weighted / EWMA)"]
    Router --> CB1["Primary: primary-gpt4o (Circuit Breaker)"]
    Router --> CB2["Backup: backup-deepseek (Circuit Breaker)"]
    Router --> CB3["Fast: fast-mini (Circuit Breaker)"]
    CB1 --> Response
    CB2 --> Response
    CB3 --> Response
    Response --> Store["SQLite WAL Store (Traces, Keys, Spend)"]
    Store --> Console["React 18 Control Plane (Overview / Chaos Lab / Traces / Policies)"]
```

---

## Core Engineering Highlights

- **Drop-In OpenAI-Compatible SSE Proxy**: Supports `/v1/chat/completions` (both JSON and Server-Sent Events streaming with `stream_options: {"include_usage": true}`) and `/v1/models`. Every response emits diagnostic headers (`X-Cache`, `X-Gateway-Provider`, `X-Gateway-Model`, `X-Gateway-Latency-Ms`, `X-Gateway-Fallback-Count`) and supports `X-Cache-Bypass: true`.
- **Three-State Circuit Breaker & Multi-Strategy Router**: Each upstream provider maintains an independent `CLOSED → OPEN → HALF_OPEN` circuit breaker with configurable failure threshold, recovery cooldown, and half-open probe budget. Supports `priority` (ordered failover), `weighted` (traffic split), and `lowest_latency` (EWMA adaptive) routing strategies across route aliases (`gpt-4o-route`, `deepseek-route`, `fast-route`).
- **Dual-Layer Exact + Pure-NumPy Semantic Cache**: Combines O(1) SHA-256 exact prompt matching (`HIT-EXACT`) with lightweight, zero-PyTorch cosine-similarity vector matching (`HIT-SEMANTIC`) over normalized character/token n-grams in pure NumPy—supporting both English and Chinese paraphrases with configurable similarity threshold, TTL, and capacity.
- **Virtual Keys, Dual RPM/TPM Token Buckets & Budget Caps**: Per-key API credentials stored in SQLite WAL mode with concurrent request-per-minute (RPM) and token-per-minute (TPM) token-bucket admission control, pre-flight token reservation with post-completion reconciliation, and USD spend caps.
- **Interactive Chaos Lab & Real-Time Observability**: Built-in control plane for injecting per-provider HTTP faults (`429`/`502`/`503`), artificial latency spikes, and probabilistic error rates; executing concurrent async load tests (`mixed_cache`, `failover`, `rate_limit`); and inspecting per-request **Routing & Failover Decision Chains** with attempt-by-attempt circuit state transitions.

---

## Console Screenshots

### 1. Real-Time Observability Overview
Six live KPI cards (success rate, P50/P95/TTFT latency, exact + semantic cache hit rate, failover recovery, cost & cache savings, 429 enforcements), 24-hour traffic & cache-absorption chart, and upstream circuit-breaker controls.

![Aegis LLM Gateway Overview](docs/screenshots/01-overview.png)

### 2. Interactive Chaos Lab & Async Load Test Runner
Live `/v1/chat/completions` SSE tester with gateway header readouts (`X-Cache: HIT-SEMANTIC`, `0.3 ms`), per-provider fault injection, and one-click concurrent load-test runner (`mixed_cache`, `failover`, `rate_limit`).

![Aegis LLM Gateway Chaos Lab](docs/screenshots/02-chaos-lab.png)

### 3. Request Traces & Failover Decision Chain
Filterable trace explorer with slide-over detail drawer showing each upstream attempt, HTTP status, latency, and circuit-breaker transition (`CLOSED → OPEN` on `primary-gpt4o` 502, automatically recovered on `backup-deepseek` 200).

![Aegis LLM Gateway Request Traces Decision Chain](docs/screenshots/03-traces-chain.png)

---

## Benchmark Results

Measured with `python -m scripts.run_benchmark` (Python 3.12.14, Windows-11, 48 requests per workload at concurrency 12 against isolated temporary SQLite databases via FastAPI ASGI with built-in simulated providers). Full details in [docs/benchmark_report.md](docs/benchmark_report.md) and [docs/benchmark_results.json](docs/benchmark_results.json).

| Scenario | 2xx | 429 | P50 (ms) | P95 (ms) | Requests/s | Exact Hits | Semantic Hits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Direct primary, cache bypassed | 48 | 0 | 129.68 | 137.73 | 84.38 | 0 | 0 |
| Warmed exact and semantic cache | 48 | 0 | 1.98 | 2.47 | 476.77 | 24 | 24 |
| Primary 502 outage (circuit breaker failover) | 48 | 0 | 89.88 | 175.23 | 44.90 | 0 | 0 |
| Tight-key burst (5 RPM token bucket) | 5 | 43 | 141.60 | 142.55 | 326.49 | 0 | 0 |

Key takeaways:
- **65× P50 latency reduction via dual-layer cache**: P50 dropped from **129.68 ms** to **1.98 ms** (**476.77 req/s**) across 24 exact repeats and 24 English/Chinese paraphrases after 6 unmeasured warm-up requests.
- **100% outage recovery with fast circuit trip**: The first 3 primary `502` failures recovered on `backup-deepseek` (pre-open client P50 **218.94 ms**), tripping `primary-gpt4o` to `OPEN` so the remaining 45 requests routed directly to backup at **91.86 ms** client P50 (**89.88 ms** gateway trace P50).
- **Strict edge rate enforcement**: The 5 RPM tight key admitted exactly **5** requests and rejected **43** with HTTP `429` at **326.49 req/s**.

---

## Quick Start

### 1. Local Development (Python 3.11+ & Node 20+)

```sh
# Install backend and test dependencies
python -m pip install -e ".[test]"

# Build the React + TypeScript control plane
cd frontend && npm ci && npm run build && cd ..

# Launch the gateway + embedded console (demo mode with simulated providers)
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Open **http://127.0.0.1:8000** for the observability console, or **http://127.0.0.1:8000/docs** for interactive OpenAPI documentation.

Send a test completion:

```sh
curl http://127.0.0.1:8000/v1/chat/completions \
  -H "Authorization: Bearer sk-gw-demo-prod" \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-4o-route","messages":[{"role":"user","content":"How does a circuit breaker recover?"}]}'
```

### 2. Docker (Multi-Stage Production Image)

```sh
docker build -t aegis-llm-gateway .
docker run --rm -p 7860:7860 aegis-llm-gateway
```

The container builds `frontend/dist` in a Node 20 builder stage and serves both the API and static console from a non-root Python 3.12 runtime on port `7860` (configurable via `PORT`).

### 3. Deploy with Render Blueprint

This repository includes a ready-to-deploy [`render.yaml`](render.yaml) Docker Blueprint:

1. Push or fork this repository on GitHub.
2. In the Render Dashboard, choose **New → Blueprint** and select this repository.
3. Render automatically builds [`Dockerfile`](Dockerfile), mounts `/health` as the health check, and starts the gateway with `PUBLIC_DEMO_MODE=true` and `SEED_DEMO_DATA=true`.

> **Production / Private Mode**: Set `PUBLIC_DEMO_MODE=false`, configure `GATEWAY_ADMIN_API_KEY`, point `GATEWAY_DB_PATH` at persistent storage, and supply real provider keys (`OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `MINI_API_KEY`). Run a single Uvicorn worker per instance so in-memory circuit breakers, semantic cache, and token buckets stay consistent.

---

## Route Aliases & Configuration

| Route Alias | Default Failover Order |
| --- | --- |
| `gpt-4o-route` | `primary-gpt4o` → `backup-deepseek` → `fast-mini` |
| `deepseek-route` | `backup-deepseek` → `primary-gpt4o` → `fast-mini` |
| `fast-route` | `fast-mini` → `backup-deepseek` → `primary-gpt4o` |

Provider names (`primary-gpt4o`, `backup-deepseek`, `fast-mini`) are also accepted directly as model aliases.

| Environment Variable | Default | Purpose |
| --- | --- | --- |
| `PUBLIC_DEMO_MODE` | `true` | Enable simulated upstreams when credentials are absent and seed demo keys |
| `SEED_DEMO_DATA` | same as demo mode | Seed 60 realistic historical traces into an empty trace store |
| `GATEWAY_DB_PATH` | `gateway.db` | SQLite database path (WAL mode) |
| `GATEWAY_ADMIN_API_KEY` | unset | Bearer token required for `/api/*` management routes (optional in demo mode) |
| `UPSTREAM_TIMEOUT_SEC` | `20` | Initial upstream attempt and stream read timeout (seconds) |
| `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `MINI_API_KEY` | unset | Enable real OpenAI-compatible upstream calls for the corresponding provider |
| `{OPENAI,DEEPSEEK,MINI}_MODEL` | `gpt-4o`, `deepseek-chat`, `gpt-4o-mini` | Override upstream model name |
| `{OPENAI,DEEPSEEK,MINI}_BASE_URL` | OpenAI / DeepSeek `/v1` API | Override upstream API base URL |

---

## API Reference

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/health` | Gateway health status, provider snapshots, cache hit rate, and trace count |
| `GET` | `/v1/models` | OpenAI-compatible model and route alias listing |
| `POST` | `/v1/chat/completions` | OpenAI-compatible chat proxy (JSON & SSE streaming, caching, failover, rate/budget limits) |
| `GET` | `/api/overview` | Aggregated KPIs, 24h time-series buckets, and live provider circuit states |
| `GET` | `/api/traces` | Paginated, filterable trace query (`key_id`, `provider`, `cache_status`, `status_code`, `search`) |
| `GET` | `/api/traces/{request_id}` | Full trace record including attempt-by-attempt routing & failover decision chain |
| `GET` | `/api/providers` | Live provider health, EWMA latency, failure counters, and chaos profiles |
| `POST` | `/api/providers/{name}/chaos` | Inject `force_status`, `extra_latency_ms`, `error_rate`, or disable a provider |
| `POST` | `/api/providers/{name}/reset-circuit` | Manually reset a provider's circuit breaker to `CLOSED` |
| `GET` / `PUT` | `/api/routing` | Read or update routing strategy (`priority`, `weighted`, `lowest_latency`) and circuit thresholds |
| `GET` / `POST` | `/api/keys` | List virtual API keys or issue a new key (secret returned once on creation) |
| `PATCH` / `DELETE` | `/api/keys/{key_id}` | Update RPM/TPM/budget quotas, toggle active status, reset spend, or delete a key |
| `GET` / `PUT` / `POST` | `/api/cache/stats`, `/api/cache/config`, `/api/cache/clear` | Inspect cache hit metrics, tune similarity threshold/TTL/capacity, or flush cache |
| `POST` | `/api/lab/load-test` | Run concurrent async workloads (`mixed_cache`, `failover`, `rate_limit`) and return latency/recovery stats |

---

## Verification & Testing

```sh
# Backend lint & test suite
ruff check .
pytest -q

# Reproducible benchmark suite
python -m scripts.run_benchmark

# Frontend type-check, unit tests, and production build
cd frontend && npx tsc --noEmit && npm test && npm run build
```
