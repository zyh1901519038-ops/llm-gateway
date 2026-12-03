from dataclasses import asdict, dataclass
from time import monotonic, time


@dataclass
class CircuitConfig:
    failure_threshold: int = 3
    recovery_timeout_sec: float = 15.0
    half_open_max_calls: int = 2


class CircuitBreaker:
    def __init__(self, config: CircuitConfig, clock=monotonic):
        self.config = config
        self.clock = clock
        self.generation = 0
        self.ewma_latency_ms: float | None = None
        self.reset()

    def reset(self):
        self.generation += 1
        self.state = "CLOSED"
        self.consecutive_failures = 0
        self.last_failure_reason = None
        self.opened_at = None
        self.opened_tick = None
        self.probes_in_flight = 0
        self.probe_successes = 0
        self.transitioned_at = time()

    def refresh(self):
        if self.state == "OPEN":
            if self.clock() - self.opened_tick >= self.config.recovery_timeout_sec:
                self.state = "HALF_OPEN"
                self.transitioned_at = time()

    def available(self) -> bool:
        self.refresh()
        return self.state == "CLOSED" or (
            self.state == "HALF_OPEN"
            and self.probes_in_flight + self.probe_successes
            < self.config.half_open_max_calls
        )

    def acquire(self) -> int | None:
        if not self.available():
            return None
        if self.state == "HALF_OPEN":
            self.probes_in_flight += 1
        return self.generation

    def finish(self, generation: int, latency_ms: float, error: str | None = None):
        if generation != self.generation:
            return
        if error is None:
            self.ewma_latency_ms = (
                latency_ms
                if self.ewma_latency_ms is None
                else 0.2 * latency_ms + 0.8 * self.ewma_latency_ms
            )
            self.consecutive_failures = 0
            if self.state == "HALF_OPEN":
                self.probes_in_flight -= 1
                self.probe_successes += 1
                if self.probe_successes >= self.config.half_open_max_calls:
                    self.reset()
            return
        self.consecutive_failures += 1
        self.last_failure_reason = error
        if (
            self.state == "HALF_OPEN"
            or self.consecutive_failures >= self.config.failure_threshold
        ):
            self.generation += 1
            self.state = "OPEN"
            self.opened_at = self.transitioned_at = time()
            self.opened_tick = self.clock()
            self.probes_in_flight = self.probe_successes = 0

    def abandon(self, generation: int):
        if generation == self.generation and self.state == "HALF_OPEN":
            self.probes_in_flight -= 1

    def snapshot(self) -> dict:
        self.refresh()
        return {
            "circuit_state": self.state,
            "consecutive_failures": self.consecutive_failures,
            "last_failure_reason": self.last_failure_reason,
            "opened_at": self.opened_at,
            "transitioned_at": self.transitioned_at,
            "ewma_latency_ms": self.ewma_latency_ms,
            **asdict(self.config),
        }
