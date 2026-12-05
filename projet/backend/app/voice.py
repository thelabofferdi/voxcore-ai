"""Server-side voice through RodiumAi's OpenAI-compatible audio endpoints:
  POST /v1/audio/transcriptions  (STT)   and   POST /v1/audio/speech  (TTS).

No API key (or a failing call) => VoiceError, and the frontend falls back to the browser's
Web Speech API, so a call is never blocked by the voice provider.
"""
import httpx

from .config import get_settings


class VoiceError(RuntimeError):
    pass


def available() -> dict:
    s = get_settings()
    dg = bool(s.deepgram_api_key)
    rd = bool(s.rodium_api_key)
    on = dg or rd
    return {
        "stt": on,
        "tts": on,
        "provider": "deepgram" if dg else ("rodiumai" if rd else "none"),
        "models": {
            "stt": s.model_stt_deepgram if dg else s.model_stt,
            "tts": s.model_tts_deepgram if dg else s.model_tts,
            "voice": s.tts_voice,
        },
        "fallback": "browser-web-speech",
    }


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
    """STT with the provider's confidence score, so the caller can ask for a repeat when unsure."""
    s = get_settings()
    if s.deepgram_api_key:
        text, conf = await _stt_deepgram(s, audio, content_type)
        return {"text": text, "confidence": conf}
    text = await stt(audio, filename, content_type)
    return {"text": text, "confidence": None}


async def stt(audio: bytes, filename: str, content_type: str) -> str:
    s = get_settings()
    if not s.deepgram_api_key and not s.rodium_api_key:
        raise VoiceError("Voix serveur non configurée : pas de clé (VOXCORE_DEEPGRAM_API_KEY ou VOXCORE_RODIUM_API_KEY).")
    if not audio:
        raise VoiceError("Audio vide.")
    if s.deepgram_api_key:
        text, _conf = await _stt_deepgram(s, audio, content_type)
        return text
    async with httpx.AsyncClient(timeout=60.0) as c:
        r = await c.post(
            s.rodium_api_base.rstrip("/") + "/audio/transcriptions",
            headers={"Authorization": f"Bearer {s.rodium_api_key}"},
            files={"file": (filename or "audio.webm", audio, content_type or "application/octet-stream")},
            data={"model": s.model_stt, "language": "fr"},
        )
        r.raise_for_status()
    return (r.json().get("text") or "").strip()


async def _tts_deepgram(s, text: str) -> bytes:
    async with httpx.AsyncClient(timeout=60.0) as c:
        r = await c.post(
            s.deepgram_api_base.rstrip("/") + f"/v1/speak?model={s.model_tts_deepgram}",
            headers={"Authorization": f"Token {s.deepgram_api_key}", "Content-Type": "application/json"},
            json={"text": text},
        )
        r.raise_for_status()
    return r.content


_tts_cache: dict[str, bytes] = {}  # text -> audio bytes: greetings/closers repeat constantly, cache them


async def tts(text: str) -> bytes:
    s = get_settings()
    if not s.deepgram_api_key and not s.rodium_api_key:
        raise VoiceError("Voix serveur non configurée : pas de clé (VOXCORE_DEEPGRAM_API_KEY ou VOXCORE_RODIUM_API_KEY).")
    text = (text or "").strip()[:4000]
    if not text:
        raise VoiceError("Texte vide.")
    key = f"{s.model_tts_deepgram if s.deepgram_api_key else s.model_tts}|{text}"
    if key in _tts_cache:
        return _tts_cache[key]
    if s.deepgram_api_key:
        audio = await _tts_deepgram(s, text)
    else:
        async with httpx.AsyncClient(timeout=60.0) as c:
            r = await c.post(
                s.rodium_api_base.rstrip("/") + "/audio/speech",
                headers={"Authorization": f"Bearer {s.rodium_api_key}"},
                json={"model": s.model_tts, "voice": s.tts_voice, "input": text, "response_format": "mp3"},
            )
            r.raise_for_status()
        audio = r.content
    if len(_tts_cache) > 200:
        _tts_cache.clear()
    _tts_cache[key] = audio
    return audio
