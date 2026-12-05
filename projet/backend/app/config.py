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

    # --- RodiumAi (OpenAI-compatible chat/completions). Empty key => "demo" mode, fully offline.
    rodium_api_base: str = "https://api.rodiumai.io/v1"
    rodium_api_key: str = ""
    # Host-side relay used for web-link imports when the server itself has no egress (dev machines):
    # the GET goes to {fetch_proxy}/fetch?url=... (see scripts/rodium-relay.py). Empty = direct fetch.
    fetch_proxy: str = ""
    model_rag: str = "anthropic/claude-haiku-5-5"
    model_voice: str = "anthropic/claude-haiku-5-5"  # chat model behind voice turns (informational; see voice.py for TTS/STT)
    model_summary: str = "anthropic/claude-haiku-5-5"  # deepseek/openai ids need RODI credits; anthropic works on the free tier
    model_escalation: str = ""  # stronger model replayed when retrieval/JSON/guardrail checks fail
    llm_timeout_s: float = 20.0

    # --- RodiumAi audio + embeddings (OpenAI-compatible REST). Empty key => browser Web Speech / BM25 only.
    # Model ids from the RodiumAi catalog (https://api.rodiumai.io/v1/models).
    model_embed: str = "google/gemini-embedding-001"
    model_stt: str = "google/gemini-3.5-transcribe"   # POST /v1/audio/transcriptions
    model_tts: str = "google/gemini-2.5-flash-tts"    # POST /v1/audio/speech
    tts_voice: str = "Aoede"
    # Optional dedicated voice provider (Deepgram) — used for STT/TTS when a key is set,
    # RodiumAi audio endpoints remain the fallback. LLM/chat always stays on RodiumAi.
    deepgram_api_key: str = ""
    deepgram_api_base: str = "https://api.deepgram.com"
    model_stt_deepgram: str = "nova-3"                # POST {base}/v1/listen
    model_tts_deepgram: str = "aura-2-agathe-fr"      # POST {base}/v1/speak
    voice_max_audio_mb: int = 10
    webhook_timeout_s: float = 5.0

    # Retrieval confidence below which the agent refuses to answer (out of scope). Confidence is the
    # concept coverage of the best hits combined; 0.45 lets multi-topic questions answer while
    # genuinely unknown topics (no concept matched anywhere) still score ~0 and are refused.
    min_coverage: float = 0.45


@lru_cache
def get_settings() -> Settings:
    return Settings()


# Benin / Togo are both UTC+0/+1; Cotonou is UTC+1 all year (no DST).
LOCAL_TZ = timezone(timedelta(hours=1))
