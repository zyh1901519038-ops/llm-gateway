import asyncio
import json
from collections.abc import AsyncIterator
from time import perf_counter, time
from urllib.parse import quote
from uuid import uuid4

import httpx
from fastapi.responses import JSONResponse, StreamingResponse
from starlette.types import Receive, Scope, Send

from .cache import CacheQuery, ResponseCache
from .config import Settings
from .db import Database
from .models import ChatRequest
from .providers import (
    UpstreamError,
    prompt_text,
    prompt_tokens,
    text_chunks,
    token_count,
    usage,
)
from .rate_limiter import RateLimiter
from .router import Attempt, Router, elapsed_ms, has_token


def error_body(message: str, error_type: str, code: str) -> dict:
    return {
        "error": {"message": message, "type": error_type, "param": None, "code": code}
    }


def event_line(event: dict) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False, separators=(',', ':'))}\n\n"


def cacheable_response(response: dict) -> bool:
    choices = response["choices"]
    if len(choices) != 1:
        return False
    choice = choices[0]
    message = choice["message"]
    return (
        isinstance(message.get("content"), str)
        and bool(message["content"])
        and not any(
            value
            for field, value in message.items()
            if field not in {"content", "role"}
        )
        and choice.get("finish_reason") in {"stop", "length"}
    )


def count_usage(reported, prompt: int, completion: int) -> dict:
    if isinstance(reported, dict):
        upstream_prompt = reported.get("prompt_tokens")
        upstream_completion = reported.get("completion_tokens")
        if isinstance(upstream_prompt, int) and isinstance(upstream_completion, int):
            return {**reported, **usage(upstream_prompt, upstream_completion)}
    return usage(prompt, completion)


class ManagedStream(StreamingResponse):
    def __init__(self, body, cleanup, headers):
        super().__init__(body, media_type="text/event-stream", headers=headers)
        self.cleanup = cleanup

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            try:
                await self.body_iterator.aclose()
            finally:
                await self.cleanup()


class Gateway:
    def __init__(self, settings: Settings, client: httpx.AsyncClient):
        self.settings = settings
        self.db = Database(settings.db_path)
        self.router = Router(
            client, settings.public_demo_mode, settings.upstream_timeout_sec
        )
        self.cache = ResponseCache()
        self.limiter = RateLimiter()
        self.lab_lock = asyncio.Lock()

    def auth(self, authorization: str | None):
        if authorization is None:
            secret = "sk-gw-demo-prod" if self.settings.public_demo_mode else ""
        else:
            scheme, _, secret = authorization.partition(" ")
            if scheme.lower() != "bearer" or not secret.strip():
                return None
            secret = secret.strip()
            if self.settings.public_demo_mode and secret.lower() == "demo":
                secret = "sk-gw-demo-prod"
        return self.db.auth(secret) if secret else None

    async def complete(
        self, request: ChatRequest, authorization: str | None, bypass: bool
    ):
        return await Completion(self, request).run(authorization, bypass)


