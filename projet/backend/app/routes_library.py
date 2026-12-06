"""Document ingestion + the agent's 'memory library': documents, pages, chunks, facts, search."""
import io
import re
from collections import Counter

import jwt
from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, Field, HttpUrl
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from . import storage
from .config import get_settings
from .db import Chunk, Document, Fact
from .deps import Auth, auth_dep, db_dep
from .ingest import FORMAT_LABELS, STAGES
from .ingest.extractors import IngestError, IMAGE_FORMATS
from .ingest.facts import KINDS, extract_facts
from .ingest.urlfetch import fetch
from .search import STOP, fold, invalidate_cached_index
from .security import make_scoped_token, read_token
from .services import ingest_upload, load_index, queue_document, reindex_document

router = APIRouter(prefix="/api")
settings = get_settings()


def _doc_out(d: Document, detail: bool = False) -> dict:
    done = sum(1 for s in d.pipeline if s["status"] in ("done", "skipped", "failed"))
    cur = next((s for s in d.pipeline if s["status"] == "running"), None)
    out = {
        "id": d.id, "filename": d.filename, "title": d.title or d.filename, "kind": d.kind, "format": FORMAT_LABELS.get(d.kind, d.kind.upper() or "…"),
        "size_bytes": d.size_bytes, "pages": d.pages, "paginated": d.paginated, "page_label": d.page_label, "chunk_count": d.chunk_count, "language": d.language,
        "status": d.status, "error": d.error, "tags": d.tags or [], "stats": d.stats or {}, "source_url": d.source_url, "created_at": d.created_at.isoformat(),
        "processed_at": d.processed_at.isoformat() if d.processed_at else None, "progress": {"done": done, "total": len(STAGES), "current": cur["key"] if cur else None},
        "has_image": d.kind == "pdf" or d.kind in IMAGE_FORMATS,
    }
    if detail:
        out["pipeline"] = d.pipeline
    return out


def _get_doc(db: Session, a: Auth, doc_id: str) -> Document:
    d = db.scalar(select(Document).where(Document.id == doc_id, Document.tenant_id == a.tenant_id))
    if not d:
        raise HTTPException(404, "Document introuvable")
    return d


def _chunk_out(c: Chunk, filename: str = "", facts: list | None = None) -> dict:
    return {
        "id": c.id, "document_id": c.document_id, "document": filename, "page": c.page, "position": c.position, "heading": c.heading, "kind": c.kind, "text": c.text,
        "words": c.words, "confidence": c.confidence, "enabled": c.enabled, "edited": c.edited, "keywords": c.keywords or [], "rects": c.rects or [],
        **({"facts": facts} if facts is not None else {}),
    }


