import asyncio

import httpx
import pytest

from app import llm as llm_mod
from app.agent import CallSession, numbers_grounded
from app.config import get_settings
from functools import lru_cache

from app.ingest.extractors import Ctx, extract
from app.ingest.pipeline import build_chunks, clean_segs
from app.search import Index
from pathlib import Path

SAMPLES = Path(__file__).resolve().parents[1] / "sample_docs"


@lru_cache(maxsize=1)
def _rows():
    rows = []
    for f in sorted(SAMPLES.iterdir()):
        ex = extract(f.name, f.read_bytes(), Ctx())
        clean_segs(ex)
        for i, c in enumerate(build_chunks(ex.segs)):
            rows.append(dict(id=f"{f.stem}-{i}", document_id=f.stem, filename=f.name, page=c["page"], heading=c["heading"], text=c["text"]))
    return rows


def build_index():
    return Index(_rows())


CFG = dict(agent_name="Clara", company_display="Agence Étoile", tone="accueil", greeting="", handoff_number="")
TEN = dict(open_hour=8, close_hour=18)


def run(coro):
    return asyncio.run(coro)


def test_numbers_grounded():
    assert numbers_grounded("Ça coûte 150 000 FCFA.", ["Essentiel : 150\u00a0000 FCFA"])
    assert not numbers_grounded("Ça coûte 120 000 FCFA.", ["Essentiel : 150 000 FCFA"])
    assert numbers_grounded("Bonjour.", [])


@pytest.mark.parametrize("q", ["Vous faites de la photo produit ?", "Avez-vous une application mobile ?", "Quel est le cours du dollar ?", "Faites-vous du développement web ?"])
def test_unknown_topics_are_refused(q):
    s = CallSession(CFG, build_index(), TEN)
    t = run(s.turn(q))
    assert t.action == "out_of_scope", (q, t.text)


@pytest.mark.parametrize("q,expect", [
    ("Combien coûte la gestion des réseaux sociaux ?", "120 000"),
    ("Quels sont vos horaires ?", "8 h à 18 h"),
    ("C'est quoi le prix pour un logo", "200 000"),
    ("Comment puis-je payer ?", "acompte"),
    ("Vous travaillez à Lomé ?", "Lomé"),
])
def test_answerable_questions(q, expect):
    t = run(CallSession(CFG, build_index(), TEN).turn(q))
    assert t.action == "answer" and expect in t.text, t.text


def test_llm_hallucinated_number_is_blocked(monkeypatch):
    monkeypatch.setenv("VOXCORE_RODIUM_API_KEY", "k")
    get_settings.cache_clear()
    idx = build_index()
    calls = []

    async def fake(self, model, system, user, max_tokens=500):
        calls.append(model)
        return {"answer": "Une campagne vidéo coûte 99 000 FCFA.", "used": [], "out_of_scope": False}

    monkeypatch.setattr(llm_mod.LLM, "chat_json", fake)
    t = run(CallSession(CFG, idx, TEN).turn("Quel est le tarif d'une campagne vidéo ?"))
    assert "99" not in t.text and "150 000" in t.text and t.flag == "repli_extractif"
    get_settings.cache_clear()


def test_llm_escalation_then_ok(monkeypatch):
    monkeypatch.setenv("VOXCORE_RODIUM_API_KEY", "k")
    monkeypatch.setenv("VOXCORE_MODEL_ESCALATION", "big/model")
    get_settings.cache_clear()
    idx = build_index()
    seen = []

    async def fake(self, model, system, user, max_tokens=500):
        seen.append(model)
        if "classifieur" in system:
            return {"intent": "question"}  # intent classifier call
        if model != "big/model":
            return {"nope": 1}  # bad JSON contract -> replay on the stronger model
        ids = [l[1:l.index("]")] for l in user.splitlines() if l.startswith("[")]
        return {"answer": "La formule Essentiel est à 150 000 FCFA.", "used": ids[:1], "out_of_scope": False}

    monkeypatch.setattr(llm_mod.LLM, "chat_json", fake)
    t = run(CallSession(CFG, idx, TEN).turn("Quel est le tarif d'une campagne vidéo ?"))
    # regex-first routing: a plain question skips the LLM classifier entirely (no latency on the hot path)
    assert seen == [get_settings().model_rag, "big/model"] and t.mode == "llm_escalated" and "150 000" in t.text
    get_settings.cache_clear()


