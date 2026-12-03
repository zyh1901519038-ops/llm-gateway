import hashlib
import json
import re
import unicodedata
from collections import OrderedDict
from dataclasses import asdict, dataclass
from time import monotonic

import numpy as np

from .models import ChatRequest


def normalize(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).split())


def digest(value) -> str:
    serialized = json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    )
    return hashlib.sha256(serialized.encode()).hexdigest()


_FILLER = re.compile(
    r"\b(?:please|could you|can you|would you|tell me|explain|describe|"
    r"how does|how do|what is|what are|in detail|the|a|an)\b|"
    r"请问|请|能否|帮我|详细|简单|介绍一下|解释一下|解释|说明一下|说明|是什么|有什么|如何"
)


def vectorize(text: str) -> np.ndarray:
    text = _FILLER.sub(" ", normalize(text).casefold())
    words = re.findall(r"[a-z0-9]+", text)
    compact = "".join(char for char in text if char.isalnum())
    vector = np.zeros(2048, dtype=np.float32)
    features = [(f"w:{word}", 2.0) for word in words]
    for size in (2, 3):
        features.extend(
            (f"{size}:{compact[i : i + size]}", 1.0)
            for i in range(len(compact) - size + 1)
        )
    for feature, weight in features:
        hashed = int.from_bytes(
            hashlib.blake2s(feature.encode(), digest_size=4).digest(), "little"
        )
        vector[hashed % vector.size] += weight
    norm = np.linalg.norm(vector)
    return vector / norm if norm else vector


@dataclass
class CacheConfig:
    enabled: bool = True
    similarity_threshold: float = 0.85
    ttl_seconds: float = 300
    max_entries: int = 500


@dataclass
class CacheQuery:
    exact_key: str
    scope: str
    vector: np.ndarray | None

    @classmethod
    def from_request(cls, key_id: str, request: ChatRequest) -> "CacheQuery | None":
        # Only simple text chats are safe to replay across streaming modes.
        if request.model_extra or any(
            not isinstance(msg.content, str) or msg.model_extra
            for msg in request.messages
        ):
            return None
        messages = [(msg.role, normalize(msg.content)) for msg in request.messages]
        options = [key_id, request.model, request.temperature, request.output_limit]
        role, last_message = messages[-1]
        return cls(
            digest([options, messages]),
            digest([options, messages[:-1]]),
            vectorize(last_message)
            if role == "user" and len(last_message) <= 8000
            else None,
        )


@dataclass
class CacheEntry:
    query: CacheQuery
    created: float
    response: dict
    provider: str
    cost_usd: float


class ResponseCache:
    def __init__(self, clock=monotonic):
        self.clock = clock
        self.config = CacheConfig()
        self.entries: OrderedDict[str, CacheEntry] = OrderedDict()
        self.counts = dict.fromkeys(("HIT-EXACT", "HIT-SEMANTIC", "MISS", "BYPASS"), 0)
        self.generation = 0

    def prune(self):
        now = self.clock()
        for key in list(self.entries):
            if now - self.entries[key].created >= self.config.ttl_seconds:
                del self.entries[key]
        while len(self.entries) > self.config.max_entries:
            self.entries.popitem(last=False)

    def lookup(self, query: CacheQuery | None):
        entry = None
        similarity = None
        if query is None or not self.config.enabled:
            status = "BYPASS"
        else:
            self.prune()
            entry = self.entries.get(query.exact_key)
            status = "HIT-EXACT" if entry else "MISS"
            if entry is None and query.vector is not None and query.vector.any():
                best_score = -1.0
                for candidate in self.entries.values():
                    other = candidate.query
                    if other.scope == query.scope and other.vector is not None:
                        score = min(1.0, float(np.dot(other.vector, query.vector)))
                        if (
                            score > 0
                            and score >= self.config.similarity_threshold
                            and score >= best_score
                        ):
                            entry, best_score = candidate, score
                if entry is not None:
                    status, similarity = "HIT-SEMANTIC", best_score
            if entry is not None:
                self.entries.move_to_end(entry.query.exact_key)
        self.counts[status] += 1
        return status, entry, similarity

    def put(
        self,
        query: CacheQuery,
        response: dict,
        provider: str,
        cost: float,
        generation: int,
    ):
        if self.config.enabled and generation == self.generation:
            self.entries[query.exact_key] = CacheEntry(
                query, self.clock(), response, provider, cost
            )
            self.entries.move_to_end(query.exact_key)
            self.prune()

    def clear(self):
        self.entries.clear()
        self.generation += 1

    def stats(self):
        self.prune()
        hits = self.counts["HIT-EXACT"] + self.counts["HIT-SEMANTIC"]
        lookups = hits + self.counts["MISS"]
        return {
            "entries": len(self.entries),
            "exact_hits": self.counts["HIT-EXACT"],
            "semantic_hits": self.counts["HIT-SEMANTIC"],
            "misses": self.counts["MISS"],
            "bypasses": self.counts["BYPASS"],
            "hit_rate": hits / lookups if lookups else 0.0,
            "config": asdict(self.config),
        }
