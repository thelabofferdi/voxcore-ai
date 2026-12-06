"""Server-side voice. STT: POST /audio/transcriptions, TTS: POST /audio/speech.
Backends resolved by config (voice_backend): Mistral Voxtral (default when a Mistral key is
set), Deepgram, or RodiumAi's OpenAI-compatible audio endpoints.

No API key (or a failing call) => VoiceError, and the frontend falls back to the browser's
Web Speech API, so a call is never blocked by the voice provider.
"""
import asyncio
import base64
import logging
import time

import httpx

from .config import get_settings, voice_backend
from .llm import is_transient

logger = logging.getLogger("voxcore.voice")


class VoiceError(RuntimeError):
    pass


def available() -> dict:
    s = get_settings()
    name, _, _ = voice_backend(s)
    on = name != "none"
    models = {
        "stt": {"mistral": s.model_stt_mistral, "deepgram": s.model_stt_deepgram, "rodiumai": s.model_stt}[name] if on else "",
        "tts": {"mistral": s.model_tts_mistral, "deepgram": s.model_tts_deepgram, "rodiumai": s.model_tts}[name] if on else "",
        "voice": {"mistral": s.tts_voice_mistral, "deepgram": "", "rodiumai": s.tts_voice}[name] if on else "",
    }
    return {
        "stt": on,
        "tts": on,
        "provider": name,
        "models": models,
        "fallback": "browser-web-speech",
    }


async def _stt_mistral(base: str, key: str, s, audio: bytes, filename: str, content_type: str) -> tuple[str, float | None]:
    async with httpx.AsyncClient(timeout=60.0) as c:
        r = await c.post(
            base + "/audio/transcriptions",
            headers={"Authorization": f"Bearer {key}"},
            files={"file": (filename or "audio.webm", audio, content_type or "application/octet-stream")},
            data={"model": s.model_stt_mistral, "language": "fr"},
        )
        r.raise_for_status()
    return (r.json().get("text") or "").strip(), None  # Voxtral batch returns no per-utterance confidence


async def _stt_deepgram(s, audio: bytes, content_type: str) -> tuple[str, float | None]:
    async with httpx.AsyncClient(timeout=60.0) as c:
        r = await c.post(
            s.deepgram_api_base.rstrip("/")
            + f"/v1/listen?model={s.model_stt_deepgram}&language=fr&smart_format=true&punctuate=true",
            headers={"Authorization": f"Token {s.deepgram_api_key}", "Content-Type": content_type or "application/octet-stream"},
            content=audio,
        )
        r.raise_for_status()
    ch = r.json()["results"]["channels"][0]
    alts = ch["alternatives"]
    return ((alts[0]["transcript"] if alts else "").strip(), alts[0].get("confidence") if alts else None)


async def stt_full(audio: bytes, filename: str, content_type: str) -> dict:
    """STT with the provider's confidence score, so the caller can ask for a repeat when unsure.
    One retry with backoff on transient errors (timeout/429/5xx)."""
    s = get_settings()
    name, base, key = voice_backend(s)
    if name == "none":
        raise VoiceError("Voix serveur non configurée : aucune clé (Mistral, Deepgram ou RodiumAi).")
    last: Exception | None = None
    for attempt in range(1 + max(0, s.llm_retries)):
        try:
            if name == "mistral":
                text, conf = await _stt_mistral(base, key, s, audio, filename, content_type)
            elif name == "deepgram":
                text, conf = await _stt_deepgram(s, audio, content_type)
            else:
                text, conf = await _stt_rodiumai(s, audio, filename, content_type), None
            return {"text": text, "confidence": conf}
        except (httpx.HTTPError, ValueError, KeyError) as e:
            last = e
            if attempt < s.llm_retries and is_transient(e):
                logger.warning("stt retry %d après %s: %s", attempt + 1, type(e).__name__, e)
                await asyncio.sleep(s.llm_retry_backoff_s * (attempt + 1))
                continue
            break
    raise VoiceError(f"STT: {type(last).__name__}: {last}") from last


async def _stt_rodiumai(s, audio: bytes, filename: str, content_type: str) -> str:
    async with httpx.AsyncClient(timeout=60.0) as c:
        r = await c.post(
            s.rodium_api_base.rstrip("/") + "/audio/transcriptions",
            headers={"Authorization": f"Bearer {s.rodium_api_key}"},
            files={"file": (filename or "audio.webm", audio, content_type or "application/octet-stream")},
            data={"model": s.model_stt, "language": "fr"},
        )
        r.raise_for_status()
    return (r.json().get("text") or "").strip()


