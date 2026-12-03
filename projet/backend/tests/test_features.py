"""New features: scheduled callbacks + RDV slots + content suggestions + outbound webhooks +
server voice (RodiumAi STT/TTS) + hybrid semantic reranking. All HTTP calls to RodiumAi go through
httpx MockTransport, exactly like test_engine.py does for the chat client."""
import json

import httpx
import pytest

from app import embeddings, voice
from app.config import Settings
from app.db import SessionLocal, WebhookEvent
from conftest import signup, talk, upload_samples


def _rodium_settings(monkeypatch, module):
    """Pretend a RodiumAi key is configured for `module` (voice/embeddings read get_settings there)."""
    s = Settings(rodium_api_key="test-key", deepgram_api_key="", database_url="sqlite:///:memory:")
    monkeypatch.setattr(module, "get_settings", lambda: s)
    return s


def _patch_async_client(monkeypatch, module, handler):
    real = httpx.AsyncClient
    monkeypatch.setattr(module.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))


def _patch_sync_client(monkeypatch, module, handler):
    real = httpx.Client
    monkeypatch.setattr(module.httpx, "Client", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))


# ---------------------------------------------------------------- post-call scheduling
def test_callback_scheduled_and_rdv_proposed(client, tenant):
    h, tok, _ = tenant
    upload_samples(client, h)
    msgs, call = talk(client, tok, ["Vous faites de la photo produit ?", "Je m'appelle Awa Dossou, mon numéro est 01 97 12 34 56"])
    assert call["outcome"] == "a_rappeler"
    assert call["summary"]["callback_at"], "rappel planifié à la prochaine ouverture"
    assert call["summary"]["questions_sans_reponse"], "la question hors périmètre est retenue pour les suggestions"
    assert any("photo produit" in q for q in call["summary"]["questions_sans_reponse"])
    msgs, call = talk(client, tok, ["Quel est le tarif d'une campagne vidéo ?", "Koffi Agbo, 01 97 65 43 21"])
    assert call["outcome"] == "lead_qualifie"
    assert call["summary"]["rdv"]["start"] and call["summary"]["rdv"]["end"]


def test_callback_can_be_rescheduled(client, tenant):
    h, tok, _ = tenant
    upload_samples(client, h)
    _, call = talk(client, tok, ["Vous faites de la photo produit ?", "Awa, 01 97 12 34 56"])
    r = client.patch(f"/api/calls/{call['id']}", headers=h, json={"callback_done": False, "callback_at": "2030-01-01T08:00:00+01:00"})
    assert r.status_code == 200 and r.json()["summary"]["callback_at"].startswith("2030-01-01")


# ---------------------------------------------------------------- content suggestions
def test_suggestions_and_draft(client, tenant):
    h, tok, _ = tenant
    upload_samples(client, h)
    talk(client, tok, ["Vous faites de la photo produit ?", "Awa, 01 97 12 34 56"])
    talk(client, tok, ["Vous faites de la photo produit aussi pour l'immobilier ?", "Koffi, 01 97 00 11 22"])
    r = client.get("/api/memory/suggestions", headers=h)
    assert r.status_code == 200
    s = r.json()["suggestions"]
    assert s and "photo produit" in s[0]["question"] and s[0]["count"] >= 1
    r = client.post("/api/memory/suggestions/draft", headers=h, json={"question": s[0]["question"]})
    assert r.status_code == 200, r.text
    doc = r.json()["document"]
    assert doc["status"] == "indexed" and "Brouillon" in doc["filename"]


# ---------------------------------------------------------------- webhooks
def test_webhooks_emitted_and_logged(client, tenant, monkeypatch):
    h, tok, _ = tenant
    upload_samples(client, h)
    sent = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content.decode()))
        return httpx.Response(200, json={"ok": True})

    _patch_async_client(monkeypatch, __import__("app.webhooks", fromlist=["x"]), handler)
    r = client.put("/api/settings", headers=h, json={"open_hour": 8, "close_hour": 18, "retention_days": 90, "webhook_url": "https://crm.example.com/hook"})
    assert r.status_code == 200, r.text
    sysinfo = client.get("/api/system", headers=h).json()
    assert sysinfo["webhook_url"] == "https://crm.example.com/hook"

    _, call = talk(client, tok, ["Quel est le tarif d'une campagne vidéo ?", "Koffi Agbo, 01 97 65 43 21"])
    with SessionLocal() as db:
        events = db.query(WebhookEvent).all()
    kinds = {e.event for e in events}
    assert "call.ended" in kinds and "lead.created" in kinds  # lead qualifié => les deux événements
    assert any(e.call_id == call["id"] for e in events)
    import time

    for _ in range(50):
        if sent:
            break
        time.sleep(0.1)
    assert any(e["event"] == "call.ended" and e["data"]["call_id"] == call["id"] for e in sent)


# ---------------------------------------------------------------- server voice (RodiumAi)
def test_voice_disabled_without_key(client, tenant):
    h, _, _ = tenant
    assert client.get("/api/health").json()["voice"]["stt"] is False
    r = client.post("/api/voice/tts", headers=h, json={"text": "Bonjour"})
    assert r.status_code == 503


