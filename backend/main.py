from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .api_admin import router as admin_router
from .api_openai import router as openai_router
from .config import Settings
from .gateway import Gateway, error_body
from .seed import seed


def create_app(settings: Settings | None = None, *, upstream_transport=None) -> FastAPI:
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
    return app


app = create_app()
