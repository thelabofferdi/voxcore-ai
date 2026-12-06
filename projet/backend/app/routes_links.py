"""Shareable call links: the company generates a URL; whoever opens it talks to the agent (a simulated phone call)."""
import asyncio
import json
import secrets
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import voice
from .agent import CallSession, is_off_hours
from .config import get_settings
from .db import AgentConfig, Call, CallLink, SessionLocal, Tenant
from .deps import Auth, auth_dep, db_dep
from .services import agent_cfg, call_dict, finalize_call, load_index, tenant_dict

router = APIRouter()
settings = get_settings()


def _aware(d: datetime | None) -> datetime | None:
    return d.replace(tzinfo=d.tzinfo or timezone.utc) if d else None


def link_status(l: CallLink, calls: int) -> str:
    if not l.active:
        return "paused"
    exp = _aware(l.expires_at)
    if exp and exp < datetime.now(timezone.utc):
        return "expired"
    if l.max_calls is not None and calls >= l.max_calls:
        return "exhausted"
    return "active"


def _link_out(db: Session, l: CallLink) -> dict:
    calls, last = db.execute(select(func.count(Call.id), func.max(Call.started_at)).where(Call.link_id == l.id, Call.tenant_id == l.tenant_id)).one()
    leads = db.scalar(select(func.count(Call.id)).where(Call.link_id == l.id, Call.tenant_id == l.tenant_id, Call.outcome == "lead_qualifie")) or 0
    return {
        "id": l.id, "slug": l.slug, "label": l.label, "active": l.active, "path": f"/appel/{l.slug}", "created_at": l.created_at.isoformat(),
        "expires_at": _aware(l.expires_at).isoformat() if l.expires_at else None, "max_calls": l.max_calls, "calls": calls, "leads": leads,
        "last_call_at": _aware(last).isoformat() if last else None, "status": link_status(l, calls),
    }


