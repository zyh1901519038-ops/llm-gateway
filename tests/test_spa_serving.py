import httpx
import pytest

from backend.config import Settings
from backend.main import create_app


@pytest.mark.asyncio
async def test_spa_static_serving_and_api_isolation(tmp_path):
    dist = tmp_path / "dist"
    assets = dist / "assets"
    assets.mkdir(parents=True)
    (dist / "index.html").write_text("<html><body>Aegis SPA</body></html>", encoding="utf-8")
    (assets / "app.js").write_text("console.log('aegis');", encoding="utf-8")

    settings = Settings(
        db_path=str(tmp_path / "spa.db"),
        public_demo_mode=True,
        seed_demo_data=False,
    )
    app = create_app(settings, frontend_dist=dist)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            root = await client.get("/")
            assert root.status_code == 200
            assert "Aegis SPA" in root.text

            spa_route = await client.get("/traces/some-deep-link")
            assert spa_route.status_code == 200
            assert "Aegis SPA" in spa_route.text

            asset = await client.get("/assets/app.js")
            assert asset.status_code == 200
            assert "aegis" in asset.text

            health = await client.get("/health")
            assert health.status_code == 200
            assert health.json()["status"] == "ok"

            overview = await client.get("/api/overview")
            assert overview.status_code == 200
            assert "total_requests" in overview.json()

            missing_api = await client.get("/api/nonexistent")
            assert missing_api.status_code == 404
            assert missing_api.json()["detail"] == "Not Found"

            openapi = await client.get("/openapi.json")
            assert openapi.status_code == 200
