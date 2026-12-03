import hashlib
import json
import sqlite3
from contextlib import closing


def key_hash(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


SCHEMA = """
CREATE TABLE IF NOT EXISTS keys (
    id TEXT PRIMARY KEY, secret_hash TEXT UNIQUE NOT NULL, prefix TEXT NOT NULL,
    name TEXT NOT NULL, rpm INTEGER NOT NULL, tpm INTEGER NOT NULL,
    budget_usd REAL NOT NULL, spent_usd REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS traces (
    request_id TEXT PRIMARY KEY, created_at REAL NOT NULL, key_id TEXT,
    model TEXT NOT NULL, provider TEXT, upstream_model TEXT, status_code INTEGER NOT NULL,
    cache_status TEXT NOT NULL, similarity REAL, stream INTEGER NOT NULL,
    latency_ms REAL NOT NULL, ttft_ms REAL, prompt_tokens INTEGER NOT NULL,
    completion_tokens INTEGER NOT NULL, total_tokens INTEGER NOT NULL,
    cost_usd REAL NOT NULL, saved_cost_usd REAL NOT NULL, fallback_count INTEGER NOT NULL,
    attempts TEXT NOT NULL, request_preview TEXT NOT NULL, response_preview TEXT NOT NULL,
    error_code TEXT
);
CREATE INDEX IF NOT EXISTS trace_time ON traces(created_at DESC);
CREATE INDEX IF NOT EXISTS trace_key ON traces(key_id, created_at DESC);
CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY);
"""

KEY_FIELDS = "id, prefix, name, rpm, tpm, budget_usd, spent_usd, active"
TRACE_FIELDS = (
    "request_id",
    "created_at",
    "key_id",
    "model",
    "provider",
    "upstream_model",
    "status_code",
    "cache_status",
    "similarity",
    "stream",
    "latency_ms",
    "ttft_ms",
    "prompt_tokens",
    "completion_tokens",
    "total_tokens",
    "cost_usd",
    "saved_cost_usd",
    "fallback_count",
    "attempts",
    "request_preview",
    "response_preview",
    "error_code",
)


class Database:
    """Short synchronous transactions on a single connection owned by the app."""

    def __init__(self, path: str):
        self.conn = sqlite3.connect(path)
        self.conn.row_factory = sqlite3.Row
        with closing(self.conn.execute("PRAGMA journal_mode=WAL")):
            pass
        self.conn.executescript(SCHEMA)

    def close(self):
        self.conn.close()

    def rows(self, sql: str, args=()) -> list[dict]:
        with closing(self.conn.execute(sql, args)) as cursor:
            return [dict(row) for row in cursor]

    def one(self, sql: str, args=()) -> dict | None:
        with closing(self.conn.execute(sql, args)) as cursor:
            row = cursor.fetchone()
            return dict(row) if row else None

    def auth(self, secret: str):
        return self.one(
            f"SELECT {KEY_FIELDS} FROM keys WHERE secret_hash=? AND active=1",
            (key_hash(secret),),
        )

    def key(self, key_id: str):
        return self.one(f"SELECT {KEY_FIELDS} FROM keys WHERE id=?", (key_id,))

    def keys(self):
        return self.rows(f"SELECT {KEY_FIELDS} FROM keys ORDER BY rowid")

    def add_key(
        self,
        key_id: str,
        secret: str,
        name: str,
        rpm: int,
        tpm: int,
        budget_usd: float,
        active: bool = True,
    ):
        self.conn.execute(
            "INSERT INTO keys (id, secret_hash, prefix, name, rpm, tpm, budget_usd, active) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (key_id, key_hash(secret), secret[:10], name, rpm, tpm, budget_usd, active),
        )

    def update_key(self, key_id: str, changes: dict):
        allowed = ("name", "rpm", "tpm", "budget_usd", "active", "spent_usd")
        assignments = [f"{field}=?" for field in allowed if field in changes]
        if assignments:
            values = [changes[field] for field in allowed if field in changes]
            with self.conn:
                self.conn.execute(
                    f"UPDATE keys SET {', '.join(assignments)} WHERE id=?",
                    (*values, key_id),
                )
        return self.key(key_id)

    def save_trace(self, trace: dict):
        values = dict(trace, attempts=json.dumps(trace["attempts"], ensure_ascii=False))
        self.conn.execute(
            f"INSERT INTO traces ({', '.join(TRACE_FIELDS)}) VALUES ({','.join('?' for _ in TRACE_FIELDS)})",
            tuple(values[field] for field in TRACE_FIELDS),
        )

    def finish(self, trace: dict):
        with self.conn:
            self.save_trace(trace)
            if trace["cost_usd"] and trace["key_id"]:
                self.conn.execute(
                    "UPDATE keys SET spent_usd=spent_usd+? WHERE id=?",
                    (trace["cost_usd"], trace["key_id"]),
                )

    @staticmethod
    def decode_trace(row: dict) -> dict:
        return dict(
            row, attempts=json.loads(row["attempts"]), stream=bool(row["stream"])
        )

    def traces(self, filters: dict, limit: int, offset: int):
        clauses, args = [], []
        for field in ("key_id", "provider", "cache_status", "status_code"):
            if filters.get(field) is not None:
                clauses.append(f"{field}=?")
                args.append(filters[field])
        if filters.get("search"):
            clauses.append(
                "instr(lower(request_preview || ' ' || response_preview || ' ' || "
                "request_id || ' ' || model), lower(?)) > 0"
            )
            args.append(filters["search"])
        where = " WHERE " + " AND ".join(clauses) if clauses else ""
        total = self.one(f"SELECT count(*) AS n FROM traces{where}", args)["n"]
        rows = self.rows(
            f"SELECT * FROM traces{where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?",
            (*args, limit, offset),
        )
        return {
            "items": [self.decode_trace(row) for row in rows],
            "total": total,
            "limit": limit,
            "offset": offset,
        }
