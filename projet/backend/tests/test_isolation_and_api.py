import io
import zipfile

from conftest import signup, talk, upload_samples


def test_tenants_cannot_see_each_other(client):
    ha, ta, _ = signup(client, "Agence A")
    hb, tb, _ = signup(client, "Agence B")
    upload_samples(client, ha)
    msgs, call_a = talk(client, ta, ["Quel est le tarif d'une campagne vidéo ?"])
    assert "150 000" in msgs[0]["text"]
    # B has no documents at all: same question must be refused, not answered with A's prices
    msgs_b, call_b = talk(client, tb, ["Quel est le tarif d'une campagne vidéo ?"])
    assert msgs_b[0]["action"] == "out_of_scope" and "150" not in msgs_b[0]["text"]
    ha_docs = [d["id"] for d in client.get("/api/documents", headers=ha).json()["documents"]]
    # B cannot read A's data through the API
    assert client.get("/api/documents", headers=hb).json()["documents"] == []
    assert client.get(f"/api/documents/{ha_docs[0]}", headers=hb).status_code == 404
    assert client.post(f"/api/documents/{ha_docs[0]}/reindex", headers=hb).status_code == 404
    assert client.get(f"/api/calls/{call_a['id']}", headers=hb).status_code == 404
    assert client.patch(f"/api/calls/{call_a['id']}", headers=hb, json={"callback_done": True}).status_code == 404
    assert client.delete(f"/api/calls/{call_a['id']}", headers=hb).status_code == 404
    doc_a = client.get("/api/documents", headers=ha).json()["documents"][0]["id"]
    assert client.get(f"/api/documents/{doc_a}/chunks", headers=hb).status_code == 404
    assert client.delete(f"/api/documents/{doc_a}", headers=hb).status_code == 404
    assert client.get("/api/memory/search?q=tarif campagne", headers=hb).json()["hits"] == []
    assert client.get("/api/calls", headers=hb).json()["total"] == 1  # only B's own call


def test_auth_required_and_login(client):
    assert client.get("/api/me").status_code == 401
    assert client.get("/api/calls", headers={"Authorization": "Bearer nope"}).status_code == 401
    _, _, d = signup(client, "Xx", "login@test.bj")
    assert client.post("/api/auth/login", json={"email": "login@test.bj", "password": "bad-password"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": "login@test.bj", "password": "motdepasse123"}).status_code == 200
    assert client.post("/api/auth/signup", json={"company": "Xx", "email": "login@test.bj", "password": "motdepasse123"}).status_code == 409
    assert client.post("/api/auth/signup", json={"company": "Xx", "email": "short@test.bj", "password": "123"}).status_code == 422


def test_ws_rejects_bad_token(client):
    import pytest
    from starlette.websockets import WebSocketDisconnect

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/call?token=bad") as ws:
            ws.receive_json()


def test_ingestion_validation(client, tenant):
    h, _, _ = tenant
    r = client.post("/api/documents", headers=h, files={"files": ("virus.exe", b"MZ\x00\x00....")})
    d = r.json()["documents"][0]
    assert d["status"] == "failed" and "Format" in d["error"]
    r = client.post("/api/documents", headers=h, files={"files": ("vide.pdf", b"not a pdf")})
    assert r.json()["documents"][0]["status"] == "failed"
    assert client.post("/api/documents", headers=h, files={"files": ("e.txt", b"")}).status_code == 422
    r = client.post("/api/documents/text", headers=h, json={"title": "Zone", "text": "Livraison\nNous livrons à Cotonou et Porto-Novo uniquement."})
    assert r.json()["status"] == "indexed"
    d = client.get("/api/memory/search?q=livrez-vous à Porto-Novo", headers=h).json()
    assert d["answerable"] and "Porto-Novo" in d["hits"][0]["excerpt"]
    t = client.get("/api/documents", headers=h).json()["totals"]
    assert t["documents"] == 1  # failed docs are listed but not counted as knowledge


def test_agent_config_validation(client, tenant):
    h, _, _ = tenant
    ok = {"agent_name": "Kossi", "company_display": "Test", "tone": "sav", "rate": "rapide"}
    assert client.put("/api/agent", headers=h, json=ok).json()["agent_name"] == "Kossi"
    assert client.put("/api/agent", headers=h, json={**ok, "tone": "agressif"}).status_code == 422
    assert client.put("/api/agent", headers=h, json={**ok, "handoff_number": "<script>"}).status_code == 422
    assert client.put("/api/settings", headers=h, json={"open_hour": 18, "close_hour": 8, "retention_days": 30}).status_code == 422


def test_upload_size_limit(client, tenant):
    h, _, _ = tenant
    big = b"a" * (20 * 1024 * 1024 + 10)
    assert client.post("/api/documents", headers=h, files={"files": ("big.txt", big)}).status_code == 413


def test_dropped_connection_still_saves_call(client, tenant):
    h, tok, _ = tenant
    upload_samples(client, h)
    with client.websocket_connect(f"/ws/call?token={tok}") as ws:
        ws.send_json({"type": "start"}); ws.receive_json()
        ws.send_json({"type": "user", "text": "Vous êtes ouverts le samedi ?"}); ws.receive_json()
    calls = client.get("/api/calls", headers=h).json()
    assert calls["total"] == 1 and calls["items"][0]["motive"] == "horaires"


def test_retention_purge(client, tenant):
    from datetime import datetime, timedelta, timezone
    from app.db import Call, SessionLocal
    from app.services import purge_expired

    h, tok, d = tenant
    upload_samples(client, h)
    _, call = talk(client, tok, ["Vous êtes ouverts le samedi ?"])
    client.put("/api/settings", headers=h, json={"open_hour": 8, "close_hour": 18, "retention_days": 7})
    with SessionLocal() as db:
        c = db.get(Call, call["id"]); c.started_at = datetime.now(timezone.utc) - timedelta(days=30); db.commit()
        assert purge_expired(db) >= 1; db.commit()
    assert client.get("/api/calls", headers=h).json()["total"] == 0
