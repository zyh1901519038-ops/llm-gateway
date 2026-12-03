from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .api_admin import router as admin_router
from .api_openai import router as openai_router
from .config import Settings
from .gateway import Gateway, error_body
from .seed import seed

DEFAULT_FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
RESERVED_PREFIXES = ("api", "v1", "docs", "redoc", "openapi.json", "health")


def create_app(
    settings: Settings | None = None,
    *,
    upstream_transport=None,
    frontend_dist: Path | None = None,
) -> FastAPI:
    settings = settings or Settings.from_env()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        async with httpx.AsyncClient(
            timeout=settings.upstream_timeout_sec,
            transport=upstream_transport,
        ) as client:
            gateway = Gateway(settings, client)
            try:
                seed(gateway.db, settings.public_demo_mode, settings.seed_demo_data)
                app.state.gateway = gateway
                yield
            finally:
                gateway.db.close()

    app = FastAPI(title="Aegis LLM Gateway", version="0.1.0", lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        if request.url.path.startswith("/v1/"):
            issue = exc.errors()[0]
            body = error_body(issue["msg"], "invalid_request_error", "invalid_request")
            body["error"]["param"] = (
                ".".join(str(part) for part in issue["loc"][1:]) or None
            )
            return JSONResponse(body, status_code=400)
        return await request_validation_exception_handler(request, exc)

    app.include_router(openai_router)
    app.include_router(admin_router)

    dist_dir = (frontend_dist or DEFAULT_FRONTEND_DIST).resolve()
    index_file = dist_dir / "index.html"
    if index_file.is_file():
        assets_dir = dist_dir / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def spa_fallback(full_path: str):
            first_segment = full_path.split("/", 1)[0]
            if first_segment in RESERVED_PREFIXES:
                raise HTTPException(status_code=404, detail="Not Found")
            if full_path:
                candidate = (dist_dir / full_path).resolve()
                if candidate.is_relative_to(dist_dir) and candidate.is_file():
                    return FileResponse(candidate)
            return FileResponse(index_file)

    return app


app = create_app()
