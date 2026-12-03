# Aegis Gateway benchmark

Measured 2026-12-03T02:46:26+00:00 with Python 3.12.14 on Windows-11-10.0.26300-SP0.
Each workload sent 48 requests with concurrency up to 12. Workloads used separate temporary SQLite databases and the FastAPI ASGI interface with built-in simulated providers.

| Scenario | 2xx | 429 | P50 (ms) | P95 (ms) | Requests/s | Exact hits | Semantic hits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Direct primary, cache bypassed | 48 | 0 | 129.68 | 137.73 | 84.38 | 0 | 0 |
| Warmed exact and semantic cache | 48 | 0 | 1.98 | 2.47 | 476.77 | 24 | 24 |
| Primary 502 outage | 48 | 0 | 89.88 | 175.23 | 44.90 | 0 | 0 |
| Tight-key burst | 5 | 43 | 141.60 | 142.55 | 326.49 | 0 | 0 |

- Cache P50 fell from 129.68 ms to 1.98 ms. The cache workload starts with 6 unmeasured warm-up requests, then sends repeats and English and Chinese paraphrases.
- The first 3 primary failures all recovered on the backup. The circuit remained OPEN through the rest of the workload. Client P50 was 218.94 ms before the circuit opened and 91.86 ms afterward.
- The tight key admitted 5 requests and rejected 43 with the token-bucket rate limit.

Latency percentiles cover successful requests and exclude client semaphore wait. The primary-outage table row uses gateway trace latency, and the other rows use client-observed ASGI latency. Throughput includes the whole measured workload, including rejected requests. Simulated provider delays and local scheduling drive these results.

Run from the repository root with `python -m scripts.run_benchmark`. Structured measurements are in [benchmark_results.json](benchmark_results.json).
