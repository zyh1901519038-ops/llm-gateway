from dataclasses import dataclass
from math import ceil
from time import monotonic


@dataclass
class Bucket:
    requests: float
    tokens: float
    updated: float
    rpm: int
    tpm: int


class RateLimiter:
    """Admission and reconciliation are synchronous on the ASGI event loop."""

    def __init__(self, clock=monotonic):
        self.clock = clock
        self.buckets: dict[str, Bucket] = {}

    def _refill(self, key_id: str, rpm: int, tpm: int) -> Bucket:
        now = self.clock()
        bucket = self.buckets.setdefault(key_id, Bucket(rpm, tpm, now, rpm, tpm))
        elapsed = now - bucket.updated
        bucket.requests = min(rpm, bucket.requests + elapsed * bucket.rpm / 60)
        bucket.tokens = min(tpm, bucket.tokens + elapsed * bucket.tpm / 60)
        bucket.rpm, bucket.tpm, bucket.updated = rpm, tpm, now
        return bucket

    def admit(
        self, key_id: str, rpm: int, tpm: int, tokens: int
    ) -> tuple[str, int] | None:
        bucket = self._refill(key_id, rpm, tpm)
        if bucket.requests < 1:
            return "rpm_limit_exceeded", max(1, ceil((1 - bucket.requests) * 60 / rpm))
        if bucket.tokens < tokens:
            return "tpm_limit_exceeded", max(
                1, ceil((tokens - bucket.tokens) * 60 / tpm)
            )
        bucket.requests -= 1
        bucket.tokens -= tokens
        return None

    def reconcile(self, key_id: str, reserved: int, used: int):
        bucket = self.buckets.get(key_id)
        if bucket is not None:
            bucket = self._refill(key_id, bucket.rpm, bucket.tpm)
            bucket.tokens = min(bucket.tpm, bucket.tokens + reserved - used)
