import io
import zipfile
from datetime import datetime, timedelta, timezone

from sqlalchemy import Integer, delete, func, select
from sqlalchemy.orm import Session

from . import embeddings, jobs, storage, webhooks
from .ingest import process_document
from .agent import CallSession
from .config import LOCAL_TZ, get_settings
from .db import AgentConfig, Call, CallLink, Chunk, ChunkEmbedding, Document, Fact, Tenant, User
from .postcall import mask_phone, summarize
from .search import Index
from .security import hash_password


def create_tenant(db: Session, name: str, email: str, password: str, city: str = "Cotonou", demo: bool = False) -> tuple[Tenant, User]:
    t = Tenant(name=name.strip(), city=city, is_demo=demo)
    db.add(t)
    db.flush()
    u = User(tenant_id=t.id, email=email.strip().lower(), password_hash=hash_password(password))
    db.add(u)
    db.add(AgentConfig(tenant_id=t.id, company_display=t.name, greeting=""))
    db.flush()
    return t, u


def queue_document(db: Session, tenant_id: str, filename: str, data: bytes, source_url: str = "", inline: bool = False) -> Document:
    """Store the original, create the document row (status 'queued') and hand it to the ingestion workers."""
    doc = Document(tenant_id=tenant_id, filename=filename[:250], size_bytes=len(data), source_url=source_url[:500])
    db.add(doc)
    db.flush()
    doc.stored_path = storage.save(tenant_id, doc.id, data)
    db.commit()
    if inline:
        process_document(doc.id)
    else:
        jobs.submit(doc.id)
    db.refresh(doc)
    return doc


def ingest_upload(db: Session, tenant_id: str, filename: str, data: bytes) -> list[Document]:
    """ZIP archives are expanded (with zip-bomb limits); every member becomes its own document."""
    if data[:4] == b"PK\x03\x04":
        try:
            z = zipfile.ZipFile(io.BytesIO(data))
            names = z.namelist()
        except zipfile.BadZipFile:
            names = []
        if names and not any(n.startswith(("word/", "xl/", "ppt/")) or n == "mimetype" for n in names):
            members = [i for i in z.infolist() if not i.is_dir() and not i.filename.startswith(("__MACOSX", ".")) and "/." not in i.filename]
            if len(members) > 50 or sum(i.file_size for i in members) > 300 * 1024 * 1024:
                raise ValueError("Archive trop volumineuse (50 fichiers et 300 Mo décompressés maximum).")
            return [queue_document(db, tenant_id, i.filename.rsplit("/", 1)[-1], z.read(i)) for i in members]
    return [queue_document(db, tenant_id, filename, data)]


def reindex_document(db: Session, doc: Document) -> None:
    doc.status, doc.error, doc.pipeline = "queued", "", []
    db.commit()
    jobs.submit(doc.id)


def _index_fingerprint(db: Session, tenant_id: str) -> tuple:
    row = db.execute(
        select(
            func.count(Chunk.id),
            func.coalesce(func.sum(func.length(Chunk.text) + func.length(Chunk.heading)), 0),
            func.coalesce(func.sum(Chunk.enabled.cast(Integer)), 0),
            func.coalesce(func.max(Chunk.position), 0),
        )
        .join(Document, Document.id == Chunk.document_id)
        .where(Chunk.tenant_id == tenant_id, Document.tenant_id == tenant_id, Document.status == "indexed")
    ).one()
    nvec = db.execute(select(func.count(ChunkEmbedding.chunk_id)).where(ChunkEmbedding.tenant_id == tenant_id)).scalar() or 0
    return (row[0], row[1], row[2], row[3], nvec)


def _build_index(db: Session, tenant_id: str) -> Index:
    rows = db.execute(
        select(Chunk, Document.filename)
        .join(Document, Document.id == Chunk.document_id)
        .where(Chunk.tenant_id == tenant_id, Document.tenant_id == tenant_id, Chunk.enabled.is_(True), Document.status == "indexed")
        .order_by(Document.created_at, Chunk.position)
    ).all()
    return Index([{"id": c.id, "document_id": c.document_id, "filename": fn, "page": c.page, "heading": c.heading, "text": c.text, "kind": c.kind} for c, fn in rows], vectors=embeddings.load_vectors(db, tenant_id))


def load_index(db: Session, tenant_id: str) -> Index:
    from .search import get_cached_index

    return get_cached_index(tenant_id, _index_fingerprint(db, tenant_id), lambda: _build_index(db, tenant_id))


def next_open_slot(t: Tenant, from_dt: datetime) -> datetime:
    """Next opening moment in LOCAL_TZ, skipping weekends: today at open_hour if still ahead,
    else tomorrow, then forward to Monday."""
    local = from_dt.astimezone(LOCAL_TZ)
    today_open = local.replace(hour=t.open_hour, minute=0, second=0, microsecond=0)
    if local >= today_open:
        today_open += timedelta(days=1)
    while today_open.weekday() >= 5:  # Saturday/Sunday closed
        today_open += timedelta(days=1)
    return today_open


