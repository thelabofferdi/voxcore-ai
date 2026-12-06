"""Outbound webhooks: call events are POSTed as JSON to the tenant's configured URL and logged
in webhook_events (pending/ok/failed/skipped), so nothing is lost silently.

Events: call.ended (every finished call), lead.created (qualified lead), callback.due (a
scheduled callback passed its time without being marked done).
"""
import asyncio
from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import select

from .config import LOCAL_TZ, get_settings
from .db import Call, SessionLocal, WebhookConfig, WebhookEvent, _id

CALLBACK_OUTCOMES = ("a_rappeler", "lead_qualifie")


def get_url(db, tenant_id: str) -> str:
    cfg = db.get(WebhookConfig, tenant_id)
    return (cfg.url if cfg else "").strip()


def set_url(db, tenant_id: str, url: str) -> None:
    url = (url or "").strip()[:500]
    if url and not url.startswith(("http://", "https://")):
        raise ValueError("L'URL du webhook doit commencer par http:// ou https://.")
    if url:
        from .ingest.urlfetch import IngestError, _check
        try:
            _check(url, resolve=False)  # scheme/port/literal-IP/localhost; DNS is re-checked at delivery
        except IngestError as e:
            raise ValueError(str(e)) from e
    cfg = db.get(WebhookConfig, tenant_id)
    if cfg is None:
        cfg = WebhookConfig(tenant_id=tenant_id, url=url)
        db.add(cfg)
    else:
        cfg.url = url
    db.commit()


async def _deliver(event_id: str, url: str, body: dict) -> None:
    """HTTP POST (2 attempts) then status update in a fresh session, with lock retry.
    Runs detached so it never blocks the caller's transaction (SQLite locks)."""
    status, attempts, error = "failed", 0, ""
    from .ingest.urlfetch import IngestError, _check

    try:
        # Bound the DNS check: a container without egress must still deliver to mocked/test URLs.
        await asyncio.wait_for(asyncio.to_thread(_check, url), timeout=2.0)
    except asyncio.TimeoutError:
        pass  # DNS unavailable: let the POST fail naturally
    except IngestError as e:
        if "introuvable" not in str(e):  # NXDOMAIN: let the POST fail naturally
            with SessionLocal() as db2:
                ev = db2.get(WebhookEvent, event_id)
                if ev:
                    ev.status, ev.attempts, ev.error = "failed", 0, "URL non autorisée"
                    db2.commit()
            return
    for attempt in (1, 2):
        attempts = attempt
        try:
            async with httpx.AsyncClient(timeout=get_settings().webhook_timeout_s) as c:
                r = await c.post(url, json=body, headers={"User-Agent": "VoxCoreAI-webhook/1.0"})
                r.raise_for_status()
            status, error = "ok", ""
            break
        except Exception as e:
            # Never leak the internal URL/DNS details back to the tenant.
            error = f"HTTP {e.response.status_code}" if isinstance(e, httpx.HTTPStatusError) else type(e).__name__
            await asyncio.sleep(0.2)
    for _ in range(10):
        try:
            with SessionLocal() as db2:
                ev = db2.get(WebhookEvent, event_id)
                if ev:
                    ev.status, ev.attempts, ev.error = status, attempts, error
                    db2.commit()
            return
        except Exception:
            await asyncio.sleep(0.2)


async def emit(db, tenant_id: str, event: str, payload: dict) -> None:
    """Record the event in the CALLER's session (no commit, no new session: safe under SQLite locks)
    and deliver it in a detached task. Never raises."""
    try:
        url = get_url(db, tenant_id)
        ev = WebhookEvent(
            id=_id(), tenant_id=tenant_id, event=event, call_id=str(payload.get("call_id") or ""),
            payload=payload, status="pending" if url else "skipped",
        )
        db.add(ev)  # committed by the caller
        if url:
            body = {"event": event, "sent_at": datetime.now(timezone.utc).isoformat(), "data": payload}
            asyncio.create_task(_deliver(ev.id, url, body))
    except Exception:
        pass  # webhooks must never break a call


def due_callbacks() -> list[tuple[str, dict]]:
    """Calls whose scheduled callback time has passed and that are not done/notified yet."""
    now = datetime.now(timezone.utc)
    out: list[tuple[str, dict]] = []
    with SessionLocal() as db:
        rows = db.scalars(select(Call).where(Call.outcome.in_(CALLBACK_OUTCOMES), Call.callback_done.is_(False))).all()
        notified = {cid for (cid,) in db.execute(select(WebhookEvent.call_id).where(WebhookEvent.event == "callback.due"))}
        for c in rows:
            cb = (c.summary or {}).get("callback_at")
            if not cb or c.id in notified:
                continue
            try:
                when = datetime.fromisoformat(str(cb))
            except ValueError:
                continue
            if when.tzinfo is None:
                when = when.replace(tzinfo=LOCAL_TZ)
            if when.astimezone(timezone.utc) <= now:
                out.append((c.tenant_id, {"call_id": c.id, "callback_at": str(cb), "caller_name": c.caller_name,
                                          "caller_phone": c.caller_phone, "motif": c.motive, "summary": c.summary}))
    return out


async def callback_watcher(interval_s: int = 60) -> None:
    """Periodic task started in the FastAPI lifespan: emits callback.due for overdue callbacks."""
    while True:
        try:
            for tenant_id, payload in due_callbacks():
                with SessionLocal() as db:
                    await emit(db, tenant_id, "callback.due", payload)
                    db.commit()
        except Exception:
            pass
        await asyncio.sleep(interval_s)


def start_watcher() -> asyncio.Task:
    return asyncio.create_task(callback_watcher())