# ------------------------------------------------------------------ company side
class LinkIn(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    expires_in_days: int | None = Field(None, ge=1, le=365)
    max_calls: int | None = Field(None, ge=1, le=100000)


class LinkPatch(BaseModel):
    label: str | None = Field(None, min_length=1, max_length=80)
    active: bool | None = None


def new_slug(db: Session) -> str:
    while True:
        s = secrets.token_urlsafe(7).replace("_", "x").replace("-", "y")[:9].lower()
        if not db.scalar(select(CallLink.id).where(CallLink.slug == s)):
            return s


@router.get("/api/links")
def list_links(a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    links = db.scalars(select(CallLink).where(CallLink.tenant_id == a.tenant_id).order_by(CallLink.created_at.desc())).all()
    return [_link_out(db, l) for l in links]


@router.post("/api/links")
def create_link(body: LinkIn, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    n = db.scalar(select(func.count(CallLink.id)).where(CallLink.tenant_id == a.tenant_id)) or 0
    if n >= 30:
        raise HTTPException(422, "30 liens maximum : supprimez ceux que vous n'utilisez plus.")
    l = CallLink(tenant_id=a.tenant_id, slug=new_slug(db), label=body.label.strip(), max_calls=body.max_calls, expires_at=datetime.now(timezone.utc) + timedelta(days=body.expires_in_days) if body.expires_in_days else None)
    db.add(l)
    db.commit()
    return _link_out(db, l)


def _mine(db: Session, a: Auth, link_id: str) -> CallLink:
    l = db.scalar(select(CallLink).where(CallLink.id == link_id, CallLink.tenant_id == a.tenant_id))
    if not l:
        raise HTTPException(404, "Lien introuvable")
    return l


@router.patch("/api/links/{link_id}")
def patch_link(link_id: str, body: LinkPatch, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    l = _mine(db, a, link_id)
    if body.label is not None:
        l.label = body.label.strip()
    if body.active is not None:
        l.active = body.active
    db.commit()
    return _link_out(db, l)


@router.delete("/api/links/{link_id}")
def delete_link(link_id: str, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    db.delete(_mine(db, a, link_id))
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ caller side (no account)
def _resolve(db: Session, slug: str) -> tuple[CallLink, Tenant, dict]:
    l = db.scalar(select(CallLink).where(CallLink.slug == slug.lower()))
    if not l:
        raise HTTPException(404, "Ce lien d'appel n'existe pas.")
    t = db.get(Tenant, l.tenant_id)
    calls = db.scalar(select(func.count(Call.id)).where(Call.link_id == l.id)) or 0
    return l, t, {"status": link_status(l, calls)}


@router.get("/api/public/call/{slug}")
def public_info(slug: str, db: Session = Depends(db_dep)):
    l, t, st = _resolve(db, slug)
    cfg = agent_cfg(db, t.id)
    reason = {"paused": "Ce lien est momentanément désactivé.", "expired": "Ce lien a expiré.", "exhausted": "Ce lien a atteint son nombre d'appels maximum."}.get(st["status"])
    return {
        "company": cfg["company_display"] or t.name, "agent_name": cfg["agent_name"], "tone": cfg["tone"], "city": t.city,
        "available": st["status"] == "active", "reason": reason, "can_transfer": bool(cfg["handoff_number"]), "transfer_number": cfg["handoff_number"] or None,
        "open_now": not is_off_hours(datetime.now(timezone.utc), t.open_hour, t.close_hour), "label": l.label,
    }


# per-process abuse limits; enough for a single-VPS MVP (move to Redis if you scale out)
_active: dict[str, int] = defaultdict(int)
_per_ip: dict[str, list[float]] = defaultdict(list)


def _rate_ok(ip: str, limit: int = 12, window: int = 600) -> bool:
    now = time.time()
    _per_ip[ip] = [x for x in _per_ip[ip] if now - x < window]
    if len(_per_ip[ip]) >= limit:
        return False
    _per_ip[ip].append(now)
    return True


def _client_ip(request: Request) -> str:
    return (request.headers.get("x-forwarded-for") or (request.client.host if request.client else "?")).split(",")[0].strip()


def _resolve_active(db: Session, slug: str):
    """Link + tenant if the link exists and is usable, else HTTPException."""
    link, tenant, st = _resolve(db, slug)
    if st["status"] != "active":
        raise HTTPException(403, "Ce lien d'appel n'est pas actif pour le moment.")
    return link, tenant


# ------------------------------------------------------- public server voice (RodiumAi)
class PublicTtsIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


@router.post("/api/public/voice/{slug}/stt")
async def public_voice_stt(slug: str, request: Request, file: UploadFile = File(...)):
    ip = _client_ip(request)
    with SessionLocal() as db:
        _link, _tenant = _resolve_active(db, slug)
    if not _rate_ok(ip, limit=20, window=600):
        raise HTTPException(429, "Trop de requêtes vocales depuis cette adresse.")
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


@router.post("/api/public/voice/{slug}/tts")
async def public_voice_tts(slug: str, body: PublicTtsIn, request: Request):
    ip = _client_ip(request)
    with SessionLocal() as db:
        link, tenant = _resolve_active(db, slug)
        from .db import AgentConfig
        cfg = db.get(AgentConfig, tenant.id)
        timbre = getattr(cfg, "voice", "") if cfg else ""
    if not _rate_ok(ip, limit=20, window=600):
        raise HTTPException(429, "Trop de requêtes vocales depuis cette adresse.")
    try:
        audio = await voice.tts(body.text, timbre)
    except voice.VoiceError as e:
        raise HTTPException(503, str(e))
    except Exception as e:
        raise HTTPException(502, f"TTS RodiumAi indisponible : {type(e).__name__}")
    from fastapi.responses import Response

    return Response(content=audio, media_type="audio/mpeg")


@router.websocket("/ws/public/{slug}")
async def ws_public(ws: WebSocket, slug: str):
    """Same protocol as /ws/call, minus anything internal: no document names, no flags, no summary."""
    ip = (ws.headers.get("x-forwarded-for") or (ws.client.host if ws.client else "?")).split(",")[0].strip()
    with SessionLocal() as db:
        try:
            link, tenant, st = _resolve(db, slug)
        except HTTPException:
            await ws.close(code=4404)
            return
        if st["status"] != "active":
            await ws.close(code=4403)
            return
        tenant_id, link_id = tenant.id, link.id
        sess = CallSession(agent_cfg(db, tenant_id), load_index(db, tenant_id), tenant_dict(tenant), source="link")
    if not _rate_ok(ip) or _active[link_id] >= settings.public_max_concurrent_per_link:
        await ws.close(code=4429)
        return
    await ws.accept()
    _active[link_id] += 1
    greeted, saved = False, None
    t_start, turns = time.time(), 0

    async def finish():
        nonlocal saved
        if saved is None:
            with SessionLocal() as db:
                if any(e["role"] == "caller" for e in sess.transcript):
                    call = await finalize_call(db, tenant_id, sess, link_id=link_id)
                    db.commit()
                    saved = {"outcome": call.outcome, "callback": call.summary.get("action") == "rappel_conseiller"}
                else:
                    saved = {}
        return saved

    try:
        while True:
            remaining = settings.public_max_call_seconds - (time.time() - t_start)
            if remaining <= 0:
                await ws.send_json({"type": "timeout"})
                break
            try:
                raw = await asyncio.wait_for(ws.receive_text(), timeout=remaining)
            except asyncio.TimeoutError:
                await ws.send_json({"type": "timeout"})
                break
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            kind = msg.get("type")
            if kind == "start" and not greeted:
                greeted = True
                name = str(msg.get("caller_name") or "").strip()[:60]
                if name:
                    sess.lead["name"] = name.title()
                await ws.send_json({"type": "ready", "greeting": sess.greet(), "agent": sess.cfg["agent_name"]})
            elif kind == "user" and greeted and isinstance(msg.get("text"), str) and msg["text"].strip():
                turns += 1
                if turns > 60:
                    await ws.send_json({"type": "timeout"})
                    break
                async def _emit(d):
                    try:
                        await ws.send_json({"type": "agent_delta", "text": d})
                    except Exception:
                        pass
                turn = await sess.turn(msg["text"][:500], on_delta=_emit)
                await ws.send_json({"type": "agent", "text": turn.text, "action": turn.action, "end": turn.end})
                if sess.handoff and turn.action == "handoff" and sess.handoff.get("number"):
                    await ws.send_json({"type": "handoff", "number": sess.handoff["number"]})
            elif kind == "barge_in":
                sess.mark_interrupted()
            elif kind == "end":
                break
    except WebSocketDisconnect:
        pass
    finally:
        _active[link_id] = max(0, _active[link_id] - 1)
        if greeted:
            result = await finish()
            try:
                await ws.send_json({"type": "summary", "result": result})
            except Exception:
                pass
