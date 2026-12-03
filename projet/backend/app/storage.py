"""Original files on disk (swap for S3 in production). Never served unauthenticated."""
from pathlib import Path

from .config import get_settings


def _root() -> Path:
    r = Path(get_settings().data_dir) / "uploads"
    r.mkdir(parents=True, exist_ok=True)
    return r


def save(tenant_id: str, doc_id: str, data: bytes) -> str:
    d = _root() / tenant_id
    d.mkdir(parents=True, exist_ok=True)
    p = d / doc_id
    p.write_bytes(data)
    return str(p.relative_to(_root()))


def load(rel: str) -> bytes:
    p = (_root() / rel).resolve()
    if _root().resolve() not in p.parents:
        raise FileNotFoundError(rel)
    return p.read_bytes()


def delete(rel: str) -> None:
    try:
        (_root() / rel).unlink(missing_ok=True)
    except OSError:
        pass