def agent_cfg(db: Session, tenant_id: str) -> dict:
    a = db.get(AgentConfig, tenant_id)
    return {c.name: getattr(a, c.name) for c in AgentConfig.__table__.columns if c.name != "tenant_id"}


def tenant_dict(t: Tenant) -> dict:
    return {"id": t.id, "name": t.name, "open_hour": t.open_hour, "close_hour": t.close_hour, "retention_days": t.retention_days}


async def finalize_call(db: Session, tenant_id: str, s: CallSession, duration_s: int | None = None, source: str | None = None, link_id: str | None = None) -> Call:
    summary, outcome = await summarize(s)
    end = s.clock()
    t = db.get(Tenant, tenant_id)
    if t and summary.get("action") == "rappel_conseiller":
        summary["callback_at"] = next_open_slot(t, end).isoformat()  # scheduled callback (next opening)
    if t and outcome == "lead_qualifie":
        start = next_open_slot(t, end) + timedelta(hours=1)  # proposed appointment slot
        summary["rdv"] = {"title": f"RDV {s.lead['name'] or 'prospect'} — {t.name}", "start": start.isoformat(), "end": (start + timedelta(minutes=30)).isoformat()}
    callers = [e for e in s.transcript if e["role"] == "caller"]
    call = Call(
        tenant_id=tenant_id,
        source=source or s.source,
        link_id=link_id,
        started_at=s.started_at,
        duration_s=duration_s if duration_s is not None else max(1, int((end - s.started_at).total_seconds())),
        caller_name=s.lead["name"],
        caller_phone=s.lead["phone"],
        outcome=outcome if callers else "resolu",
        motive=summary["motif"],
        urgency=summary["urgence"],
        off_hours=s.off_hours,
        transcript=s.transcript,
        summary=summary,
        handoff=s.handoff or {},
    )
    db.add(call)
    db.flush()
    payload = {
        "call_id": call.id, "outcome": call.outcome, "motive": summary.get("motif"), "urgence": summary.get("urgence"),
        "caller_name": call.caller_name, "caller_phone": call.caller_phone, "started_at": call.started_at.isoformat(),
        "duration_s": call.duration_s, "link_id": call.link_id, "summary": summary,
    }
    await webhooks.emit(db, tenant_id, "call.ended", payload)
    if call.outcome == "lead_qualifie":
        await webhooks.emit(db, tenant_id, "lead.created", payload)
    return call


def call_dict(c: Call, full: bool = False, link_label: str | None = None) -> dict:
    d = {
        "link_id": c.link_id, "link_label": link_label,
        "id": c.id, "source": c.source, "started_at": c.started_at.replace(tzinfo=c.started_at.tzinfo or timezone.utc).isoformat(),
        "duration_s": c.duration_s, "caller_name": c.caller_name, "caller_phone": c.caller_phone,
        "caller_phone_masked": mask_phone(c.caller_phone) if c.caller_phone else "",
        "outcome": c.outcome, "motive": c.motive, "urgency": c.urgency, "off_hours": c.off_hours,
        "callback_done": c.callback_done, "summary": c.summary, "handoff": c.handoff,
        "turns": len(c.transcript),
    }
    if full:
        d["transcript"] = c.transcript
    return d


def purge_expired(db: Session) -> int:
    n = 0
    for t in db.scalars(select(Tenant)).all():
        cutoff = datetime.now(timezone.utc) - timedelta(days=t.retention_days)
        n += db.execute(delete(Call).where(Call.tenant_id == t.id, Call.started_at < cutoff)).rowcount or 0
    return n


def clone_knowledge(db: Session, src_tenant: str, dst_tenant: str) -> int:
    """Copy a workspace's indexed documents (files, chunks, facts) so a demo starts instantly instead of re-running OCR."""
    n = 0
    for d in db.scalars(select(Document).where(Document.tenant_id == src_tenant, Document.status == "indexed")).all():
        nd = Document(**{c.name: getattr(d, c.name) for c in Document.__table__.columns if c.name not in ("id", "tenant_id", "stored_path", "created_at")}, tenant_id=dst_tenant)
        db.add(nd)
        db.flush()
        if d.stored_path:
            nd.stored_path = storage.save(dst_tenant, nd.id, storage.load(d.stored_path))
        idmap: dict[str, str] = {}
        for c in db.scalars(select(Chunk).where(Chunk.document_id == d.id)).all():
            nc = Chunk(**{col.name: getattr(c, col.name) for col in Chunk.__table__.columns if col.name not in ("id", "tenant_id", "document_id")}, tenant_id=dst_tenant, document_id=nd.id)
            db.add(nc)
            db.flush()
            idmap[c.id] = nc.id
        for f in db.scalars(select(Fact).where(Fact.document_id == d.id)).all():
            db.add(Fact(**{col.name: getattr(f, col.name) for col in Fact.__table__.columns if col.name not in ("id", "tenant_id", "document_id", "chunk_id")}, tenant_id=dst_tenant, document_id=nd.id, chunk_id=idmap[f.chunk_id]))
        n += 1
    db.flush()
    return n