# ------------------------------------------------------------------ ingestion entry points
@router.get("/documents")
def list_documents(a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    docs = db.scalars(select(Document).where(Document.tenant_id == a.tenant_id).order_by(Document.created_at.desc())).all()
    ok = [d for d in docs if d.status == "indexed"]
    return {
        "documents": [_doc_out(d) for d in docs],
        "totals": {"documents": len(ok), "pages": sum(d.pages for d in ok), "chunks": sum(d.chunk_count for d in ok), "processing": sum(1 for d in docs if d.status in ("queued", "processing"))},
    }


@router.post("/documents")
async def upload_document(files: list[UploadFile] = File(...), a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    limit = settings.max_upload_mb * 1024 * 1024
    out = []
    for f in files[:20]:
        data = await f.read(limit + 1)
        if len(data) > limit:
            raise HTTPException(413, f"« {f.filename} » est trop volumineux ({settings.max_upload_mb} Mo maximum)")
        if not data:
            raise HTTPException(422, f"« {f.filename} » est vide")
        name = re.sub(r"[^\w.\- ()àâçéèêëîïôûùü]", "_", (f.filename or "document").rsplit("/", 1)[-1])[:200]
        try:
            out += ingest_upload(db, a.tenant_id, name, data)
        except ValueError as e:
            raise HTTPException(422, str(e))
    return {"documents": [_doc_out(d) for d in out]}


class TextIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    text: str = Field(min_length=10, max_length=200_000)


@router.post("/documents/text")
def add_text(body: TextIn, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    name = re.sub(r"\.txt$", "", body.title.strip()) + ".txt"
    return _doc_out(queue_document(db, a.tenant_id, name, body.text.encode()))


class UrlIn(BaseModel):
    url: HttpUrl


@router.post("/documents/url")
def add_url(body: UrlIn, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    try:
        name, data = fetch(str(body.url))
    except IngestError as e:
        raise HTTPException(422, str(e))
    except Exception:
        raise HTTPException(422, "Impossible de récupérer cette adresse.")
    return _doc_out(queue_document(db, a.tenant_id, name, data, source_url=str(body.url)))


@router.get("/documents/{doc_id}")
def get_document(doc_id: str, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    d = _get_doc(db, a, doc_id)
    out = _doc_out(d, detail=True)
    pages = {}
    rows = db.execute(select(Chunk.page, Chunk.kind, Chunk.confidence).where(Chunk.document_id == d.id, Chunk.tenant_id == a.tenant_id)).all()
    for p, kind, conf in rows:
        e = pages.setdefault(p, {"page": p, "chunks": 0, "ocr": False, "tables": False, "conf": []})
        e["chunks"] += 1
        e["ocr"] |= kind == "ocr"
        e["tables"] |= kind == "table"
        if conf is not None:
            e["conf"].append(conf)
    out["page_index"] = [{**{k: v for k, v in e.items() if k != "conf"}, "confidence": round(sum(e["conf"]) / len(e["conf"]), 1) if e["conf"] else None} for _, e in sorted(pages.items())]
    fk = Counter(k for (k,) in db.execute(select(Fact.kind).where(Fact.document_id == d.id, Fact.tenant_id == a.tenant_id)).all())
    out["facts_by_kind"] = {KINDS.get(k, k): n for k, n in fk.items()}
    out["image_token"] = make_scoped_token(a.tenant_id, f"doc:{d.id}")
    return out


@router.get("/documents/{doc_id}/layout")
def get_layout(doc_id: str, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    return _get_doc(db, a, doc_id).layout or []


@router.post("/documents/{doc_id}/reindex")
def reindex(doc_id: str, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    d = _get_doc(db, a, doc_id)
    if not d.stored_path:
        raise HTTPException(422, "L'original n'est plus disponible")
    reindex_document(db, d)
    return _doc_out(d)


@router.delete("/documents/{doc_id}")
def delete_document(doc_id: str, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    d = _get_doc(db, a, doc_id)
    path = d.stored_path
    db.execute(delete(Fact).where(Fact.document_id == d.id, Fact.tenant_id == a.tenant_id))
    db.execute(delete(Chunk).where(Chunk.document_id == d.id, Chunk.tenant_id == a.tenant_id))
    db.delete(d)
    db.commit()
    invalidate_cached_index(a.tenant_id)
    if path:
        storage.delete(path)
    return {"ok": True}


def _scoped(token: str, doc_id: str) -> str:
    claims = read_token(token)
    if not claims or claims.get("scope") != f"doc:{doc_id}":
        raise HTTPException(401, "Lien expiré")
    return claims["tid"]


@router.get("/documents/{doc_id}/pages/{n}/image")
def page_image(doc_id: str, n: int, t: str, w: int = Query(900, ge=200, le=2000), db: Session = Depends(db_dep)):
    tid = _scoped(t, doc_id)
    d = db.scalar(select(Document).where(Document.id == doc_id, Document.tenant_id == tid))
    if not d or not d.stored_path:
        raise HTTPException(404, "Document introuvable")
    if not (d.kind == "pdf" or d.kind in IMAGE_FORMATS):
        raise HTTPException(404, "Pas d'aperçu pour ce format")
    if not 1 <= n <= max(1, d.pages):
        raise HTTPException(404, "Page introuvable")
    data = storage.load(d.stored_path)
    from PIL import Image, ImageOps

    if d.kind == "pdf":
        import pymupdf

        doc = pymupdf.open(stream=data, filetype="pdf")
        page = doc[n - 1]
        pix = page.get_pixmap(matrix=pymupdf.Matrix(w / page.rect.width, w / page.rect.width))
        img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    else:
        try:
            import pillow_heif

            pillow_heif.register_heif_opener()
        except Exception:
            pass
        im = Image.open(io.BytesIO(data))
        try:
            im.seek(n - 1)
        except EOFError:
            raise HTTPException(404, "Page introuvable")
        img = ImageOps.exif_transpose(im.convert("RGB"))
        if img.width > w:
            img = img.resize((w, int(img.height * w / img.width)), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, "WEBP", quality=82)
    return Response(buf.getvalue(), media_type="image/webp", headers={"Cache-Control": "private, max-age=600"})


@router.get("/documents/{doc_id}/original")
def original(doc_id: str, t: str, db: Session = Depends(db_dep)):
    tid = _scoped(t, doc_id)
    d = db.scalar(select(Document).where(Document.id == doc_id, Document.tenant_id == tid))
    if not d or not d.stored_path:
        raise HTTPException(404, "Document introuvable")
    return Response(storage.load(d.stored_path), media_type="application/octet-stream", headers={"Content-Disposition": f'attachment; filename="{d.filename}"'})


# ------------------------------------------------------------------ chunks
@router.get("/documents/{doc_id}/chunks")
def doc_chunks(doc_id: str, page: int | None = None, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    d = _get_doc(db, a, doc_id)
    stmt = select(Chunk).where(Chunk.document_id == d.id, Chunk.tenant_id == a.tenant_id).order_by(Chunk.position)
    if page:
        stmt = stmt.where(Chunk.page == page)
    chunks = db.scalars(stmt).all()
    facts: dict[str, list] = {}
    for f in db.scalars(select(Fact).where(Fact.document_id == d.id, Fact.tenant_id == a.tenant_id)).all():
        facts.setdefault(f.chunk_id, []).append({"kind": f.kind, "value": f.value})
    return [_chunk_out(c, d.filename, facts.get(c.id, [])) for c in chunks]


class ChunkPatch(BaseModel):
    enabled: bool | None = None
    text: str | None = Field(None, min_length=3, max_length=6000)


@router.patch("/chunks/{chunk_id}")
def patch_chunk(chunk_id: str, body: ChunkPatch, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    c = db.scalar(select(Chunk).where(Chunk.id == chunk_id, Chunk.tenant_id == a.tenant_id))
    if not c:
        raise HTTPException(404, "Extrait introuvable")
    if body.enabled is not None:
        c.enabled = body.enabled
    if body.text is not None and body.text.strip() != c.text:
        c.text, c.edited, c.words = body.text.strip(), True, len(body.text.split())
        db.execute(delete(Fact).where(Fact.chunk_id == c.id, Fact.tenant_id == a.tenant_id))
        for f in extract_facts(c.text)[:25]:
            db.add(Fact(tenant_id=a.tenant_id, document_id=c.document_id, chunk_id=c.id, kind=f.kind, value=f.value[:200], raw=f.raw[:200], label=f.label[:400], page=c.page))
    db.commit()
    invalidate_cached_index(a.tenant_id)
    if body.text is not None:
        from . import embeddings
        embeddings.index_document_embeddings(c.document_id)  # best effort: keep hybrid vectors in sync
    d = db.get(Document, c.document_id)
    return _chunk_out(c, d.filename if d else "")


# ------------------------------------------------------------------ the library as a whole
@router.get("/memory/overview")
def overview(a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    docs = db.scalars(select(Document).where(Document.tenant_id == a.tenant_id)).all()
    ok = [d for d in docs if d.status == "indexed"]
    chunks = db.execute(select(func.count(Chunk.id), func.coalesce(func.sum(Chunk.words), 0)).where(Chunk.tenant_id == a.tenant_id, Chunk.enabled.is_(True))).one()
    disabled = db.scalar(select(func.count(Chunk.id)).where(Chunk.tenant_id == a.tenant_id, Chunk.enabled.is_(False))) or 0
    lowc = db.scalar(select(func.count(Chunk.id)).where(Chunk.tenant_id == a.tenant_id, Chunk.confidence.is_not(None), Chunk.confidence < 70, Chunk.enabled.is_(True))) or 0
    facts = Counter()
    for k, n in db.execute(select(Fact.kind, func.count(Fact.id)).where(Fact.tenant_id == a.tenant_id).group_by(Fact.kind)).all():
        facts[k] = n
    formats = Counter(d.kind for d in ok)
    tags = Counter()
    for d in ok:
        tags.update(d.tags or [])
    idx = load_index(db, a.tenant_id)
    return {
        "documents": len(ok), "failed": sum(1 for d in docs if d.status == "failed"), "processing": sum(1 for d in docs if d.status in ("queued", "processing")),
        "pages": sum(d.pages for d in ok), "chunks": chunks[0], "words": int(chunks[1]), "terms": len(idx.df), "disabled_chunks": disabled, "low_confidence_chunks": lowc,
        "facts": sum(facts.values()), "facts_by_kind": [{"kind": k, "label": KINDS.get(k, k), "count": n} for k, n in facts.most_common()],
        "formats": [{"kind": k, "label": FORMAT_LABELS.get(k, k), "count": n} for k, n in formats.most_common()],
        "ocr_documents": sum(1 for d in ok if (d.stats or {}).get("ocr_pages")), "ocr_pages": sum((d.stats or {}).get("ocr_pages", 0) for d in ok),
        "bytes": sum(d.size_bytes for d in docs), "tags": [{"tag": t, "count": n} for t, n in tags.most_common(24)],
    }


@router.get("/memory/chunks")
def browse_chunks(
    q: str | None = Query(None, max_length=120), doc: str | None = None, kind: str | None = None, low_conf: bool = False, disabled: bool = False,
    limit: int = Query(40, ge=1, le=200), offset: int = Query(0, ge=0), a: Auth = Depends(auth_dep), db: Session = Depends(db_dep),
):
    stmt = select(Chunk, Document.filename).join(Document, Document.id == Chunk.document_id).where(Chunk.tenant_id == a.tenant_id, Document.tenant_id == a.tenant_id)
    if doc:
        stmt = stmt.where(Chunk.document_id == doc)
    if kind:
        stmt = stmt.where(Chunk.kind == kind)
    if low_conf:
        stmt = stmt.where(Chunk.confidence.is_not(None), Chunk.confidence < 70)
    if disabled:
        stmt = stmt.where(Chunk.enabled.is_(False))
    if q:
        stmt = stmt.where(Chunk.text.ilike(f"%{q}%") | Chunk.heading.ilike(f"%{q}%"))
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = db.execute(stmt.order_by(Document.created_at.desc(), Chunk.position).limit(limit).offset(offset)).all()
    return {"total": total, "items": [_chunk_out(c, fn) for c, fn in rows]}


@router.get("/memory/facts")
def browse_facts(kind: str | None = None, doc: str | None = None, q: str | None = Query(None, max_length=100), limit: int = Query(120, ge=1, le=400), a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    stmt = select(Fact, Document.filename).join(Document, Document.id == Fact.document_id).where(Fact.tenant_id == a.tenant_id)
    if kind:
        stmt = stmt.where(Fact.kind == kind)
    if doc:
        stmt = stmt.where(Fact.document_id == doc)
    if q:
        stmt = stmt.where(Fact.label.ilike(f"%{q}%") | Fact.value.ilike(f"%{q}%"))
    rows = db.execute(stmt.order_by(Fact.kind, Fact.value).limit(limit)).all()
    return [{"id": f.id, "kind": f.kind, "kind_label": KINDS.get(f.kind, f.kind), "value": f.value, "label": f.label, "page": f.page, "document": fn, "document_id": f.document_id, "chunk_id": f.chunk_id} for f, fn in rows]


@router.get("/memory/search")
def memory_search(q: str = Query(min_length=2, max_length=300), a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    """What would the agent ground an answer on? Excerpts + confidence, without placing a call."""
    r = load_index(db, a.tenant_id).search(q)
    ok = bool(r.hits) and r.confidence >= settings.min_coverage
    terms = [w for w in re.findall(r"[A-Za-zÀ-ÿ0-9]+", q) if fold(w) not in STOP]
    return {
        "answerable": ok, "confidence": round(r.confidence, 2), "threshold": settings.min_coverage, "unknown_terms": r.unknown_terms, "terms": terms,
        "hits": [{"chunk_id": h.chunk_id, "document_id": h.document_id, "document": h.filename, "page": h.page, "heading": h.heading, "excerpt": h.text[:500], "coverage": h.coverage, "score": h.bm25, "matched": h.matched} for h in r.hits[:5]],
    }


# kept for older clients
router.add_api_route("/knowledge/test", memory_search, methods=["GET"], include_in_schema=False)


# ------------------------------------------------------------------ content suggestions
@router.get("/memory/suggestions")
def memory_suggestions(a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    """Caller questions the agent could not answer (out of scope), aggregated over the last 90 days.
    Feeds the 'missing content' panel: each one can become a draft document to complete and validate."""
    from datetime import datetime, timedelta, timezone

    from .db import Call

    since = datetime.now(timezone.utc) - timedelta(days=90)
    rows = db.scalars(select(Call).where(Call.tenant_id == a.tenant_id, Call.started_at >= since)).all()
    c: Counter[str] = Counter()
    for call in rows:
        for q in (call.summary or {}).get("questions_sans_reponse") or []:
            q = " ".join(str(q).split())
            if len(q) >= 8:
                c[q[:200]] += 1
    return {"suggestions": [{"question": q, "count": n} for q, n in c.most_common(10)]}


class SuggestionDraftIn(BaseModel):
    question: str = Field(min_length=8, max_length=300)


@router.post("/memory/suggestions/draft")
def suggestion_draft(body: SuggestionDraftIn, a: Auth = Depends(auth_dep), db: Session = Depends(db_dep)):
    """Turn a recurring unanswered question into a draft document (queued then indexed, owner edits it)."""
    q = " ".join(body.question.split())
    title = f"Brouillon — {q[:120]}"
    text = (
        f"Question fréquente entendue en appel ({q})\n\n"
        "Réponse à compléter, puis à valider : tant que ce document n'est pas relu, l'agent ne s'en servira pas.\n\n"
    )
    doc = queue_document(db, a.tenant_id, title[:250] + ".txt", text.encode("utf-8"), inline=True)
    # A draft must NOT enter the agent's knowledge until a human validates it: disable its
    # chunks and tag it. (Keeping status "indexed" avoids a migration; retrieval filters enabled.)
    for c in db.scalars(select(Chunk).where(Chunk.document_id == doc.id, Chunk.tenant_id == a.tenant_id)).all():
        c.enabled = False
    doc.tags = list(doc.tags or []) + ["brouillon"]
    db.commit()
    invalidate_cached_index(a.tenant_id)
    return {"document": _doc_out(doc)}
