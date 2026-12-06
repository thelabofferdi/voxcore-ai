from datetime import timedelta, timezone
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="VOXCORE_", extra="ignore")

    database_url: str = "sqlite:///./voxcore.db"
    secret_key: str = "dev-only-change-me"  # signs session tokens; set VOXCORE_SECRET_KEY in prod
    token_ttl_hours: int = 24 * 7
    max_upload_mb: int = 20
    static_dir: str = str(Path(__file__).resolve().parents[2] / "frontend" / "dist")
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    data_dir: str = str(Path(__file__).resolve().parents[1] / "data")  # original files (S3 in production)
    ingest_sync: bool = False  # tests run the pipeline inline; the server uses a worker pool
    ocr_enabled: bool = True
    public_max_concurrent_per_link: int = 8
    public_max_call_seconds: int = 900

    # --- LLM provider: Mistral (api.mistral.ai) or RodiumAi (OpenAI-compatible). "auto" picks
    # Mistral when VOXCORE_MISTRAL_API_KEY is set, else RodiumAi, else fully offline demo mode.
    provider: str = "auto"  # auto | mistral | rodiumai  (chat + embeddings)
    mistral_api_base: str = "https://api.mistral.ai/v1"
    mistral_api_key: str = ""
    rodium_api_base: str = "https://api.rodiumai.io/v1"
    rodium_api_key: str = ""
    # Host-side relay used for web-link imports when the server itself has no egress (dev machines):
    # the GET goes to {fetch_proxy}/fetch?url=... (see scripts/rodium-relay.py). Empty = direct fetch.
    fetch_proxy: str = ""
    model_rag: str = "anthropic/claude-haiku-5-5"       # used when provider=rodiumai
    model_rag_mistral: str = "ministral-8b-latest"       # used when provider=mistral (small-latest over-triggers HORS_PERIMETRE)
    model_voice: str = "anthropic/claude-haiku-5-5"  # chat model behind voice turns (informational; see voice.py for TTS/STT)
    model_summary: str = "anthropic/claude-haiku-5-5"  # deepseek/openai ids need RODI credits; anthropic works on the free tier
    model_escalation: str = ""  # stronger model replayed when retrieval/JSON/guardrail checks fail
    llm_timeout_s: float = 20.0
    llm_retries: int = 1                 # nb de tentatives supplémentaires sur erreur transitoire (429/5xx/timeout)
    llm_retry_backoff_s: float = 0.4     # backoff entre deux tentatives

    # --- Embeddings + audio (OpenAI-compatible REST on RodiumAi; Mistral uses its own ids).
    # Empty keys => browser Web Speech / BM25 only.
    model_embed: str = "google/gemini-embedding-001"
    model_embed_mistral: str = "mistral-embed"         # POST {mistral_base}/embeddings
    model_stt: str = "google/gemini-3.5-transcribe"   # POST {rodium_base}/audio/transcriptions
    model_tts: str = "google/gemini-2.5-flash-tts"    # POST {rodium_base}/audio/speech
    tts_voice: str = "Aoede"
    # Voice provider (STT/TTS): "auto" prefers Mistral Voxtral, then Deepgram, then RodiumAi audio.
    voice_provider: str = "auto"  # auto | mistral | deepgram | rodiumai
    deepgram_api_key: str = ""
    deepgram_api_base: str = "https://api.deepgram.com"
    model_stt_deepgram: str = "nova-3"                # POST {dg_base}/v1/listen
    model_tts_deepgram: str = "aura-2-agathe-fr"      # POST {dg_base}/v1/speak
    # Mistral Voxtral (audio): POST {mistral_base}/audio/transcriptions and /audio/speech
    model_stt_mistral: str = "voxtral-mini-transcribe-3"
    model_tts_mistral: str = "voxtral-mini-tts-latest"
    tts_voice_mistral: str = "fr_marie_neutral"
    voice_max_audio_mb: int = 10
    webhook_timeout_s: float = 5.0

    # Retrieval confidence below which the agent refuses to answer (out of scope). Confidence is the
    # concept coverage of the best hits combined; 0.45 lets multi-topic questions answer while
    # genuinely unknown topics (no concept matched anywhere) still score ~0 and are refused.
    min_coverage: float = 0.45


@lru_cache
def get_settings() -> Settings:
    return Settings()


def llm_backend(s: "Settings | None" = None) -> tuple[str, str, str]:
    """Resolved LLM/embeddings backend: (name, api_base, api_key). "none" when no key at all."""
    s = s or get_settings()
    want = s.provider.lower()
    candidates = [want] if want in ("mistral", "rodiumai") else ["mistral", "rodiumai"]
    for name in candidates:
        if name == "mistral" and s.mistral_api_key:
            return "mistral", s.mistral_api_base.rstrip("/"), s.mistral_api_key
        if name == "rodiumai" and s.rodium_api_key:
            return "rodiumai", s.rodium_api_base.rstrip("/"), s.rodium_api_key
    return "none", "", ""


def voice_backend(s: "Settings | None" = None) -> tuple[str, str, str]:
    """Resolved STT/TTS backend: (name, api_base, api_key). Auto prefers Mistral Voxtral,
    then Deepgram, then RodiumAi audio endpoints."""
    s = s or get_settings()
    want = s.voice_provider.lower()
    candidates = [want] if want in ("mistral", "deepgram", "rodiumai") else ["mistral", "deepgram", "rodiumai"]
    for name in candidates:
        if name == "mistral" and s.mistral_api_key:
            return "mistral", s.mistral_api_base.rstrip("/"), s.mistral_api_key
        if name == "deepgram" and s.deepgram_api_key:
            return "deepgram", s.deepgram_api_base.rstrip("/"), s.deepgram_api_key
        if name == "rodiumai" and s.rodium_api_key:
            return "rodiumai", s.rodium_api_base.rstrip("/"), s.rodium_api_key
    return "none", "", ""


def embed_model(s: "Settings | None" = None) -> str:
    s = s or get_settings()
    name, _, _ = llm_backend(s)
    return s.model_embed_mistral if name == "mistral" else s.model_embed


# Benin / Togo are both UTC+0/+1; Cotonou is UTC+1 all year (no DST).
LOCAL_TZ = timezone(timedelta(hours=1))
