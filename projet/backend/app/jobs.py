"""Background ingestion workers (inline when VOXCORE_INGEST_SYNC=1, e.g. in tests)."""
from concurrent.futures import ThreadPoolExecutor

from sqlalchemy import select

from .config import get_settings
from .db import Document, SessionLocal
from .ingest import process_document

_pool: ThreadPoolExecutor | None = None


def submit(doc_id: str) -> None:
    global _pool
    if get_settings().ingest_sync:
        process_document(doc_id)
        return
    if _pool is None:
        _pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="ingest")
    _pool.submit(process_document, doc_id)


def resume_unfinished() -> int:
    """After a restart: documents left queued/processing are re-run."""
    with SessionLocal() as db:
        ids = db.scalars(select(Document.id).where(Document.status.in_(("queued", "processing")))).all()
    for i in ids:
        submit(i)
    return len(ids)
