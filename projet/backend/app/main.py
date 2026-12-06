import asyncio
import json
import logging
import re
import time
from collections import Counter, defaultdict
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .agent import CallSession, default_greeting
from .config import llm_backend
from .config import LOCAL_TZ, get_settings
from .db import AgentConfig, Call, CallLink, Chunk, Document, SessionLocal, Tenant, User, WebhookEvent, init_db
from .deps import Auth, auth_dep, db_dep
from .demo import seed_demo
from .llm import llm
from .postcall import MOTIVES
from .security import make_token, read_token, verify_password
from .services import agent_cfg, call_dict, create_tenant, finalize_call, load_index, purge_expired, tenant_dict

settings = get_settings()
logger = logging.getLogger("voxcore")

# Per-process abuse limits for the unauthenticated auth/demo endpoints (move to Redis if scaled).
_auth_hits: dict[str, list[float]] = defaultdict(list)


def _rate(key: str, request: Request, limit: int, window: int) -> None:
    if settings.ingest_sync:  # test suite: many signups in one process
        return
    ip = (request.headers.get("x-forwarded-for") or (request.client.host if request.client else "?")).split(",")[0].strip()
    now, k = time.time(), f"{key}:{ip}"
    hits = [x for x in _auth_hits[k] if now - x < window]
    if len(hits) >= limit:
        raise HTTPException(429, "Trop de tentatives. Réessayez dans quelques minutes.")
    hits.append(now)
    _auth_hits[k] = hits


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    if settings.secret_key in ("", "dev-only-change-me") or len(settings.secret_key.encode()) < 32:
        logger.warning("VOXCORE_SECRET_KEY faible ou par défaut : les sessions sont forgeables. Définissez une clé >= 32 octets.")
    with SessionLocal() as db:
        cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
        db.execute(delete(Tenant).where(Tenant.is_demo.is_(True), Tenant.keep.is_(False), Tenant.created_at < cutoff))  # demo workspaces live 24 h
        purge_expired(db)
        db.commit()
    from . import jobs

    jobs.resume_unfinished()
    webhooks.start_watcher()  # emits callback.due for overdue scheduled callbacks
    from .demo import ensure_public_demo

    with SessionLocal() as db:
        await ensure_public_demo(db)
    yield


app = FastAPI(title="VoxCore AI", version="0.2.0", lifespan=lifespan)
from . import routes_library, routes_links, voice, webhooks  # noqa: E402

app.include_router(routes_library.router)
app.include_router(routes_links.router)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins.split(","), allow_methods=["*"], allow_headers=["*"])


# ------------------------------------------------------------------ auth
class SignupIn(BaseModel):
    company: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=200)
    city: str = "Cotonou"


class LoginIn(BaseModel):
    email: EmailStr
    password: str


def session_payload(db: Session, user: User) -> dict:
    t = db.get(Tenant, user.tenant_id)
    return {"token": make_token(user.id, t.id), "tenant": _tenant_out(t), "email": user.email}


def _tenant_out(t: Tenant) -> dict:
    return {"id": t.id, "name": t.name, "city": t.city, "plan": t.plan, "is_demo": t.is_demo, "open_hour": t.open_hour, "close_hour": t.close_hour, "retention_days": t.retention_days}


@app.post("/api/auth/signup")
def signup(body: SignupIn, request: Request, db: Session = Depends(db_dep)):
    _rate("signup", request, 10, 300)
    if db.scalar(select(User).where(User.email == body.email.lower())):
        raise HTTPException(409, "Un compte existe déjà avec cet e-mail")
    t, u = create_tenant(db, body.company, body.email, body.password, body.city)
    db.commit()
    return session_payload(db, u)


@app.post("/api/auth/login")
def login(body: LoginIn, request: Request, db: Session = Depends(db_dep)):
    _rate("login", request, 20, 60)
    u = db.scalar(select(User).where(User.email == body.email.lower()))
    if not u or not verify_password(body.password, u.password_hash):
        raise HTTPException(401, "E-mail ou mot de passe incorrect")
    return session_payload(db, u)


@app.post("/api/demo/start")
async def demo_start(request: Request, db: Session = Depends(db_dep)):
    _rate("demo", request, 5, 600)
    email, _pw, _tid = await seed_demo(db)
    u = db.scalar(select(User).where(User.email == email))
    return session_payload(db, u)