def test_llm_http_contract(monkeypatch):
    """The client speaks OpenAI-compatible chat/completions with JSON mode and a Bearer key."""
    monkeypatch.setenv("VOXCORE_RODIUM_API_KEY", "secret-k")
    monkeypatch.setenv("VOXCORE_PROVIDER", "rodiumai")
    get_settings.cache_clear()
    captured = {}

    def handler(request: httpx.Request):
        captured["url"], captured["auth"], captured["body"] = str(request.url), request.headers["authorization"], request.read()
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"ok": true}'}}]})

    real = httpx.AsyncClient
    monkeypatch.setattr(llm_mod.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    out = run(llm_mod.llm.chat_json("m/x", "sys", "usr"))
    assert out == {"ok": True} and captured["url"].endswith("/chat/completions") and captured["auth"] == "Bearer secret-k"
    assert b'"json_object"' in captured["body"]
    monkeypatch.delenv("VOXCORE_PROVIDER")
    get_settings.cache_clear()


def test_llm_outage_falls_back_offline(monkeypatch):
    monkeypatch.setenv("VOXCORE_RODIUM_API_KEY", "k")
    get_settings.cache_clear()

    async def boom(self, *a, **k):
        raise llm_mod.LLMError("timeout")

    monkeypatch.setattr(llm_mod.LLM, "chat_json", boom)
    t = run(CallSession(CFG, build_index(), TEN).turn("Quel est le tarif d'une campagne vidéo ?"))
    assert "150 000" in t.text and t.mode == "extractive_fallback"
    get_settings.cache_clear()


def test_lead_capture_variants():
    s = CallSession(CFG, build_index(), TEN)
    run(s.turn("Bonjour je m'appelle Koffi Agbo et mon email est koffi@agence.bj, appelez-moi au +229 97 12 34 56. Mon budget est de 300 000 FCFA, c'est urgent"))
    assert s.lead == {"name": "Koffi Agbo", "phone": "+22997123456", "email": "koffi@agence.bj", "budget": 300000}
    assert s.urgent


def test_thread_state_is_maintained_across_turns():
    s = CallSession(CFG, build_index(), TEN)
    run(s.turn("Quels sont vos horaires ?"))
    assert s.thread["sujet"] == "horaires d'ouverture"
    assert "horaires d'ouverture" in s.thread["abordes"]
    run(s.turn("Et quels sont vos délais de livraison ?"))
    assert s.thread["sujet"] == "délais"
    assert "délais" in s.thread["abordes"] and "horaires d'ouverture" in s.thread["abordes"]


def test_thread_records_out_of_scope_as_open_item():
    s = CallSession(CFG, build_index(), TEN)
    t = run(s.turn("Quel est le cours du dollar ?"))
    assert t.action == "out_of_scope"
    assert any("cours du dollar" in o for o in s.thread["ouvert"])


def test_cot_clarify_resolves_coreference_and_logs_reasoning(monkeypatch):
    monkeypatch.setenv("VOXCORE_RODIUM_API_KEY", "k")
    get_settings.cache_clear()
    seen = []

    async def fake_json(self, model, system, user, max_tokens=500):
        if "question_explicite" in system:
            seen.append("cot")
            return {"question_explicite": "Combien coûte la création d'un logo ?", "sujet": "tarif logo"}
        seen.append("answer")
        return {
            "answer": "La création d'un logo est à 200 000 FCFA.",
            "used": [],
            "out_of_scope": False,
            "raisonnement": "Le client demande le tarif du logo, sujet déjà amorcé.",
            "fil": {"sujet": "tarif logo", "abordes": ["tarif logo"], "ouvert": []},
        }

    monkeypatch.setattr(llm_mod.LLM, "chat_json", fake_json)
    s = CallSession(CFG, build_index(), TEN)
    run(s.turn("Parlez-moi de vos services de design"))
    t = run(s.turn("Et ça ?"))  # ambigu : le COT doit le réécrire en question explicite
    assert seen == ["answer", "cot", "answer"]  # 1er tour : réponse ; 2e tour : COT puis réponse
    assert "200 000" in t.text, t.text
    assert s.thread["sujet"] == "tarif logo"
    assert any(e.get("reasoning") == "Le client demande le tarif du logo, sujet déjà amorcé." for e in s.transcript)
    get_settings.cache_clear()


def test_cot_falls_back_silently_when_llm_down(monkeypatch):
    monkeypatch.setenv("VOXCORE_RODIUM_API_KEY", "k")
    get_settings.cache_clear()

    async def boom(self, *a, **k):
        raise llm_mod.LLMError("down")

    monkeypatch.setattr(llm_mod.LLM, "chat_json", boom)
    s = CallSession(CFG, build_index(), TEN)
    run(s.turn("Quels sont vos horaires ?"))
    t = run(s.turn("Et les délais ?"))  # le COT plante -> repli extractif normal, pas de crash
    assert t.action in ("answer", "out_of_scope")
    get_settings.cache_clear()


def test_wrong_person_regex():
    from app.agent import WRONG_PERSON_RE
    assert WRONG_PERSON_RE.search("Vous proposez trois grands domaines.")
    assert WRONG_PERSON_RE.search("Vos services sont nombreux.")
    assert WRONG_PERSON_RE.search("Vous faites de la vidéo ? Non, nous non plus.")  # "vous faites" -> rejeté
    assert not WRONG_PERSON_RE.search("Nous proposons trois domaines. Vos coordonnées ?")


def test_llm_wrong_person_answer_is_rejected(monkeypatch):
    monkeypatch.setenv("VOXCORE_RODIUM_API_KEY", "k")
    get_settings.cache_clear()

    async def fake(self, model, system, user, max_tokens=500):
        assert "nous proposons" in system  # le prompt impose la 1re personne du pluriel
        return {"answer": "Vous proposez trois grands domaines : identité visuelle, web.", "used": [], "out_of_scope": False}

    monkeypatch.setattr(llm_mod.LLM, "chat_json", fake)
    t = run(CallSession(CFG, build_index(), TEN).turn("Quels sont vos services ?"))
    assert "Vous proposez" not in t.text and "vous proposez" not in t.text, t.text
    get_settings.cache_clear()
