from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Policy = Literal["priority", "weighted", "lowest_latency"]
CacheStatus = Literal["HIT-EXACT", "HIT-SEMANTIC", "MISS", "BYPASS"]
RPM = Annotated[int, Field(ge=1)]
Money = Annotated[float, Field(ge=0, allow_inf_nan=False)]


class Patch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def reject_nulls(self):
        for field in self.model_fields_set - {"force_status"}:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class Message(BaseModel):
    model_config = ConfigDict(extra="allow")

    role: Literal["system", "developer", "user", "assistant", "tool", "function"]
    content: str | list[dict] | None = None


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    model: str = Field(min_length=1, max_length=150)
    messages: list[Message] = Field(min_length=1)
    temperature: float = Field(default=1.0, ge=0, le=2)
    stream: bool = False
    max_tokens: int | None = Field(default=None, ge=1)
    max_completion_tokens: int | None = Field(default=None, ge=1)
    stream_options: dict | None = None

    @property
    def output_limit(self) -> int | None:
        return self.max_completion_tokens or self.max_tokens


class ChaosPatch(Patch):
    extra_latency_ms: int | None = Field(default=None, ge=0, le=60000)
    error_rate: float | None = Field(default=None, ge=0, le=1)
    force_status: int | None = Field(default=None, ge=400, le=599)
    enabled: bool | None = None


class RoutingPatch(Patch):
    policy: Policy | None = None
    failure_threshold: int | None = Field(default=None, ge=1)
    recovery_timeout_sec: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    half_open_max_calls: int | None = Field(default=None, ge=1)


class CachePatch(Patch):
    enabled: bool | None = None
    similarity_threshold: float | None = Field(default=None, ge=0, le=1)
    ttl_seconds: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    max_entries: int | None = Field(default=None, ge=1)


class KeyCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    rpm: RPM = 60
    tpm: RPM = 40000
    budget_usd: Money = 15.0
    active: bool = True


class KeyPatch(Patch):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    rpm: RPM | None = None
    tpm: RPM | None = None
    budget_usd: Money | None = None
    active: bool | None = None
    reset_spend: bool = False


class LabRequest(BaseModel):
    total_requests: int = Field(default=20, ge=1, le=100)
    concurrency: int = Field(default=5, ge=1, le=20)
    scenario: Literal["mixed_cache", "failover", "rate_limit"] = "mixed_cache"
    api_key: str | None = None
    model: str = "gpt-4o-route"