def test_voice_stt_tts_against_rodiumai_contract(client, tenant, monkeypatch):
    h, _, _ = tenant
    _rodium_settings(monkeypatch, voice)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/audio/transcriptions"):
            return httpx.Response(200, json={"text": "Quel est le tarif d'une campagne vidéo ?"})
        if request.url.path.endswith("/audio/speech"):
            return httpx.Response(200, content=b"ID3-fake-mp3")
        return httpx.Response(404)

    _patch_async_client(monkeypatch, voice, handler)
    assert client.get("/api/health").json()["voice"]["stt"] is True
    r = client.post("/api/voice/stt", headers=h, files={"file": ("a.webm", b"RIFFfake", "audio/webm")})
    assert r.status_code == 200 and "campagne vidéo" in r.json()["text"]
    r = client.post("/api/voice/tts", headers=h, json={"text": "Elle démarre à 150 000 FCFA."})
    assert r.status_code == 200 and r.headers["content-type"].startswith("audio/mpeg") and r.content.startswith(b"ID3")


def test_voice_stt_tts_against_deepgram_contract(client, tenant, monkeypatch):
    """Deepgram is the preferred voice provider when VOXCORE_DEEPGRAM_API_KEY is set."""
    h, _, _ = tenant
    s = Settings(rodium_api_key="test-key", deepgram_api_key="dg-key", database_url="sqlite:///:memory:", _env_file=None)
    monkeypatch.setattr(voice, "get_settings", lambda: s)

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == "Token dg-key"
        if request.url.path.endswith("/v1/listen"):
            assert "model=nova-3" in str(request.url)
            return httpx.Response(200, json={"results": {"channels": [{"alternatives": [{"transcript": "Bonjour, quels sont vos tarifs ?", "confidence": 1.0}]}]}})
        if request.url.path.endswith("/v1/speak"):
            assert "model=aura-2-agathe-fr" in str(request.url)
            return httpx.Response(200, content=b"ID3-fake-mp3")
        return httpx.Response(404)

    _patch_async_client(monkeypatch, voice, handler)
    caps = client.get("/api/health").json()["voice"]
    assert caps["provider"] == "deepgram" and caps["stt"] and caps["tts"]
    r = client.post("/api/voice/stt", headers=h, files={"file": ("a.webm", b"RIFFfake", "audio/webm")})
    assert r.status_code == 200 and "tarifs" in r.json()["text"]
    r = client.post("/api/voice/tts", headers=h, json={"text": "Flyers A5 : 45 000 FCFA les 500."})
    assert r.status_code == 200 and r.content.startswith(b"ID3")


def test_public_voice_endpoints(client, tenant, monkeypatch):
    from test_links import mk

    h, _, _ = tenant
    link = mk(client, h)
    _rodium_settings(monkeypatch, voice)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/audio/speech"):
            return httpx.Response(200, content=b"ID3")
        return httpx.Response(200, json={"text": "bonjour"})

    _patch_async_client(monkeypatch, voice, handler)
    r = client.post(f"/api/public/voice/{link['slug']}/tts", json={"text": "Bonjour"})
    assert r.status_code == 200 and r.content == b"ID3"
    r = client.post(f"/api/public/voice/{link['slug']}/stt", files={"file": ("a.webm", b"RIFF", "audio/webm")})
    assert r.status_code == 200 and r.json()["text"] == "bonjour"
    # lien en pause => refus
    client.patch(f"/api/links/{link['id']}", headers=h, json={"active": False})
    assert client.post(f"/api/public/voice/{link['slug']}/tts", json={"text": "x"}).status_code == 403


# ---------------------------------------------------------------- hybrid semantic search
def test_embeddings_stored_and_rerank(client, tenant, monkeypatch):
    h, tok, _ = tenant
    _rodium_settings(monkeypatch, embeddings)

    def vec(text: str) -> list[float]:
        # deterministic pseudo-embedding: "photo" and "image" are close, "tarif" is far
        base = [0.0] * 8
        low = text.lower()
        if "photo" in low or "image" in low:
            base[0] = 1.0
        if "tarif" in low or "prix" in low or "fcfa" in low:
            base[1] = 1.0
        base[2] = 1.0
        return base

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode())
        return httpx.Response(200, json={"data": [{"index": i, "embedding": vec(t)} for i, t in enumerate(body["input"])]})

    _patch_sync_client(monkeypatch, embeddings, handler)
    _patch_async_client(monkeypatch, embeddings, handler)

    upload_samples(client, h, only={"faq_clients_agence.txt", "tarifs_campagnes_2026.pdf"})
    from app.db import ChunkEmbedding

    with SessionLocal() as db:
        n = db.query(ChunkEmbedding).count()
    assert n > 0, "les vecteurs sont stockés à l'ingestion quand la clé est présente"

    # a paraphrased query still retrieves: BM25 + re-rang sémantique ne cassent pas la recherche
    r = client.get("/api/memory/search", headers=h, params={"q": "combien coûte une vidéo ?"})
    assert r.status_code == 200 and r.json()["hits"], "la recherche hybride renvoie des extraits"
