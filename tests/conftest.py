import httpx
import pytest

from backend.config import Settings
from backend.main import create_app


@pytest.fixture(autouse=True)
def clean_provider_environment(monkeypatch):
    for family in ("OPENAI", "DEEPSEEK", "MINI"):
        for suffix in ("API_KEY", "BASE_URL", "MODEL"):
            monkeypatch.delenv(f"{family}_{suffix}", raising=False)


@pytest.fixture
async def client(tmp_path):
    app = create_app(Settings(db_path=str(tmp_path / "test.db"), seed_demo_data=False))
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            yield client


def chat(model="gpt-4o-route", text="Explain how a circuit breaker works.", **options):
    return {"model": model, "messages": [{"role": "user", "content": text}], **options}


def auth(secret):
    return {"Authorization": f"Bearer {secret}"}


async def trace(client, response):
    result = await client.get("/api/traces/" + response.headers["X-Gateway-Request-Id"])
    assert result.status_code == 200
    return result.json()
