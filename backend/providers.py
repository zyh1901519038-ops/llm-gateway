import asyncio
import json
import os
import random
import re
from collections.abc import AsyncIterator
from contextlib import aclosing
from dataclasses import asdict, dataclass

import httpx

from .circuit_breaker import CircuitBreaker, CircuitConfig
from .models import ChatRequest

TOKEN_PATTERN = re.compile(r"[\u3400-\u9fff]|[^\W\d_]+|\d+|[^\w\s]", re.UNICODE)


def token_count(text: str) -> int:
    return sum(max(1, (len(token) + 5) // 6) for token in TOKEN_PATTERN.findall(text))


def prompt_text(request: ChatRequest) -> str:
    return "\n".join(
        msg.content
        if isinstance(msg.content, str)
        else json.dumps(msg.content, ensure_ascii=False)
        for msg in request.messages
    )


def prompt_tokens(request: ChatRequest) -> int:
    return 3 + 4 * len(request.messages) + token_count(prompt_text(request))


def usage(prompt: int, completion: int) -> dict:
    return {
        "prompt_tokens": prompt,
        "completion_tokens": completion,
        "total_tokens": prompt + completion,
    }


@dataclass(frozen=True)
class ProviderSpec:
    name: str
    model: str
    priority: int
    weight: int
    base_latency_ms: int
    input_per_million: float
    output_per_million: float
    env_prefix: str
    base_url: str


SPECS = (
    ProviderSpec(
        "primary-gpt4o",
        "gpt-4o",
        1,
        50,
        120,
        2.5,
        10,
        "OPENAI",
        "https://api.openai.com/v1",
    ),
    ProviderSpec(
        "backup-deepseek",
        "deepseek-chat",
        2,
        35,
        85,
        0.55,
        2.19,
        "DEEPSEEK",
        "https://api.deepseek.com/v1",
    ),
    ProviderSpec(
        "fast-mini",
        "gpt-4o-mini",
        3,
        15,
        45,
        0.15,
        0.60,
        "MINI",
        "https://api.openai.com/v1",
    ),
)


@dataclass
class Chaos:
    extra_latency_ms: int = 0
    error_rate: float = 0.0
    force_status: int | None = None
    enabled: bool = True


class UpstreamError(Exception):
    def __init__(self, status: int, message: str, retryable: bool = True):
        super().__init__(message)
        self.status = status
        self.retryable = retryable


class Provider:
    def __init__(self, spec: ProviderSpec, circuit: CircuitConfig, demo: bool):
        self.spec = spec
        self.name = spec.name
        self.model = os.getenv(f"{spec.env_prefix}_MODEL", spec.model)
        self.api_key = os.getenv(f"{spec.env_prefix}_API_KEY")
        self.base_url = os.getenv(f"{spec.env_prefix}_BASE_URL", spec.base_url).rstrip(
            "/"
        )
        self.mock = demo and not self.api_key
        self.chaos = Chaos(enabled=self.mock or bool(self.api_key))
        self.breaker = CircuitBreaker(circuit)
        self.attempts = self.successes = self.failures = 0

    @property
    def configured(self) -> bool:
        return self.mock or bool(self.api_key)

    def cost(self, tokens: dict) -> float:
        return (
            tokens["prompt_tokens"] * self.spec.input_per_million
            + tokens["completion_tokens"] * self.spec.output_per_million
        ) / 1_000_000

    def snapshot(self):
        return {
            **asdict(self.spec),
            "model": self.model,
            "mode": "mock" if self.mock else "http" if self.api_key else "unconfigured",
            "healthy": self.configured
            and self.chaos.enabled
            and self.breaker.available(),
            "chaos": asdict(self.chaos),
            "attempts": self.attempts,
            "successes": self.successes,
            "failures": self.failures,
            **self.breaker.snapshot(),
        }

    async def events(
        self,
        client: httpx.AsyncClient,
        request: ChatRequest,
        *,
        chaos: Chaos | None = None,
    ) -> AsyncIterator[dict]:
        chaos = chaos or self.chaos
        delay = chaos.extra_latency_ms + (self.spec.base_latency_ms if self.mock else 0)
        if delay:
            await asyncio.sleep(delay / 1000)
        if chaos.force_status or (
            chaos.error_rate and random.random() < chaos.error_rate
        ):
            raise UpstreamError(chaos.force_status or 503, "Injected upstream failure")
        events = (
            self.mock_events(request)
            if self.mock
            else self.http_events(client, request)
        )
        async with aclosing(events):
            async for event in events:
                yield event

    async def mock_events(self, request: ChatRequest) -> AsyncIterator[dict]:
        answer = mock_answer(request)
        finish = "stop"
        positions = list(TOKEN_PATTERN.finditer(answer))
        if (
            request.output_limit is not None
            and token_count(answer) > request.output_limit
        ):
            remaining = request.output_limit
            end = 0
            for match in positions:
                remaining -= token_count(match.group())
                if remaining < 0:
                    break
                end = match.end()
            answer, finish = answer[:end], "length"
        tokens = usage(prompt_tokens(request), token_count(answer))
        if not request.stream:
            yield {
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": answer},
                        "finish_reason": finish,
                    }
                ],
                "usage": tokens,
            }
            return
        for index, text in enumerate(text_chunks(answer)):
            if index:
                await asyncio.sleep(0.008)
            delta = {"content": text}
            if index == 0:
                delta["role"] = "assistant"
            yield {"choices": [{"index": 0, "delta": delta, "finish_reason": None}]}
        yield {"choices": [{"index": 0, "delta": {}, "finish_reason": finish}]}
        yield {"choices": [], "usage": tokens}

    async def http_events(
        self, client: httpx.AsyncClient, request: ChatRequest
    ) -> AsyncIterator[dict]:
        payload = request.model_dump(exclude_none=True, exclude_unset=True)
        payload.update(model=self.model, stream=request.stream)
        if request.stream:
            payload["stream_options"] = dict(
                request.stream_options or {}, include_usage=True
            )
        headers = {"Authorization": f"Bearer {self.api_key}"}
        try:
            async with client.stream(
                "POST",
                f"{self.base_url}/chat/completions",
                json=payload,
                headers=headers,
            ) as response:
                if response.is_error:
                    status = response.status_code
                    retryable = status in {401, 403, 408, 429} or status >= 500
                    raise UpstreamError(
                        status, f"Upstream returned HTTP {status}", retryable
                    )
                if not request.stream:
                    await response.aread()
                    yield checked_event(response.json(), "message")
                    return
                async for line in response.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        return
                    yield checked_event(json.loads(data), "delta")
                raise UpstreamError(502, "Upstream stream ended before [DONE]")
        except httpx.TimeoutException as exc:
            raise UpstreamError(504, "Upstream timed out") from exc
        except (httpx.HTTPError, ValueError, TypeError) as exc:
            raise UpstreamError(
                502, "Invalid or unavailable upstream response"
            ) from exc