class Completion:
    """Owns the accounting and response lifecycle for one chat request."""

    def __init__(self, gateway: Gateway, request: ChatRequest):
        self.gateway = gateway
        self.request = request
        self.started = perf_counter()
        self.prompt = prompt_tokens(request)
        self.reserved = 0
        self.finalized = False
        self.query = None
        self.cache_generation = gateway.cache.generation
        self.trace = {
            "request_id": str(uuid4()),
            "created_at": time(),
            "key_id": None,
            "model": request.model,
            "provider": None,
            "upstream_model": None,
            "status_code": 200,
            "cache_status": "BYPASS",
            "similarity": None,
            "stream": request.stream,
            "latency_ms": 0.0,
            "ttft_ms": None,
            **usage(0, 0),
            "cost_usd": 0.0,
            "saved_cost_usd": 0.0,
            "fallback_count": 0,
            "attempts": [],
            "request_preview": prompt_text(request)[:500],
            "response_preview": "",
            "error_code": None,
        }

    def headers(self) -> dict:
        trace = self.trace
        return {
            "X-Gateway-Request-Id": trace["request_id"],
            "X-Gateway-Provider": trace["provider"] or "",
            "X-Gateway-Model": quote(
                trace["upstream_model"] or trace["model"], safe="/:-_."
            ),
            "X-Cache": trace["cache_status"],
            "X-Gateway-Latency-Ms": f"{elapsed_ms(self.started):.3f}",
            "X-Gateway-Fallback-Count": str(trace["fallback_count"]),
        }

    def fail(
        self,
        status: int,
        code: str,
        message: str,
        error_type: str,
        retry: int | None = None,
    ):
        self.trace.update(status_code=status, error_code=code, response_preview=message)
        self.finish()
        headers = self.headers()
        if retry is not None:
            headers["Retry-After"] = str(retry)
        return JSONResponse(
            error_body(message, error_type, code), status_code=status, headers=headers
        )

    def finish(self):
        self.trace["latency_ms"] = elapsed_ms(self.started)
        if self.reserved:
            self.gateway.limiter.reconcile(
                self.trace["key_id"], self.reserved, self.trace["total_tokens"]
            )
        self.gateway.db.finish(self.trace)
        self.finalized = True

    async def run(self, authorization: str | None, bypass: bool):
        gateway, request = self.gateway, self.request
        key = gateway.auth(authorization)
        if key is None:
            # Unauthenticated callers cannot write arbitrary prompt data into the trace store.
            return JSONResponse(
                error_body(
                    "Invalid or missing API key",
                    "authentication_error",
                    "invalid_api_key",
                ),
                status_code=401,
                headers=self.headers(),
            )
        self.trace["key_id"] = key["id"]
        if not gateway.router.names(request.model):
            return self.fail(
                404, "model_not_found", "Unknown model", "invalid_request_error"
            )
        if key["spent_usd"] >= key["budget_usd"]:
            return self.fail(
                402, "budget_exceeded", "API key budget exceeded", "insufficient_quota"
            )
        # Reserve before the upstream call, then reconcile against reported usage.
        reserved = self.prompt + (request.output_limit or 64)
        blocked = gateway.limiter.admit(key["id"], key["rpm"], key["tpm"], reserved)
        if blocked:
            code, retry = blocked
            return self.fail(
                429, code, "API key rate limit exceeded", "rate_limit_error", retry
            )
        self.reserved = reserved
        if not bypass and gateway.cache.config.enabled:
            self.query = CacheQuery.from_request(key["id"], request)
        status, hit, similarity = gateway.cache.lookup(self.query)
        self.trace.update(cache_status=status, similarity=similarity)
        if hit:
            provider = gateway.router.providers[hit.provider]
            cached_tokens = hit.response["usage"]
            tokens = (
                cached_tokens
                if status == "HIT-EXACT"
                else usage(self.prompt, cached_tokens["completion_tokens"])
            )
            self.trace.update(
                provider=hit.provider,
                upstream_model=hit.response["model"],
                saved_cost_usd=hit.cost_usd
                if status == "HIT-EXACT"
                else provider.cost(tokens),
            )
            response = dict(
                hit.response, **self.envelope(hit.response["model"]), usage=tokens
            )
            if request.stream:
                return self.stream(self.replay(response), [], None)
            return self.respond(response)
        try:
            attempt, first, events = await gateway.router.start(
                request, self.trace["attempts"]
            )
        except UpstreamError as exc:
            self.trace["fallback_count"] = max(0, len(self.trace["attempts"]) - 1)
            return self.fail(exc.status, "upstream_error", str(exc), "api_error")
        except asyncio.CancelledError:
            self.trace.update(status_code=499, error_code="client_disconnected")
            self.finish()
            raise
        self.trace.update(
            provider=attempt.provider.name,
            upstream_model=attempt.provider.model,
            fallback_count=len(self.trace["attempts"]) - 1,
        )
        if request.stream:
            return self.stream(events, first, attempt)
        await events.aclose()
        attempt.finish()
        response = dict(first[0], **self.envelope(attempt.provider.model))
        return self.respond(response, attempt)

    def envelope(self, model: str, stream: bool = False) -> dict:
        return {
            "id": f"chatcmpl-{self.trace['request_id']}",
            "object": "chat.completion.chunk" if stream else "chat.completion",
            "created": int(self.trace["created_at"]),
            "model": model,
        }

    def accounting(
        self, response: dict, attempt: Attempt | None, *, allow_cache: bool = True
    ):
        contents = []
        for choice in response["choices"]:
            message = choice["message"]
            if isinstance(message.get("content"), str):
                contents.append(message["content"])
            for field in (
                "tool_calls",
                "function_call",
                "refusal",
                "reasoning_content",
            ):
                if message.get(field):
                    contents.append(json.dumps(message[field], ensure_ascii=False))
        text = "\n".join(contents)
        tokens = count_usage(response.get("usage"), self.prompt, token_count(text))
        response["usage"] = tokens
        self.trace.update(
            **usage(tokens["prompt_tokens"], tokens["completion_tokens"]),
            response_preview=text[:500],
        )
        if attempt is not None:
            cost = attempt.provider.cost(tokens)
            self.trace["cost_usd"] = cost
            if (
                allow_cache
                and self.trace["cache_status"] == "MISS"
                and cacheable_response(response)
            ):
                self.gateway.cache.put(
                    self.query,
                    response,
                    attempt.provider.name,
                    cost,
                    self.cache_generation,
                )

    def respond(self, response: dict, attempt: Attempt | None = None):
        # A non-streaming upstream only exposes first-token timing when it returns its body.
        if response["choices"]:
            self.trace["ttft_ms"] = elapsed_ms(self.started)
        self.accounting(response, attempt)
        self.finish()
        return JSONResponse(response, headers=self.headers())

    async def replay(self, response: dict):
        choice = response["choices"][0]
        for index, text in enumerate(text_chunks(choice["message"]["content"])):
            delta = {"content": text}
            if index == 0:
                delta["role"] = "assistant"
            yield {"choices": [{"index": 0, "delta": delta, "finish_reason": None}]}
        yield {
            "choices": [
                {"index": 0, "delta": {}, "finish_reason": choice["finish_reason"]}
            ]
        }
        yield {"choices": [], "usage": response["usage"]}

    def stream(
        self, events: AsyncIterator[dict], first: list[dict], attempt: Attempt | None
    ):
        async def body():
            choices: dict[int, dict] = {}
            reported_usage = None
            model = self.trace["upstream_model"]
            complete = False

            async def upstream_events():
                for event in first:
                    yield event
                while True:
                    try:
                        async with asyncio.timeout(self.gateway.router.timeout_sec):
                            event = await anext(events)
                    except StopAsyncIteration:
                        break
                    yield event

            try:
                async for event in upstream_events():
                    if self.trace["ttft_ms"] is None and has_token(event):
                        self.trace["ttft_ms"] = elapsed_ms(self.started)
                    for chunk in event["choices"]:
                        index = chunk.get("index", 0)
                        choice = choices.setdefault(
                            index,
                            {
                                "index": index,
                                "message": {"role": "assistant", "content": ""},
                                "finish_reason": None,
                            },
                        )
                        message = choice["message"]
                        for field, value in chunk.get("delta", {}).items():
                            if isinstance(value, str) and field != "role":
                                message[field] = message.get(field, "") + value
                            elif value is not None:
                                message[field] = value
                        if chunk.get("finish_reason") is not None:
                            choice["finish_reason"] = chunk["finish_reason"]
                    if event.get("usage") is not None:
                        reported_usage = event["usage"]
                    if event["choices"]:
                        payload = {**event, **self.envelope(model, True)}
                        if (self.request.stream_options or {}).get("include_usage"):
                            payload.setdefault("usage", None)
                        yield event_line(payload)
                complete = True
                if attempt:
                    attempt.finish()
            except (TimeoutError, UpstreamError) as exc:
                error = (
                    exc
                    if isinstance(exc, UpstreamError)
                    else UpstreamError(504, "Upstream timed out")
                )
                if attempt:
                    attempt.finish(error)
                self.trace.update(status_code=error.status, error_code="upstream_error")
                yield event_line(error_body(str(error), "api_error", "upstream_error"))
            except (asyncio.CancelledError, GeneratorExit):
                if attempt:
                    attempt.abandon()
                self.trace.update(status_code=499, error_code="client_disconnected")
                raise
            finally:
                response = {
                    **self.envelope(model),
                    "choices": list(choices.values()),
                    "usage": reported_usage,
                }
                self.accounting(response, attempt, allow_cache=complete)
                self.finish()
            if complete and (self.request.stream_options or {}).get("include_usage"):
                yield event_line(
                    {
                        **self.envelope(model, True),
                        "choices": [],
                        "usage": response["usage"],
                    }
                )
            yield "data: [DONE]\n\n"

        async def cleanup():
            try:
                if not self.finalized:
                    if attempt:
                        attempt.abandon()
                    self.trace.update(status_code=499, error_code="client_disconnected")
                    self.finish()
            finally:
                await events.aclose()

        headers = {
            **self.headers(),
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        }
        return ManagedStream(body(), cleanup, headers)
