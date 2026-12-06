"""Thin OpenAI-compatible chat client. Backend resolved by config: Mistral (api.mistral.ai)
or RodiumAi. No key => disabled => the app runs in offline demo mode.

Transient failures (timeout, 429, 5xx) are retried once with a short backoff
(settings llm_retries / llm_retry_backoff_s) before raising LLMError."""
import asyncio
import json
import logging
import time
from contextlib import contextmanager
from contextvars import ContextVar

import httpx

from .config import get_settings, llm_backend

logger = logging.getLogger("voxcore.llm")


class LLMError(RuntimeError):
    pass


def is_transient(e: Exception) -> bool:
    """Erreurs transitoires qui valent un retry : timeout, 429, 5xx, reset réseau."""
    if isinstance(e, httpx.TimeoutException) or isinstance(e, httpx.TransportError):
        return True
    if isinstance(e, httpx.HTTPStatusError):
        return e.response.status_code == 429 or e.response.status_code >= 500
    return False


_offline: ContextVar[bool] = ContextVar("voxcore_llm_offline", default=False)


@contextmanager
def offline():
    """Force the offline engine (used when replaying scripted demo calls: no paid API calls, no latency)."""
    tok = _offline.set(True)
    try:
        yield
    finally:
        _offline.reset(tok)


class LLM:
    @property
    def enabled(self) -> bool:
        return llm_backend(get_settings())[0] != "none" and not _offline.get()

    @staticmethod
    def chat_model(model: str) -> str:
        """Map a settings model id to the resolved backend: RodiumAi-style ids ("vendor/model")
        become the configured Mistral model when the Mistral backend is active."""
        name, _, _ = llm_backend(get_settings())
        if name == "mistral" and "/" in model:
            return get_settings().model_rag_mistral
        return model

    async def chat_json(self, model: str, system: str, user: str, max_tokens: int = 700) -> dict:
        s = get_settings()
        if not self.enabled:
            raise LLMError("LLM non configuré")
        _, base, key = llm_backend(s)
        body = {
            "model": self.chat_model(model),
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": 0.2,
            "max_tokens": max_tokens,
            "response_format": {"type": "json_object"},
        }
        last: Exception | None = None
        for attempt in range(1 + max(0, s.llm_retries)):
            t0 = time.monotonic()
            try:
                async with httpx.AsyncClient(timeout=s.llm_timeout_s) as c:
                    r = await c.post(
                        base + "/chat/completions",
                        headers={"Authorization": f"Bearer {key}"},
                        json=body,
                    )
                    r.raise_for_status()
                choice = r.json()["choices"][0]
                content = (choice["message"]["content"] or "").strip()
                if choice.get("finish_reason") == "length":
                    raise ValueError("réponse tronquée (max_tokens)")
                if content.startswith("```"):  # some models fence their JSON
                    content = content.strip("`").removeprefix("json").strip()
                if not content.startswith("{") and "{" in content:
                    content = content[content.index("{") : content.rindex("}") + 1]
                data = json.loads(content)
                if not isinstance(data, dict):
                    raise ValueError("JSON non objet")
                logger.info("chat_json ok model=%s attempt=%d %.0fms", body["model"], attempt + 1, (time.monotonic() - t0) * 1000)
                return data
            except (httpx.HTTPError, KeyError, IndexError, ValueError) as e:
                last = e
                if attempt < s.llm_retries and is_transient(e):
                    logger.warning("chat_json retry %d après %s: %s", attempt + 1, type(e).__name__, e)
                    await asyncio.sleep(s.llm_retry_backoff_s * (attempt + 1))
                    continue
                break
        raise LLMError(f"{type(last).__name__}: {last}") from last


    async def chat_stream(self, model: str, system: str, user: str, max_tokens: int = 700):
        """Yield text deltas of a chat completion (SSE). Used for realtime voice: the caller speaks
        while the model is still generating, instead of waiting for the full answer."""
        s = get_settings()
        if not self.enabled:
            raise LLMError("LLM non configuré")
        _, base, key = llm_backend(s)
        body = {
            "model": self.chat_model(model),
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": 0.2,
            "max_tokens": max_tokens,
            "stream": True,
        }
        # Retry uniquement si l'erreur survient avant le premier delta (après, on ne peut pas
        # rejouer le stream sans répéter le début à l'appelant).
        for attempt in range(1 + max(0, s.llm_retries)):
            got_delta = False
            try:
                async with httpx.AsyncClient(timeout=s.llm_timeout_s) as c:
                    async with c.stream(
                        "POST",
                        base + "/chat/completions",
                        headers={"Authorization": f"Bearer {key}"},
                        json=body,
                    ) as r:
                        r.raise_for_status()
                        async for line in r.aiter_lines():
                            if not line.startswith("data: "):
                                continue
                            data = line[6:].strip()
                            if data == "[DONE]":
                                break
                            try:
                                chunk = json.loads(data)
                            except ValueError:
                                continue
                            content = (chunk.get("choices") or [{}])[0].get("delta", {}).get("content")
                            if content:
                                got_delta = True
                                yield content
                return
            except httpx.HTTPError as e:
                if attempt < s.llm_retries and not got_delta and is_transient(e):
                    logger.warning("chat_stream retry %d après %s: %s", attempt + 1, type(e).__name__, e)
                    await asyncio.sleep(s.llm_retry_backoff_s * (attempt + 1))
                    continue
                raise LLMError(f"{type(e).__name__}: {e}") from e


llm = LLM()
