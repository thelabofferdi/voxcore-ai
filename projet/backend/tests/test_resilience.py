"""Résilience backend : retries LLM sur erreurs transitoires, cache des embeddings de requêtes."""
import asyncio

import httpx
import pytest

from app import embeddings as emb_mod
from app import llm as llm_mod
from app.config import get_settings

run = asyncio.get_event_loop().run_until_complete if False else asyncio.run  # helper simple


def _mock_client(monkeypatch, module, handler):
    real = httpx.AsyncClient
    monkeypatch.setattr(module.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))


@pytest.fixture
def rodium(monkeypatch):
    monkeypatch.setenv("VOXCORE_RODIUM_API_KEY", "k")
    monkeypatch.setenv("VOXCORE_PROVIDER", "rodiumai")
    get_settings.cache_clear()
    yield
    monkeypatch.delenv("VOXCORE_PROVIDER")
    get_settings.cache_clear()


def test_chat_json_retries_on_503(rodium, monkeypatch):
    """503 puis 200 : un retry suffit, la réponse est bonne."""
    calls = {"n": 0}

    def handler(request: httpx.Request):
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(503, json={"error": "overloaded"})
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"ok": true}'}}]})

    _mock_client(monkeypatch, llm_mod, handler)
    out = run(llm_mod.llm.chat_json("m/x", "sys", "usr"))
    assert out == {"ok": True}
    assert calls["n"] == 2


def test_chat_json_no_retry_on_400(rodium, monkeypatch):
    """400 = erreur client : on ne retry pas, LLMError immédiate."""
    calls = {"n": 0}

    def handler(request: httpx.Request):
        calls["n"] += 1
        return httpx.Response(400, json={"error": "bad request"})

    _mock_client(monkeypatch, llm_mod, handler)
    with pytest.raises(llm_mod.LLMError):
        run(llm_mod.llm.chat_json("m/x", "sys", "usr"))
    assert calls["n"] == 1


def test_embed_query_uses_lru_cache(rodium, monkeypatch):
    """Même question deux fois dans un appel = un seul appel API embeddings."""
    calls = {"n": 0}

    def handler(request: httpx.Request):
        calls["n"] += 1
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [0.1, 0.2]}]})

    _mock_client(monkeypatch, emb_mod, handler)
    emb_mod._query_cache.clear()
    a = run(emb_mod.embed_query("  tarif   campagne ? "))
    b = run(emb_mod.embed_query("tarif campagne ?"))  # normalisation des espaces => même clé
    assert a == b == [0.1, 0.2]
    assert calls["n"] == 1
    emb_mod._query_cache.clear()


def test_is_transient_classification():
    req = httpx.Request("POST", "http://x")
    assert llm_mod.is_transient(httpx.ConnectTimeout("t", request=req))
    assert llm_mod.is_transient(httpx.Response(503, request=req) and httpx.HTTPStatusError("s", request=req, response=httpx.Response(503, request=req)))
    assert llm_mod.is_transient(httpx.HTTPStatusError("r", request=req, response=httpx.Response(429, request=req)))
    assert not llm_mod.is_transient(httpx.HTTPStatusError("b", request=req, response=httpx.Response(400, request=req)))
    assert not llm_mod.is_transient(ValueError("nope"))
