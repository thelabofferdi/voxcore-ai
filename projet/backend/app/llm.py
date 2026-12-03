"""Thin OpenAI-compatible client for RodiumAi. No key => disabled => the app runs in offline demo mode."""
import json
from contextlib import contextmanager
from contextvars import ContextVar

import httpx

from .config import get_settings


class LLMError(RuntimeError):
    pass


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
        return bool(get_settings().rodium_api_key) and not _offline.get()

    async def chat_json(self, model: str, system: str, user: str, max_tokens: int = 700) -> dict:
        s = get_settings()
        if not self.enabled:
            raise LLMError("RodiumAi non configuré")
        body = {
            "model": model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": 0.2,
            "max_tokens": max_tokens,
            "response_format": {"type": "json_object"},
        }
        try:
            async with httpx.AsyncClient(timeout=s.llm_timeout_s) as c:
                r = await c.post(
                    s.rodium_api_base.rstrip("/") + "/chat/completions",
                    headers={"Authorization": f"Bearer {s.rodium_api_key}"},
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
            return data
        except (httpx.HTTPError, KeyError, IndexError, ValueError) as e:
            raise LLMError(f"{type(e).__name__}: {e}") from e


llm = LLM()