def checked_event(event, message_field: str) -> dict:
    if not isinstance(event, dict) or not isinstance(event.get("choices"), list):
        raise UpstreamError(502, "Invalid upstream completion")
    if message_field == "message" and not event["choices"]:
        raise UpstreamError(502, "Upstream returned no completion choices")
    for choice in event["choices"]:
        if (
            not isinstance(choice, dict)
            or not isinstance(choice.get(message_field), dict)
            or not isinstance(choice.get("index", 0), int)
        ):
            raise UpstreamError(502, "Invalid upstream completion choice")
    return event


def text_chunks(text: str):
    pieces = re.findall(r"\s+|[\u3400-\u9fff]|[^\W_]+|[^\w\s]|_", text)
    for start in range(0, len(pieces), 8):
        yield "".join(pieces[start : start + 8])


def mock_answer(request: ChatRequest) -> str:
    content = next(
        (msg.content for msg in reversed(request.messages) if msg.role == "user"), ""
    )
    if not isinstance(content, str):
        content = prompt_text(request)
    query = content.casefold()
    chinese = bool(re.search(r"[\u3400-\u9fff]", query))
    topics = (
        (
            ("circuit breaker", "熔断"),
            "A circuit breaker opens after consecutive upstream failures. "
            "While open it rejects calls immediately. After a cooldown it allows a limited number of "
            "half-open probes. Successful probes close the circuit and a failed probe reopens it.",
            "熔断器在上游连续失败后打开并立即拒绝请求。冷却后进入半开状态，只允许少量探测请求。"
            "探测全部成功就关闭熔断器，失败则重新打开。",
        ),
        (
            ("cache", "缓存"),
            "Use an exact cache for repeated inputs and semantic similarity for "
            "near-duplicates. Scope entries to the caller and conversation, expire stale answers with "
            "a TTL, and evict the least recently used entries when capacity is reached.",
            "用精确缓存处理重复输入，用语义相似度识别近似提问。按调用方和对话上下文隔离，"
            "通过过期时间清除旧内容，并在达到容量上限时淘汰最久未访问的条目。",
        ),
        (
            ("rate limit", "token bucket", "限流", "令牌桶"),
            "A token bucket refills at a fixed rate "
            "up to a capacity. Charge one token per request and use a separate bucket for model tokens. "
            "Return HTTP 429 with Retry-After when either bucket cannot cover the request.",
            "令牌桶按固定速率补充令牌，直到达到容量上限。请求数和模型令牌数分别使用独立的桶。"
            "任一桶余额不足时，返回 HTTP 429 和 Retry-After。",
        ),
        (
            ("sqlite", "wal"),
            "SQLite WAL mode appends writes to a separate log so readers can "
            "continue using their snapshots. Writes still serialize. Keep write transactions short "
            "and checkpoint periodically so the log does not grow indefinitely.",
            "SQLite 的 WAL 模式把写入追加到独立日志，读取方可以继续使用原有快照。"
            "写操作仍然串行，保持事务简短并定期做检查点可控制日志大小。",
        ),
        (
            ("async", "concurrency", "异步", "并发"),
            "Use async I/O for overlapping network waits "
            "and a semaphore to bound concurrency. Apply explicit timeouts, propagate cancellation, "
            "and keep CPU-heavy work away from the event loop.",
            "使用异步 I/O 重叠网络等待，通过信号量限制并发。设置超时、传递取消信号，"
            "并将高计算量任务移出事件循环。",
        ),
        (
            ("routing", "failover", "fallback", "路由", "故障转移", "加权"),
            "Weighted routing splits traffic across healthy providers by configured weights, "
            "while automatic failover skips open circuits and retries the next eligible upstream "
            "when retryable errors such as HTTP 429, 502, or 503 occur.",
            "加权路由按预设权重在健康上游节点间分流流量；当主节点出现 HTTP 429/502/503 等可重试故障时，"
            "自动 Fallback 会记录失败并立即切换至下一候选上游，熔断打开后直接绕过故障节点保障高可用。",
        ),
        (
            ("ttft", "latency", "首字", "延迟"),
            "Measure TTFT from request admission to the first streamed content delta, "
            "and track end-to-end P50/P95 latency across cached and upstream paths separately.",
            "TTFT（首字延迟）从网关接收入站请求计时至首个 SSE 增量内容到达；"
            "建议区分缓存命中路径与上游透传路径分别统计 P50/P95 延迟分位数。",
        ),
    )
    for keywords, english, translated in topics:
        if any(word in query for word in keywords):
            return translated if chinese else english
    subject = " ".join(content.split())[:120] or request.model
    if chinese:
        return f"针对「{subject}」，先定义输入、预期输出和延迟目标。用可重复的测试验证正常路径、超时和失败恢复，再根据跟踪记录定位瓶颈。"
    return (
        f"For “{subject}”, start by defining the inputs, expected output, and latency target. "
        "Build a reproducible check for the normal path, timeouts, and recovery. Compare request "
        "traces under bounded concurrency before tuning the system."
    )