async def stt(audio: bytes, filename: str, content_type: str) -> str:
    if not audio:
        raise VoiceError("Audio vide.")
    d = await stt_full(audio, filename, content_type)
    return d["text"]


# Tenant "timbre" choices mapped to Voxtral FR voices (only fr_marie_* slugs are accepted by the API).
VOXTRAL_TIMBRE = {"chaleureuse": "fr_marie_neutral", "dynamique": "fr_marie_excited", "neutre": "fr_marie_curious"}


def mistral_voice(timbre: str = "") -> str:
    s = get_settings()
    return VOXTRAL_TIMBRE.get(timbre, s.tts_voice_mistral)


async def _tts_mistral(base: str, key: str, s, text: str, voice: str = "") -> bytes:
    """Voxtral TTS returns JSON {"audio_data": <base64 mp3>}."""
    async with httpx.AsyncClient(timeout=60.0) as c:
        r = await c.post(
            base + "/audio/speech",
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            json={"model": s.model_tts_mistral, "input": text, "voice": voice or s.tts_voice_mistral},
        )
        r.raise_for_status()
    return base64.b64decode(r.json()["audio_data"])


async def _tts_deepgram(s, text: str) -> bytes:
    async with httpx.AsyncClient(timeout=60.0) as c:
        r = await c.post(
            s.deepgram_api_base.rstrip("/") + f"/v1/speak?model={s.model_tts_deepgram}",
            headers={"Authorization": f"Token {s.deepgram_api_key}", "Content-Type": "application/json"},
            json={"text": text},
        )
        r.raise_for_status()
    return r.content


async def _tts_rodiumai(s, text: str) -> bytes:
    async with httpx.AsyncClient(timeout=60.0) as c:
        r = await c.post(
            s.rodium_api_base.rstrip("/") + "/audio/speech",
            headers={"Authorization": f"Bearer {s.rodium_api_key}"},
            json={"model": s.model_tts, "voice": s.tts_voice, "input": text, "response_format": "mp3"},
        )
        r.raise_for_status()
    return r.content


_tts_cache: dict[str, bytes] = {}  # text -> audio bytes: greetings/closers repeat constantly, cache them

_SPEAK_SUBS: list[tuple[str, str]] = [
    (r"\bF\s?CFA\b", "francs CFA"),          # "FCFA" must not be spelled letter by letter
    (r"\bFCFA\b", "francs CFA"),
    (r"\b(\d[\d\s]*)\s?€\b", r"\1 euros"),
    (r"(\d)\s?[x×]\s?(\d)\s?m\b", r"\1 mètres sur \2 mètres"),
]


def speakify(text: str) -> str:
    """Normalize text for speech synthesis: acronyms and symbols the TTS would spell out."""
    import re

    out = text
    for pat, rep in _SPEAK_SUBS:
        out = re.sub(pat, rep, out, flags=re.I)
    return out


async def tts(text: str, voice_timbre: str = "") -> bytes:
    s = get_settings()
    name, base, key = voice_backend(s)
    if name == "none":
        raise VoiceError("Voix serveur non configurée : aucune clé (Mistral, Deepgram ou RodiumAi).")
    text = speakify((text or "").strip()[:4000])
    if not text:
        raise VoiceError("Texte vide.")
    model = {"mistral": s.model_tts_mistral, "deepgram": s.model_tts_deepgram, "rodiumai": s.model_tts}[name]
    voice_slug = mistral_voice(voice_timbre) if name == "mistral" else ""
    key_cache = f"{name}|{model}|{voice_slug}|{text}"
    if key_cache in _tts_cache:
        return _tts_cache[key_cache]
    last: Exception | None = None
    for attempt in range(1 + max(0, s.llm_retries)):
        t0 = time.monotonic()
        try:
            if name == "mistral":
                audio = await _tts_mistral(base, key, s, text, voice_slug)
            elif name == "deepgram":
                audio = await _tts_deepgram(s, text)
            else:
                audio = await _tts_rodiumai(s, text)
            logger.info("tts ok provider=%s attempt=%d %.0fms", name, attempt + 1, (time.monotonic() - t0) * 1000)
            if len(_tts_cache) > 200:
                _tts_cache.clear()
            _tts_cache[key_cache] = audio
            return audio
        except (httpx.HTTPError, ValueError, KeyError) as e:
            last = e
            if attempt < s.llm_retries and is_transient(e):
                logger.warning("tts retry %d après %s: %s", attempt + 1, type(e).__name__, e)
                await asyncio.sleep(s.llm_retry_backoff_s * (attempt + 1))
                continue
            break
    raise VoiceError(f"TTS: {type(last).__name__}: {last}") from last
