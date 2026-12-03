import os
from dataclasses import dataclass


def env_bool(name: str, default: bool) -> bool:
    return os.getenv(name, str(default)).strip().lower() in {"true", "1", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    db_path: str = "gateway.db"
    public_demo_mode: bool = True
    seed_demo_data: bool = True
    admin_api_key: str | None = None
    upstream_timeout_sec: float = 20.0

    @classmethod
    def from_env(cls) -> "Settings":
        demo = env_bool("PUBLIC_DEMO_MODE", True)
        return cls(
            db_path=os.getenv("GATEWAY_DB_PATH", "gateway.db"),
            public_demo_mode=demo,
            seed_demo_data=env_bool("SEED_DEMO_DATA", demo),
            admin_api_key=os.getenv("GATEWAY_ADMIN_API_KEY"),
            upstream_timeout_sec=float(os.getenv("UPSTREAM_TIMEOUT_SEC", "20")),
        )
