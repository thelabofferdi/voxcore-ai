import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ["VOXCORE_DATABASE_URL"] = os.environ.get("VOXCORE_TEST_DATABASE_URL") or f"sqlite:///{_tmp}/test.db"
os.environ["VOXCORE_RODIUM_API_KEY"] = ""
os.environ["VOXCORE_DEEPGRAM_API_KEY"] = ""
os.environ["VOXCORE_MISTRAL_API_KEY"] = ""  # tests drive providers via monkeypatch only
os.environ["VOXCORE_PROVIDER"] = ""
os.environ["VOXCORE_VOICE_PROVIDER"] = ""
os.environ["VOXCORE_INGEST_SYNC"] = "1"
os.environ["VOXCORE_DATA_DIR"] = tempfile.mkdtemp()
os.environ["VOXCORE_SECRET_KEY"] = "test-secret"

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c


def signup(client, company="Agence Test", email=None):
    import secrets

    email = email or f"{secrets.token_hex(4)}@test.bj"
    r = client.post("/api/auth/signup", json={"company": company, "email": email, "password": "motdepasse123"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"Authorization": f"Bearer {d['token']}"}, d["token"], d


@pytest.fixture()
def tenant(client):
    return signup(client)


SAMPLES = os.path.join(os.path.dirname(__file__), "..", "sample_docs")


def upload_samples(client, headers, only=None):
    for f in sorted(os.listdir(SAMPLES)):
        if only and f not in only:
            continue
        with open(os.path.join(SAMPLES, f), "rb") as fh:
            r = client.post("/api/documents", headers=headers, files={"files": (f, fh.read())})
            assert r.status_code == 200, r.text
            d = r.json()["documents"][0]
            assert d["status"] == "indexed", (f, d["error"])


def talk(client, token, lines, handoff=None):
    """Play a call over the real WebSocket; returns (agent_messages, summary_call)."""
    out = []
    with client.websocket_connect(f"/ws/call?token={token}") as ws:
        ws.send_json({"type": "start"})
        assert ws.receive_json()["type"] == "ready"
        for ln in lines:
            ws.send_json({"type": "user", "text": ln})
            m = ws.receive_json()
            out.append(m)
            if m.get("action") == "handoff" and m["end"]:
                out.append(ws.receive_json())  # handoff event
        ws.send_json({"type": "end"})
        while True:
            m = ws.receive_json()
            if m["type"] == "summary":
                return out, m["call"]
