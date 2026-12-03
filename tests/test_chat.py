import json

import httpx
import pytest
from conftest import auth, chat, trace

from backend.config import Settings
from backend.main import create_app

CHAT = "/v1/chat/completions"


@pytest.mark.parametrize(
    "model,provider",
    [
        ("gpt-4o-route", "primary-gpt4o"),
        ("deepseek-route", "backup-deepseek"),
        ("fast-route", "fast-mini"),
        ("primary-gpt4o", "primary-gpt4o"),
        ("backup-deepseek", "backup-deepseek"),
        ("fast-mini", "fast-mini"),
    ],
)
async def test_completion(client, model, provider):
    response = await client.post(CHAT, json=chat(model))
    assert response.status_code == 200
    body = response.json()
    assert body["object"] == "chat.completion"
    assert body["id"].endswith(response.headers["X-Gateway-Request-Id"])
    assert "cooldown" in body["choices"][0]["message"]["content"]
    assert response.headers["X-Gateway-Model"] == body["model"]
    assert response.headers["X-Gateway-Provider"] == provider
    assert response.headers["X-Cache"] == "MISS"
    assert response.headers["X-Gateway-Fallback-Count"] == "0"
    captured = await trace(client, response)
    assert (
        float(response.headers["X-Gateway-Latency-Ms"])
        >= captured["latency_ms"] - 0.001
    )
    assert 0 < captured["ttft_ms"] <= captured["latency_ms"]
    assert captured["total_tokens"] == body["usage"]["total_tokens"]
    assert (
        captured["prompt_tokens"] + captured["completion_tokens"]
        == captured["total_tokens"]
    )
    assert captured["cost_usd"] > 0
    assert captured["attempts"][0]["status"] == 200


@pytest.mark.parametrize(
    "header,status",
    [
        (None, 200),
        ("Bearer demo", 200),
        ("Bearer sk-gw-demo-dev", 200),
        ("Bearer invalid", 401),
        ("Basic sk-gw-demo-dev", 401),
        ("Bearer", 401),
        ("", 401),
        ("Bearer demo-invalid", 401),
    ],
)
async def test_auth(client, header, status):
    headers = {} if header is None else {"Authorization": header}
    response = await client.post(CHAT, json=chat("fast-route"), headers=headers)
    assert response.status_code == status
    if status == 401:
        assert response.json()["error"]["code"] == "invalid_api_key"


async def test_public_model_list(client):
    response = await client.get("/v1/models")
    assert response.json()["object"] == "list"
    assert len(response.json()["data"]) == 6
    assert all(model["object"] == "model" for model in response.json()["data"])
    assert (await client.get("/v1/models", headers=auth("bad"))).status_code == 401


@pytest.mark.parametrize(
    "body,status,code",
    [
        ({"model": "fast-route", "messages": []}, 400, "invalid_request"),
        (chat("不支持的模型"), 404, "model_not_found"),
        (chat(temperature=5), 400, "invalid_request"),
        (chat(max_tokens=0), 400, "invalid_request"),
    ],
)
async def test_invalid_chat(client, body, status, code):
    response = await client.post(CHAT, json=body)
    assert response.status_code == status
    assert response.json()["error"]["code"] == code


def parse_sse(response):
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.text.endswith("data: [DONE]\n\n")
    lines = [line for line in response.text.splitlines() if line.startswith("data: ")]
    return [json.loads(line[6:]) for line in lines[:-1]]


