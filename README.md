# Aegis LLM Gateway

OpenAI-compatible chat gateway with multi-provider routing, circuit breakers, automatic fallback, semantic caching, per-key rate and budget limits, and an observability API.

## Run locally

Use Python 3.11 or later.

```sh
python -m pip install -e ".[test]"
python -m uvicorn backend.main:app --port 8000
```

The default demo runs three simulated providers and seeds a SQLite database in WAL mode. Visit `/docs` for the OpenAPI interface and `/api/overview` for metrics.

```sh
curl http://localhost:8000/v1/chat/completions \
  -H "Authorization: Bearer sk-gw-demo-prod" \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-4o-route","messages":[{"role":"user","content":"How does a circuit breaker recover?"}]}'
```

Use `stream: true` for SSE and `stream_options: {"include_usage": true}` to request the final usage chunk. Use `X-Cache-Bypass: true` to skip lookup and storage. With demo mode enabled, an omitted authorization header or `Bearer demo` uses the production demo key. Explicit virtual keys are checked against SQLite.

| Route | Priority order |
| --- | --- |
| `gpt-4o-route` | primary-gpt4o → backup-deepseek → fast-mini |
| `deepseek-route` | backup-deepseek → primary-gpt4o → fast-mini |
| `fast-route` | fast-mini → backup-deepseek → primary-gpt4o |

The provider names are also direct model aliases. Provider and circuit metrics reflect upstream attempts. A request routed around an already-open provider starts directly on the next eligible upstream and has zero retry attempts. SSE response headers report elapsed time when streaming begins, and the trace records final latency.

## Configuration

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `PUBLIC_DEMO_MODE` | `true` | Enable simulated upstreams where credentials are absent and create demo keys |
| `SEED_DEMO_DATA` | same as demo mode | Add 60 historical traces to an empty trace store |
| `GATEWAY_DB_PATH` | `gateway.db` | SQLite database file |
| `GATEWAY_ADMIN_API_KEY` | unset | Bearer credential for the `/api` management routes |
| `UPSTREAM_TIMEOUT_SEC` | `20` | Initial upstream attempt and subsequent stream read timeout |
| `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `MINI_API_KEY` | unset | Select a real OpenAI-compatible upstream for the corresponding provider |
| `{OPENAI,DEEPSEEK,MINI}_MODEL` | `gpt-4o`, `deepseek-chat`, `gpt-4o-mini` | Override the upstream model |
| `{OPENAI,DEEPSEEK,MINI}_BASE_URL` | OpenAI or DeepSeek `/v1` API | Override the upstream API root |

For private operation, set `PUBLIC_DEMO_MODE=false`, configure `GATEWAY_ADMIN_API_KEY`, and point `GATEWAY_DB_PATH` at a private database. Use `POST /api/keys` with the admin credential to create a virtual key. Creation returns the secret once. Public demo mode without an admin credential exposes the management API for local experimentation.

Run one Uvicorn worker to share routing state, cache, and rate-limit buckets. SQLite persists virtual keys, spend, and traces. TPM admission reserves estimated prompt tokens plus the explicit output limit or a 64-token allowance, then reconciles observed usage. Budget admission checks committed spend, so requests already in flight can settle after the cap is reached. Real upstream usage is used when supplied. Simulated responses and upstreams that omit usage use local estimates. Cost uses the provider-slot tariffs in `backend/providers.py`. The failover lab can open the live primary circuit.

## Verify

```sh
ruff check .
pytest -q
python -m scripts.run_benchmark
```

See the [benchmark report](docs/benchmark_report.md) and [machine-readable results](docs/benchmark_results.json).
