"""Shareable call links (the web replacement for the SIP number)."""
from conftest import signup, upload_samples


def mk(client, h, **kw):
    r = client.post("/api/links", headers=h, json={"label": "Site web", **kw})
    assert r.status_code == 200, r.text
    return r.json()


def call_public(client, slug, lines, name=None):
    out = []
    with client.websocket_connect(f"/ws/public/{slug}") as ws:
        ws.send_json({"type": "start", **({"caller_name": name} if name else {})})
        ready = ws.receive_json()
        assert ready["type"] == "ready"
        for ln in lines:
            ws.send_json({"type": "user", "text": ln})
            out.append(ws.receive_json())
        ws.send_json({"type": "end"})
        while True:
            m = ws.receive_json()
            if m["type"] == "summary":
                return out, m, ready


def test_caller_needs_no_account_and_sees_nothing_internal(client, tenant):
    h, _, _ = tenant
    upload_samples(client, h, only={"tarifs_campagnes_2026.pdf"})
    link = mk(client, h)
    info = client.get(f"/api/public/call/{link['slug']}").json()
    assert info["available"] and info["agent_name"] == "Clara" and "token" not in str(info)
    msgs, summary, _ = call_public(client, link["slug"], ["Quel est le tarif d'une campagne vidéo ?"], name="koffi")
    assert "150 000" in msgs[0]["text"]
    assert set(msgs[0]) == {"type", "text", "action", "end"}  # no sources, no flags, no latency
    assert "excerpt" not in str(msgs) and "pdf" not in str(msgs)
    assert set(summary["result"]) <= {"outcome", "callback"}  # no transcript, no JSON summary
    calls = client.get("/api/calls", headers=h).json()["items"]
    assert len(calls) == 1 and calls[0]["source"] == "link" and calls[0]["link_label"] == "Site web" and calls[0]["caller_name"] == "Koffi"
    stats = client.get("/api/links", headers=h).json()[0]
    assert stats["calls"] == 1


def test_public_handoff_exposes_only_the_company_number(client, tenant):
    h, _, _ = tenant
    client.put("/api/agent", headers=h, json={"agent_name": "Clara", "company_display": "Test", "handoff_number": "+229 01 00 00 00 00"})
    link = mk(client, h)
    with client.websocket_connect(f"/ws/public/{link['slug']}") as ws:
        ws.send_json({"type": "start"}); ws.receive_json()
        ws.send_json({"type": "user", "text": "Je veux parler à quelqu'un"})
        a = ws.receive_json(); ho = ws.receive_json()
        assert a["end"] and ho == {"type": "handoff", "number": "+229 01 00 00 00 00"}


def test_paused_expired_and_exhausted_links_refuse_calls(client, tenant):
    import pytest
    from starlette.websockets import WebSocketDisconnect

    h, _, _ = tenant
    l = mk(client, h)
    client.patch(f"/api/links/{l['id']}", headers=h, json={"active": False})
    info = client.get(f"/api/public/call/{l['slug']}").json()
    assert not info["available"] and "désactivé" in info["reason"]
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/public/{l['slug']}") as ws:
            ws.receive_json()
    client.patch(f"/api/links/{l['id']}", headers=h, json={"active": True})
    one = mk(client, h, max_calls=1)
    call_public(client, one["slug"], ["Vous êtes ouverts le samedi ?"])
    assert client.get(f"/api/public/call/{one['slug']}").json()["available"] is False
    assert client.get("/api/public/call/inconnu").status_code == 404


def test_links_are_private_to_their_company(client):
    ha, _, _ = signup(client, "Agence A")
    hb, _, _ = signup(client, "Agence B")
    la = mk(client, ha)
    assert client.get("/api/links", headers=hb).json() == []
    assert client.patch(f"/api/links/{la['id']}", headers=hb, json={"active": False}).status_code == 404
    assert client.delete(f"/api/links/{la['id']}", headers=hb).status_code == 404
    assert client.get(f"/api/public/call/{la['slug']}").json()["available"]  # still alive
    # B's agent never answers with A's documents, even through A's link slug swap
    upload_samples(client, ha, only={"tarifs_campagnes_2026.pdf"})
    lb = mk(client, hb)
    msgs, _, _ = call_public(client, lb["slug"], ["Quel est le tarif d'une campagne vidéo ?"])
    assert "150" not in msgs[0]["text"]


def test_onboarding_and_public_demo(client, tenant):
    h, _, _ = tenant
    ob = client.get("/api/onboarding", headers=h).json()
    assert ob["done"] == 0 and [s["key"] for s in ob["steps"]] == ["agent", "memory", "link", "test"]
    upload_samples(client, h, only={"faq_clients_agence.txt"})
    link = mk(client, h)
    call_public(client, link["slug"], ["Vous êtes ouverts le samedi ?"])
    client.put("/api/agent", headers=h, json={"agent_name": "Clara", "company_display": "T", "greeting": "Bonjour !"})
    assert client.get("/api/onboarding", headers=h).json()["done"] == 4
    demo = client.get("/api/public/call/demo").json()
    assert demo["available"] and demo["company"] == "Agence Étoile"