@pytest.mark.parametrize("warm_cache", [False, True])
@pytest.mark.parametrize("include_usage", [False, True])
async def test_sse(client, warm_cache, include_usage):
    payload = chat("fast-route")
    if warm_cache:
        warm = await client.post(CHAT, json=payload)
    response = await client.post(
        CHAT,
        json={
            **payload,
            "stream": True,
            "stream_options": {"include_usage": include_usage},
        },
    )
    events = parse_sse(response)
    assert all(event["object"] == "chat.completion.chunk" for event in events)
    assert len({event["id"] for event in events}) == 1
    chunks = [event["choices"][0] for event in events if event["choices"]]
    assert chunks[0]["delta"]["role"] == "assistant"
    assert chunks[-1]["finish_reason"] == "stop"
    words = "".join(chunk["delta"].get("content", "") for chunk in chunks)
    assert "half-open probes" in words
    assert response.headers["X-Cache"] == ("HIT-EXACT" if warm_cache else "MISS")
    captured = await trace(client, response)
    assert captured["stream"] is True
    assert captured["response_preview"] == words
    assert 0 < captured["ttft_ms"] <= captured["latency_ms"]
    assert captured["completion_tokens"] > 0
    if include_usage:
        assert events[-1]["choices"] == []
        assert events[-1]["usage"]["total_tokens"] == captured["total_tokens"]
    else:
        assert all("usage" not in item for item in events)
    if warm_cache:
        assert words == warm.json()["choices"][0]["message"]["content"]
        assert captured["saved_cost_usd"] == (await trace(client, warm))["cost_usd"]
    else:
        assert captured["latency_ms"] - captured["ttft_ms"] > 15
        cached = await client.post(CHAT, json=payload)
        assert cached.headers["X-Cache"] == "HIT-EXACT"
        assert cached.json()["choices"][0]["message"]["content"] == words


@pytest.mark.parametrize("stream", [False, True])
async def test_optional_http_upstream(tmp_path, monkeypatch, stream):
    monkeypatch.setenv("OPENAI_API_KEY", "test-upstream")
    monkeypatch.setenv("OPENAI_BASE_URL", "https://upstream.test/v1/")
    monkeypatch.setenv("OPENAI_MODEL", "external-model")
    tokens = {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}

    async def handler(request):
        assert request.url == "https://upstream.test/v1/chat/completions"
        assert request.headers["Authorization"] == "Bearer test-upstream"
        body = json.loads(request.content)
        assert body["model"] == "external-model"
        assert body["stream"] is stream
        if stream:
            assert body["stream_options"]["include_usage"] is True
            events = [
                {"choices": [{"index": 0, "delta": {"role": "assistant"}}]},
                {
                    "choices": [
                        {"index": 0, "delta": {"content": "Test upstream answer"}}
                    ]
                },
                {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]},
                {"choices": [], "usage": tokens},
            ]
            sse = "".join(f"data: {json.dumps(event)}\n\n" for event in events)
            return httpx.Response(200, text=sse + "data: [DONE]\n\n")
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "index": 0,
                        "message": {
                            "role": "assistant",
                            "content": "Test upstream answer",
                        },
                        "finish_reason": "stop",
                    }
                ],
                "usage": tokens,
            },
        )

    settings = Settings(str(tmp_path / "real.db"), False, False, "admin-key")
    app = create_app(settings, upstream_transport=httpx.MockTransport(handler))
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            assert (await client.post(CHAT, json=chat())).status_code == 401
            assert (
                await client.post(CHAT, json=chat(), headers=auth("demo"))
            ).status_code == 401
            assert (await client.get("/api/keys")).status_code == 403
            assert (
                await client.get("/api/keys", headers=auth("admin-key"))
            ).json() == []
            key = await client.post(
                "/api/keys", json={"name": "test"}, headers=auth("admin-key")
            )
            response = await client.post(
                CHAT,
                json=chat(
                    stream=stream,
                    stream_options={"include_usage": True} if stream else None,
                ),
                headers=auth(key.json()["api_key"]),
            )
            assert response.status_code == 200
            assert response.headers["X-Gateway-Model"] == "external-model"
            assert "Test upstream answer" in response.text
            assert (parse_sse(response)[-1] if stream else response.json())[
                "usage"
            ] == tokens
            request_id = response.headers["X-Gateway-Request-Id"]
            row = (
                await client.get(f"/api/traces/{request_id}", headers=auth("admin-key"))
            ).json()
            assert row["cost_usd"] == pytest.approx(75e-6)
            assert row["ttft_ms"] > 0
