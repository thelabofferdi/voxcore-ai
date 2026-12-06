"""Semantic reranking on top of BM25, via the resolved LLM provider's /v1/embeddings
(Mistral mistral-embed, or RodiumAi). Disabled without an API key (pure BM25). Vectors are
stored per chunk in a dedicated table, so existing databases need no migration. At query time
only the query vector costs one API call; chunk vectors are read from the database.
"""
import math
from collections import OrderedDict

import httpx
from sqlalchemy import select

from .config import embed_model, get_settings, llm_backend
from .db import Chunk, ChunkEmbedding, SessionLocal


class EmbedError(RuntimeError):
    pass


def enabled() -> bool:
    return llm_backend(get_settings())[0] != "none"


def _headers() -> dict:
    return {"Authorization": f"Bearer {llm_backend(get_settings())[2]}"}


def _base() -> str:
    return llm_backend(get_settings())[1]


def embed_sync(texts: list[str]) -> list[list[float]]:
    """Used by the ingestion worker (sync thread): batch-embed chunk texts."""
    if not texts:
        return []
    s = get_settings()
    if not enabled():
        raise EmbedError("pas de clé API configurée")
    from .llm import is_transient

    out: list[list[float]] = []
    for i in range(0, len(texts), 32):
        batch = texts[i : i + 32]
        last: Exception | None = None
        for attempt in range(1 + max(0, s.llm_retries)):
            try:
                with httpx.Client(timeout=30.0) as c:
                    r = c.post(
                        _base() + "/embeddings",
                        headers=_headers(),
                        json={"model": embed_model(s), "input": batch},
                    )
                    r.raise_for_status()
                data = sorted(r.json()["data"], key=lambda e: e["index"])
                out.extend(e["embedding"] for e in data)
                break
            except (httpx.HTTPError, ValueError, KeyError) as e:
                last = e
                if attempt < s.llm_retries and is_transient(e):
                    import time

                    time.sleep(s.llm_retry_backoff_s * (attempt + 1))
                    continue
                raise EmbedError(f"{type(e).__name__}: {e}") from e
        else:
            raise EmbedError(f"{type(last).__name__}: {last}") from last
    return out


_query_cache: OrderedDict[str, list[float]] = OrderedDict()  # LRU des embeddings de questions (répétées dans un même appel)
_QUERY_CACHE_MAX = 128


async def embed_query(text: str) -> list[float] | None:
    """One embedding for a caller question (async path, inside the WebSocket handler). None => BM25 only.
    Results are cached (LRU) : the same question asked twice in a call costs zero API calls."""
    s = get_settings()
    if not enabled():
        return None
    key = " ".join(text.split())[:2000]
    hit = _query_cache.pop(key, None)
    if hit is not None:
        _query_cache[key] = hit
        return hit
    try:
        async with httpx.AsyncClient(timeout=s.llm_timeout_s) as c:
            r = await c.post(
                _base() + "/embeddings",
                headers=_headers(),
                json={"model": embed_model(s), "input": [key]},
            )
            r.raise_for_status()
            vec = r.json()["data"][0]["embedding"]
    except Exception:
        return None  # retrieval stays BM25-only; never break a call over embeddings
    _query_cache[key] = vec
    if len(_query_cache) > _QUERY_CACHE_MAX:
        _query_cache.popitem(last=False)
    return vec


def index_document_embeddings(doc_id: str) -> int:
    """Embed all chunks of an indexed document and store them. Best effort: failures are ignored."""
    if not enabled():
        return 0
    try:
        with SessionLocal() as db:
            doc_chunks = db.scalars(select(Chunk).where(Chunk.document_id == doc_id, Chunk.enabled.is_(True))).all()
            if not doc_chunks:
                return 0
            texts = [(c.heading + " " + c.text).strip()[:2000] for c in doc_chunks]
            vecs = embed_sync(texts)
            model = embed_model(get_settings())
            for c, v in zip(doc_chunks, vecs):
                row = db.get(ChunkEmbedding, c.id)
                if row is None:
                    row = ChunkEmbedding(chunk_id=c.id, tenant_id=c.tenant_id)
                    db.add(row)
                row.vec, row.model = v, model
            db.commit()
            return len(vecs)
    except Exception:
        return 0


def load_vectors(db, tenant_id: str) -> dict[str, list[float]]:
    rows = db.execute(select(ChunkEmbedding.chunk_id, ChunkEmbedding.vec).where(ChunkEmbedding.tenant_id == tenant_id)).all()
    return {cid: v for cid, v in rows if v}


def cosine(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na, nb = math.sqrt(sum(x * x for x in a)), math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0
