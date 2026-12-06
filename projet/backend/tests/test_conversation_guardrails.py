"""Non-regression tests for the conversation-experience fixes (audit v2)."""
import asyncio

import pytest

import app.agent as A
from app.agent import CallSession, numbers_grounded
from app.config import get_settings
from app.search import Index

CFG = dict(agent_name="Clara", company_display="Agence X", tone="accueil", greeting="", handoff_number="+229 01 23 45 67 89")
TEN = dict(open_hour=8, close_hour=18)


def run(coro):
    return asyncio.run(coro)


@pytest.fixture()
def offline(monkeypatch):
    for k in ("VOXCORE_MISTRAL_API_KEY", "VOXCORE_RODIUM_API_KEY", "VOXCORE_DEEPGRAM_API_KEY"):
        monkeypatch.setenv(k, "")
    monkeypatch.setenv("VOXCORE_PROVIDER", "none")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_contact_decline_breaks_the_loop(offline):
    s = CallSession(CFG, Index([]), TEN)
    first = run(s.turn("Vous faites du développement web ?"))
    assert first.action == "out_of_scope"
    for decline in ("non", "non merci", "pas maintenant", "je ne veux pas donner mes coordonnées"):
        t = run(s.turn(decline))
        assert "quel est votre nom" not in t.text.lower(), (decline, t.text)
        assert s.pending is None


def test_date_and_order_reference_are_not_phones(offline):
    for text in ("On est le 2026-12-05 pour une réunion", "c'est 05 12 2026", "commande 12345678"):
        s = CallSession(CFG, Index([]), TEN)
        run(s.turn(text))
        assert s.lead["phone"] == "", (text, s.lead)


def test_currency_and_spelled_out_numbers_are_grounded_strictly():
    ex = ["Campagne vidéo : 150 000 FCFA."]
    assert numbers_grounded("150 000 FCFA", ex)
    assert not numbers_grounded("150 000 euros", ex)
    assert not numbers_grounded("cent cinquante mille francs", ex)
    assert not numbers_grounded("quatre-vingt-dix-neuf mille francs", ex)
    assert not numbers_grounded("99 000 FCFA", ex)
    assert numbers_grounded("Bonjour.", [])


def test_refund_policy_is_not_a_complaint(offline):
    idx = Index([dict(id="c1", document_id="d1", filename="cgv.pdf", page=1, heading="Remboursement",
                      text="Politique de remboursement : remboursement sous 30 jours après l'achat.")])
    t = run(CallSession(CFG, idx, TEN).turn("Quelle est votre politique de remboursement ?"))
    assert t.action != "handoff", t.text


def test_responsable_is_not_a_handoff_without_an_explicit_request(offline):
    t = run(CallSession(CFG, Index([]), TEN).turn("lequel est le responsable ?"))
    assert t.action != "handoff", t.text


def test_handoff_does_not_promise_a_live_transfer(offline):
    t = run(CallSession(CFG, Index([]), TEN).turn("Je veux parler à quelqu'un"))
    assert t.action == "handoff"
    assert "numéro" in t.text.lower() and "mets tout de suite en relation" not in t.text


def test_stream_never_emits_a_hallucinated_number(monkeypatch):
    class FakeLLM:
        enabled = True

        async def chat_json(self, model, system, user, max_tokens=700):
            if "classifieur" in system or "analyste interne" in system:
                return {}
            return {"answer": "", "used": [], "out_of_scope": True}

        async def chat_stream(self, model, system, user, max_tokens=700):
            yield "Une campagne vidéo coûte "
            yield "99 000 FCFA."

    monkeypatch.setattr(A, "llm", FakeLLM())
    idx = Index([dict(id="c1", document_id="d1", filename="tarifs.pdf", page=1, heading="Tarifs",
                      text="Campagne vidéo : 150 000 FCFA.")])
    heard = []
    t = run(A.CallSession(CFG, idx, TEN).turn("Combien coûte une campagne vidéo ?", on_delta=heard.append))
    spoken = "".join(heard)
    assert "99" not in spoken, spoken
    assert t.action in ("out_of_scope", "answer")
