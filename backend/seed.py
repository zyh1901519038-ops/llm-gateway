from time import time

from .db import Database
from .providers import SPECS

DEMO_KEYS = (
    ("demo-prod", "sk-gw-demo-prod", "生产环境", 120, 80000, 50.0),
    ("demo-dev", "sk-gw-demo-dev", "开发环境", 60, 40000, 15.0),
    ("demo-tight", "sk-gw-demo-tight", "限流演示", 5, 2000, 0.05),
)

DEMO_QA = (
    (
        "请解释 SQLite 的 WAL 模式及其并发读写优势。",
        "SQLite WAL 模式将写入追加至独立的预写日志，使读取方无需阻塞即可持续访问一致性快照，显著提升网关高并发落盘追踪日志时的吞吐能力。",
    ),
    (
        "大模型网关的双层语义缓存是如何工作的？",
        "网关先通过 SHA-256 哈希实现 O(1) 精确命中（HIT-EXACT），未命中时再以纯 NumPy 字符与词元 n-gram 余弦相似度匹配近似提问（HIT-SEMANTIC），将 P50 延迟压缩至 2ms 以内。",
    ),
    (
        "请解释上游故障后熔断器是如何自动恢复的？",
        "熔断器在上游连续失败达到阈值后进入 OPEN 状态快速失败；冷却期满后切换至 HALF_OPEN 状态放行少量探测请求，探测全部成功即自动恢复为 CLOSED。",
    ),
    (
        "请说明令牌桶限流算法如何同时控制 RPM 与 TPM？",
        "网关为每个虚拟密钥维护独立的请求数（RPM）与令牌数（TPM）双令牌桶，请求前预扣估算额度并在流式响应结束后精确核销，超限时返回 HTTP 429 与 Retry-After。",
    ),
    (
        "如何使用异步并发与信号量控制网关上游压测？",
        "通过 asyncio 异步 I/O 重叠网络等待时间，并结合 Semaphore 限制最大并发度，配合显式超时控制与任务取消传播，可在单进程内稳定压测高并发 LLM 流量。",
    ),
    (
        "如何准确度量 LLM 网关的 TTFT 首字延迟与端到端 P95？",
        "网关在接收请求时启动高精度单调计时器，在首个 SSE content 增量块到达时记录 TTFT，并在完整流式响应结束后落盘端到端耗时以统计 P50/P95 分位数。",
    ),
)

PROMPTS = tuple(question for question, _ in DEMO_QA)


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
                        "request_preview": DEMO_QA[index % len(DEMO_QA)][0],
                        "response_preview": ""
                        if blocked
                        else DEMO_QA[index % len(DEMO_QA)][1],
                        "error_code": "rpm_limit_exceeded" if blocked else None,
                    }
                )
