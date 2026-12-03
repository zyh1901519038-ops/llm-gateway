import asyncio
import random
from contextvars import ContextVar
from dataclasses import dataclass, replace
from time import perf_counter

import httpx

from .circuit_breaker import CircuitConfig
from .models import ChatRequest, Policy
from .providers import SPECS, Provider, UpstreamError

GROUPS = {
    "gpt-4o-route": ("primary-gpt4o", "backup-deepseek", "fast-mini"),
    "deepseek-route": ("backup-deepseek", "primary-gpt4o", "fast-mini"),
    "fast-route": ("fast-mini", "backup-deepseek", "primary-gpt4o"),
}


def elapsed_ms(started: float) -> float:
    return (perf_counter() - started) * 1000


def has_token(event: dict) -> bool:
    return any(
        any(
            choice.get("delta", {}).get(field)
            for field in (
                "content",
                "tool_calls",
                "function_call",
                "reasoning_content",
                "refusal",
            )
        )
        for choice in event["choices"]
    )


@dataclass
class Attempt:
    provider: Provider
    permit: int
    started: float
    record: dict

    def finish(self, error: UpstreamError | None = None):
        latency = elapsed_ms(self.started)
        status = error.status if error else 200
        self.record.update(
            status=status,
            status_code=status,
            latency_ms=latency,
            error=str(error) if error else None,
        )
        if error:
            self.provider.failures += 1
            if error.retryable:
                self.provider.breaker.finish(self.permit, latency, str(error))
            else:
                self.provider.breaker.abandon(self.permit)
        else:
            self.provider.successes += 1
            self.provider.breaker.finish(self.permit, latency)
        self.record["circuit_state_after"] = self.provider.breaker.state

    def abandon(self):
        self.provider.breaker.abandon(self.permit)
        self.record.update(
            status=499,
            status_code=499,
            latency_ms=elapsed_ms(self.started),
            error="Client disconnected",
            circuit_state_after=self.provider.breaker.state,
        )


class Router:
    def __init__(self, client: httpx.AsyncClient, demo: bool, timeout_sec: float):
        self.circuit = CircuitConfig()
        self.policy: Policy = "priority"
        self.providers = {
            spec.name: Provider(spec, self.circuit, demo) for spec in SPECS
        }
        self.client = client
        self.timeout_sec = timeout_sec
        self.lab_outage: ContextVar[str | None] = ContextVar("lab_outage", default=None)

    def names(self, model: str) -> tuple[str, ...]:
        if model in self.providers:
            return (model,)
        return GROUPS.get(model, ())

    def choose(self, names: list[str]) -> Provider | None:
        outage = self.lab_outage.get()
        available = [
            self.providers[name]
            for name in names
            if self.providers[name].configured
            and (self.providers[name].chaos.enabled or name == outage)
            and self.providers[name].breaker.available()
        ]
        if not available:
            return None
        if outage and any(provider.name == outage for provider in available):
            return self.providers[outage]
        if self.policy == "weighted":
            return random.choices(
                available, weights=[item.spec.weight for item in available]
            )[0]
        if self.policy == "lowest_latency":
            return min(
                available,
                key=lambda item: (
                    item.breaker.ewma_latency_ms
                    if item.breaker.ewma_latency_ms is not None
                    else item.spec.base_latency_ms
                ),
            )
        return available[0]

    async def start(self, request: ChatRequest, records: list[dict]):
        remaining = list(self.names(request.model))
        last_error = UpstreamError(503, "No healthy providers available")
        while provider := self.choose(remaining):
            remaining.remove(provider.name)
            permit = provider.breaker.acquire()
            if permit is None:
                continue
            provider.attempts += 1
            record = {
                "provider": provider.name,
                "model": provider.model,
                "circuit_state": provider.breaker.state,
            }
            records.append(record)
            attempt = Attempt(provider, permit, perf_counter(), record)
            chaos = None
            if self.lab_outage.get() == provider.name:
                chaos = replace(provider.chaos, force_status=502, enabled=True)
            events = provider.events(self.client, request, chaos=chaos)
            try:
                first_events = []
                async with asyncio.timeout(self.timeout_sec):
                    async for event in events:
                        first_events.append(event)
                        if (
                            not request.stream
                            or has_token(event)
                            or any(
                                choice.get("finish_reason")
                                for choice in event["choices"]
                            )
                        ):
                            return attempt, first_events, events
                last_error = UpstreamError(502, "Upstream produced no completion")
            except UpstreamError as exc:
                last_error = exc
            except TimeoutError:
                last_error = UpstreamError(504, "Upstream timed out")
            except asyncio.CancelledError:
                attempt.abandon()
                await events.aclose()
                raise
            attempt.finish(last_error)
            await events.aclose()
            if not last_error.retryable:
                break
        raise last_error