@app.get("/api/me")
def me(a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    u = db.get(User, a.user_id)
    return {"email": u.email, "tenant": _tenant_out(db.get(Tenant, a.tenant_id))}


@app.get("/api/onboarding")
def onboarding(a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    cfg = db.get(AgentConfig, a.tenant_id)
    steps = [
        {"key": "agent", "done": bool(cfg.greeting or cfg.handoff_number)},
        {"key": "memory", "done": (db.scalar(select(func.count(Document.id)).where(Document.tenant_id == a.tenant_id, Document.status == "indexed")) or 0) > 0},
        {"key": "link", "done": (db.scalar(select(func.count(CallLink.id)).where(CallLink.tenant_id == a.tenant_id)) or 0) > 0},
        {"key": "test", "done": (db.scalar(select(func.count(Call.id)).where(Call.tenant_id == a.tenant_id)) or 0) > 0},
    ]
    return {"steps": steps, "done": sum(s["done"] for s in steps), "total": len(steps)}


@app.get("/api/health")
def health():
    return {"ok": True, "ai_mode": (llm_backend()[0] if llm.enabled else "demo"), "voice": voice.available()}


@app.get("/api/system")
def system(a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    s = settings
    from .ingest import FORMAT_LABELS
    from .ingest import ocr as _ocr

    return {
        "ocr": {"available": _ocr.available() and s.ocr_enabled, "engine": _ocr.version() if _ocr.available() else None, "languages": ["fra", "eng"]},
        "formats": sorted(FORMAT_LABELS.values()),
        "max_upload_mb": s.max_upload_mb,
        "ai_mode": (llm_backend()[0] if llm.enabled else "demo"),
        "voice": voice.available(),
        "webhook_url": webhooks.get_url(db, a.tenant_id),
        "models": {"rag": s.model_rag, "voice": s.model_voice, "summary": s.model_summary, **voice.available()["models"], "embed": s.model_embed},
        "min_coverage": s.min_coverage,
    }


# ------------------------------------------------------------------ agent config
class AgentIn(BaseModel):
    agent_name: str = Field(min_length=1, max_length=60)
    company_display: str = Field(min_length=1, max_length=120)
    voice: str = Field(default="chaleureuse", max_length=60)
    rate: str = Field(default="naturel", pattern="^(lent|naturel|rapide)$")
    tone: str = Field(default="accueil", pattern="^(accueil|prospection|sav)$")
    greeting: str = Field(default="", max_length=600)
    handoff_number: str = Field(default="", max_length=40, pattern=r"^[+\d\s().-]*$")


class SettingsIn(BaseModel):
    open_hour: int = Field(ge=0, le=23)
    close_hour: int = Field(ge=1, le=24)
    retention_days: int = Field(ge=1, le=730)
    webhook_url: str = Field(default="", max_length=500)


@app.get("/api/agent")
def get_agent(a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    cfg = agent_cfg(db, a.tenant_id)
    cfg["default_greeting"] = default_greeting(cfg["agent_name"], cfg["company_display"])
    return cfg


@app.put("/api/agent")
def put_agent(body: AgentIn, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    cfg = db.get(AgentConfig, a.tenant_id)
    for k, v in body.model_dump().items():
        setattr(cfg, k, v.strip() if isinstance(v, str) else v)
    db.commit()
    return get_agent(a, db)


@app.put("/api/settings")
def put_settings(body: SettingsIn, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    if body.close_hour <= body.open_hour:
        raise HTTPException(422, "L'heure de fermeture doit suivre l'ouverture")
    try:
        webhooks.set_url(db, a.tenant_id, body.webhook_url)
    except ValueError as e:
        raise HTTPException(422, str(e))
    t = db.get(Tenant, a.tenant_id)
    t.open_hour, t.close_hour, t.retention_days = body.open_hour, body.close_hour, body.retention_days
    db.commit()
    return _tenant_out(t)


# ------------------------------------------------------------------ calls
@app.get("/api/calls")
def list_calls(
    outcome: str | None = None,
    link: str | None = None,
    q: str | None = Query(None, max_length=100),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    a: Auth = Depends(auth_dep),
    db: Session = Depends(db_dep),
):
    stmt = select(Call).where(Call.tenant_id == a.tenant_id)
    if outcome:
        stmt = stmt.where(Call.outcome == outcome)
    if link:
        stmt = stmt.where(Call.link_id == link)
    if q:
        like = f"%{q}%"
        stmt = stmt.where((Call.caller_name.ilike(like)) | (Call.caller_phone.like(like)) | (Call.motive.ilike(like)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = db.scalars(stmt.order_by(Call.started_at.desc()).limit(limit).offset(offset)).all()
    labels = _link_labels(db, a.tenant_id)
    return {"total": total, "items": [call_dict(c, link_label=labels.get(c.link_id)) for c in rows]}


def _link_labels(db: Session, tenant_id: str) -> dict[str, str]:
    return {i: l for i, l in db.execute(select(CallLink.id, CallLink.label).where(CallLink.tenant_id == tenant_id)).all()}


def _get_call(db: Session, a: Auth, call_id: str) -> Call:
    c = db.scalar(select(Call).where(Call.id == call_id, Call.tenant_id == a.tenant_id))
    if not c:
        raise HTTPException(404, "Appel introuvable")
    return c


@app.get("/api/calls/{call_id}")
def get_call(call_id: str, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    c = _get_call(db, a, call_id)
    return call_dict(c, full=True, link_label=_link_labels(db, a.tenant_id).get(c.link_id))


class CallPatch(BaseModel):
    callback_done: bool
    callback_at: str | None = Field(default=None, max_length=40)  # reschedule the callback (ISO datetime)


@app.patch("/api/calls/{call_id}")
def patch_call(call_id: str, body: CallPatch, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    c = _get_call(db, a, call_id)
    c.callback_done = body.callback_done
    if body.callback_at is not None:
        c.summary = {**(c.summary or {}), "callback_at": body.callback_at or None}
    db.commit()
    return call_dict(c)


# ------------------------------------------------------------------ server voice (RodiumAi)
@app.post("/api/voice/stt")
async def voice_stt(a: Auth = Depends(auth_dep), file: UploadFile = File(...)):
    data = await file.read()
    if len(data) > settings.voice_max_audio_mb * 1024 * 1024:
        raise HTTPException(413, f"Audio trop volumineux (max {settings.voice_max_audio_mb} Mo).")
    try:
        res = await voice.stt_full(data, file.filename or "audio.webm", file.content_type or "application/octet-stream")
    except voice.VoiceError as e:
        raise HTTPException(503, str(e))
    except Exception as e:
        raise HTTPException(502, f"STT RodiumAi indisponible : {type(e).__name__}")
    return res


class TtsIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    voice: str = Field(default="", max_length=60)  # timbre choisi sur la page Agent


@app.post("/api/voice/tts")
async def voice_tts(body: TtsIn, a: Auth = Depends(auth_dep)):
    try:
        audio = await voice.tts(body.text, body.voice)
    except voice.VoiceError as e:
        raise HTTPException(503, str(e))
    except Exception as e:
        raise HTTPException(502, f"TTS indisponible : {type(e).__name__}")
    return Response(content=audio, media_type="audio/mpeg")


@app.get("/api/webhooks")
def list_webhooks(limit: int = Query(50, ge=1, le=200), a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    rows = db.scalars(
        select(WebhookEvent).where(WebhookEvent.tenant_id == a.tenant_id).order_by(WebhookEvent.created_at.desc()).limit(limit)
    ).all()
    return {"items": [{"id": e.id, "event": e.event, "call_id": e.call_id, "status": e.status, "attempts": e.attempts, "error": e.error, "created_at": e.created_at.isoformat()} for e in rows]}


@app.delete("/api/calls/{call_id}")
def delete_call(call_id: str, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    c = _get_call(db, a, call_id)
    db.delete(c)
    db.commit()
    return {"ok": True}


@app.get("/api/stats")
def stats(days: int = Query(30, ge=1, le=365), a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    now = datetime.now(timezone.utc)
    since, prev_since = now - timedelta(days=days), now - timedelta(days=2 * days)
    allc = db.scalars(select(Call).where(Call.tenant_id == a.tenant_id, Call.started_at >= prev_since)).all()

    def aware(c: Call) -> datetime:
        return c.started_at if c.started_at.tzinfo else c.started_at.replace(tzinfo=timezone.utc)

    cur = [c for c in allc if aware(c) >= since]
    prev = [c for c in allc if aware(c) < since]
    n = len(cur)
    by_hour = [0] * 24
    by_day: Counter = Counter()
    for c in cur:
        by_hour[aware(c).astimezone(LOCAL_TZ).hour] += 1
        by_day[aware(c).astimezone(LOCAL_TZ).date().isoformat()] += 1
    series = []
    for i in range(days - 1, -1, -1):
        d = (now.astimezone(LOCAL_TZ) - timedelta(days=i)).date().isoformat()
        series.append({"date": d, "calls": by_day.get(d, 0)})
    motives = Counter(c.motive for c in cur if c.motive)
    open_callbacks = [c for c in cur if c.outcome in ("a_rappeler", "lead_qualifie") and not c.callback_done]
    all_open = db.scalar(select(func.count()).select_from(Call).where(Call.tenant_id == a.tenant_id, Call.outcome.in_(("a_rappeler", "lead_qualifie")), Call.callback_done.is_(False)))
    lost = sum(1 for c in cur if c.outcome == "a_rappeler" and not c.caller_phone and not c.summary.get("email"))
    off = sum(1 for c in cur if c.off_hours)

    def trend(a_: int, b_: int):
        return None if b_ == 0 else round((a_ - b_) / b_ * 100)

    return {
        "days": days,
        "calls": n,
        "calls_trend_pct": trend(n, len(prev)),
        "avg_duration_s": round(sum(c.duration_s for c in cur) / n) if n else 0,
        "total_minutes": round(sum(c.duration_s for c in cur) / 60),
        "resolved_without_callback_pct": round(100 * sum(1 for c in cur if c.outcome in ("resolu", "lead_qualifie")) / n, 1) if n else 0,
        "leads": sum(1 for c in cur if c.outcome == "lead_qualifie"),
        "leads_off_hours": sum(1 for c in cur if c.outcome == "lead_qualifie" and c.off_hours),
        "off_hours_pct": round(100 * off / n) if n else 0,
        "to_callback": all_open,
        "handoffs": sum(1 for c in cur if c.outcome == "transfere"),
        "unreachable": lost,
        "top_motive": MOTIVES.get(motives.most_common(1)[0][0]) if motives else None,
        "motives": [{"key": k, "label": MOTIVES.get(k, k), "count": v} for k, v in motives.most_common()],
        "by_hour": by_hour,
        "series": series,
        "open_callbacks": [call_dict(c) for c in sorted(open_callbacks, key=lambda c: c.started_at, reverse=True)[:5]],
    }


# ------------------------------------------------------------------ live call (browser simulator, later SIP)
@app.websocket("/ws/call")
async def ws_call(ws: WebSocket, token: str = Query("")):
    """Protocol (JSON text frames).
    client -> {type:"start"} | {type:"user", text} | {type:"barge_in"} | {type:"end"}
    server -> {type:"ready", call_id?, greeting, agent} | {type:"agent", text, sources, action, flag, latency_ms, mode, end}
              | {type:"handoff", number, context} | {type:"summary", call}
    Speech-to-text / text-to-speech run in the browser for the MVP; the server owns every decision.
    """
    claims = read_token(token)
    if not claims or claims.get("scope") or not claims.get("sub") or not claims.get("tid"):
        await ws.close(code=4401)
        return
    await ws.accept()
    with SessionLocal() as db:
        u = db.get(User, claims["sub"])
        t = db.get(Tenant, claims["tid"])
        if not u or not t or u.tenant_id != t.id:
            await ws.close(code=4401)
            return
        tenant_id = t.id
        sess = CallSession(agent_cfg(db, tenant_id), load_index(db, tenant_id), tenant_dict(t), source="simulator")
    greeted = False
    saved: dict | None = None

    async def finish():
        nonlocal saved
        if saved is not None:
            return saved
        with SessionLocal() as db:
            if any(e["role"] == "caller" for e in sess.transcript):
                call = await finalize_call(db, tenant_id, sess)
                db.commit()
                saved = call_dict(call, full=True)
            else:
                saved = {}
        return saved

    try:
        while True:
            try:
                msg = json.loads(await ws.receive_text())
            except json.JSONDecodeError:
                continue
            kind = msg.get("type")
            if kind == "start" and not greeted:
                greeted = True
                await ws.send_json({"type": "ready", "greeting": sess.greet(), "agent": sess.cfg["agent_name"]})
            elif kind == "user" and greeted and isinstance(msg.get("text"), str) and msg["text"].strip():
                async def _emit(d):
                    try:
                        await ws.send_json({"type": "agent_delta", "text": d})
                    except Exception:
                        pass
                turn = await sess.turn(msg["text"][:1000], on_delta=_emit)
                await ws.send_json({"type": "agent", "text": turn.text, "sources": turn.sources, "action": turn.action, "flag": turn.flag, "latency_ms": turn.latency_ms, "mode": turn.mode, "confidence": turn.confidence, "end": turn.end})
                if sess.handoff and turn.action == "handoff":
                    await ws.send_json({"type": "handoff", **sess.handoff})
            elif kind == "barge_in":
                sess.mark_interrupted()
            elif kind == "end":
                await ws.send_json({"type": "summary", "call": await finish()})
                break
    except WebSocketDisconnect:
        pass
    finally:
        if greeted:
            await finish()  # a dropped connection still leaves a trace, like a hung-up phone call


# ------------------------------------------------------------------ static SPA (Caddy does this in prod)
_dist = Path(settings.static_dir)
if _dist.exists():
    app.mount("/assets", StaticFiles(directory=_dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith(("api/", "ws/")):
            return JSONResponse({"detail": "Not found"}, status_code=404)
        f = (_dist / path).resolve()
        if path and f.is_file() and _dist.resolve() in f.parents:
            return FileResponse(f)
        return FileResponse(_dist / "index.html")
