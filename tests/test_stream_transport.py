import asyncio
import json
from dataclasses import replace

import httpx
import pytest
from conftest import chat
from starlette.requests import ClientDisconnect

from backend.config import Settings
from backend.main import create_app


class UpstreamStream(httpx.AsyncByteStream):
    def __init__(self, *, truncate: bool):
        self.truncate = truncate
        self.release = asyncio.Event()
        self.closed = False

    async def __aiter__(self):
        yield b'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n'
        yield b'data: {"choices":[{"delta":{"content":"First"}}]}\n\n'
        await self.release.wait()
        if not self.truncate:
            yield b'data: {"choices":[{"delta":{"content":" second"}}]}\n\n'
            yield b'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'
            yield b"data: [DONE]\n\n"

    async def aclose(self):
        self.closed = True


@pytest.mark.parametrize(
    "behavior", ["success", "truncated", "disconnect", "disconnect_at_headers"]
)
async def test_asgi_stream_releases_upstream_and_finalizes_trace(
    tmp_path, monkeypatch, behavior
):
    monkeypatch.setenv("OPENAI_API_KEY", "fixture-token")
    source = UpstreamStream(truncate=behavior == "truncated")

    async def handler(request):
        return httpx.Response(200, stream=source)

    app = create_app(
        Settings(str(tmp_path / "stream.db"), seed_demo_data=False),
        upstream_transport=httpx.MockTransport(handler),
    )
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.4"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/v1/chat/completions",
        "query_string": b"",
        "headers": [(b"content-type", b"application/json")],
    }
    chunks = []
    body = json.dumps(chat(stream=True)).encode()

    async def receive():
        return {"type": "http.request", "body": body, "more_body": False}

    async def send(message):
        if message["type"] == "http.response.start":
            if behavior == "disconnect_at_headers":
                raise OSError("socket closed")
            assert message["status"] == 200
        elif message["body"]:
            chunk = message["body"].decode()
            chunks.append(chunk)
            if '"content":"First"' in chunk:
                if behavior == "disconnect":
                    raise OSError("socket closed")
                # The upstream cannot finish until the first content reaches ASGI send.
                source.release.set()

    async with app.router.lifespan_context(app):
        gateway = app.state.gateway
        gateway.router.circuit.failure_threshold = 1
        provider = gateway.router.providers["primary-gpt4o"]
        if behavior.startswith("disconnect"):
            # A disconnected half-open probe frees its slot without recording a failure.
            breaker = provider.breaker
            breaker.finish(breaker.acquire(), 10, "prior outage")
            breaker.config = replace(
                breaker.config, recovery_timeout_sec=0, half_open_max_calls=1
            )
            with pytest.raises(ClientDisconnect):
                await asyncio.wait_for(app(scope, receive, send), 2)
            assert breaker.state == "HALF_OPEN"
            assert breaker.available()
        else:
            await asyncio.wait_for(app(scope, receive, send), 2)
            assert chunks[-1] == "data: [DONE]\n\n"
        assert source.closed
        row = gateway.db.one("SELECT * FROM traces")
        expected = {
            "success": 200,
            "truncated": 502,
            "disconnect": 499,
            "disconnect_at_headers": 499,
        }
        assert row["status_code"] == expected[behavior]
        assert len(json.loads(row["attempts"])) == 1
        assert gateway.cache.stats()["entries"] == int(behavior == "success")
        if behavior == "truncated":
            assert any("ended before [DONE]" in chunk for chunk in chunks)
            assert provider.breaker.state == "OPEN"
