"""The ingestion pipeline: 11 observable stages from raw bytes to the agent's memory.

Every stage records real metrics and real timings in Document.pipeline, so the UI can replay exactly what happened
(and show it live while the job runs). Document.layout keeps the page regions that were read, linked to the chunk
they ended up in, so a chunk can be highlighted on the original page.
"""
import hashlib
import logging
import math
import re
import time
from collections import Counter, defaultdict

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import storage
from ..config import get_settings
from ..db import Chunk, Document, Fact, SessionLocal, _now
from ..search import STOP, Index, fold, invalidate_cached_index, stem
from . import ocr
from .extractors import FORMAT_LABELS, Ctx, Extracted, IngestError, Seg, extract, sniff
from .facts import KINDS, extract_facts
from .textutil import alnum_ratio, guess_language

log = logging.getLogger("voxcore.ingest")

STAGES = [
    ("reception", "Réception", "Empreinte, taille, doublons"),
    ("detection", "Reconnaissance du format", "Lecture des octets, pas de l'extension"),
    ("texte", "Texte natif", "Blocs de texte, titres, mise en page"),
    ("images", "Images & OCR", "Pages scannées et images lues par OCR"),
    ("tables", "Tableaux & feuilles", "Lignes transformées en phrases autonomes"),
    ("nettoyage", "Nettoyage & structure", "Bruit, en-têtes répétés, césures"),
    ("decoupage", "Découpage en extraits", "Extraits sous leur titre, avec leur position"),
    ("faits", "Faits & mots-clés", "Prix, horaires, contacts, délais"),
    ("indexation", "Indexation", "Termes et fréquences pour la recherche"),
    ("base", "Écriture en base", "Extraits et faits enregistrés"),
    ("memoire", "Mémoire de l'agent", "L'agent connaît maintenant ce document"),
]
TARGET, HARD = 620, 1100


def _blank_pipeline() -> list[dict]:
    return [{"key": k, "label": l, "hint": h, "status": "pending", "ms": 0, "metrics": {}, "notes": []} for k, l, h in STAGES]


class _Run:
    """Persists each stage transition so a polling client sees the job move."""

    def __init__(self, db: Session, doc: Document):
        self.db, self.doc = db, doc
        self.p = _blank_pipeline()
        self._save()

    def _save(self):
        self.doc.pipeline = [dict(x) for x in self.p]
        self.db.commit()

    def stage(self, key: str) -> dict:
        return next(x for x in self.p if x["key"] == key)

    def start(self, key: str):
        self.stage(key)["status"] = "running"
        self._save()

    def done(self, key: str, ms: float, metrics: dict | None = None, notes: list | None = None, status: str = "done"):
        st = self.stage(key)
        st.update(status=status, ms=int(ms), metrics=metrics or {}, notes=notes or [])
        self._save()

    def fail(self, key: str, msg: str):
        st = self.stage(key)
        st.update(status="failed", notes=[msg])
        for x in self.p:
            if x["status"] in ("pending", "running"):
                x["status"] = "skipped"
        self._save()


def _heading_path(stack: list[tuple[int, str]]) -> str:
    return " › ".join(t for _, t in stack[-2:])[:200]


def build_chunks(segs: list[Seg]) -> list[dict]:
    chunks: list[dict] = []
    stack: list[tuple[int, str]] = []
    buf: dict | None = None

    def new(seg: Seg, kind: str):
        return {"parts": [], "page": seg.page, "heading": _heading_path(stack), "kind": kind, "rects": [], "confs": [], "ocr": 0, "n": 0}

    def flush():
        nonlocal buf
        if buf and buf["parts"]:
            text = " ".join(buf["parts"]).strip()
            if len(text) >= 12:
                chunks.append({**buf, "text": text})
        buf = None

    def add(seg: Seg, text: str):
        nonlocal buf
        if buf is None:
            buf = new(seg, "text")
        buf["parts"].append(text)
        buf["n"] += len(text) + 1
        if seg.src == "ocr":
            buf["ocr"] += 1
            if seg.conf is not None:
                buf["confs"].append(seg.conf)
        if seg.bbox:
            buf["rects"].append({"p": seg.page, "r": [round(x, 4) for x in seg.bbox]})
        buf.setdefault("segs", []).append(seg)

    for seg in segs:
        if seg.kind == "heading":
            flush()
            lvl = max(1, seg.level or 1)
            while stack and stack[-1][0] >= lvl:
                stack.pop()
            stack.append((lvl, seg.text))
            continue
        if buf is not None and seg.page != buf["page"]:
            flush()
        if seg.kind == "table":
            flush()
            cur, lines = None, seg.text.split("\n")
            group: list[str] = []
            for ln in lines + [None]:
                if ln is None or (group and sum(len(g) for g in group) + len(ln) > HARD):
                    if group:
                        chunks.append({"parts": group, "text": " ".join(group), "page": seg.page, "heading": _heading_path(stack), "kind": "table", "rects": [{"p": seg.page, "r": [round(x, 4) for x in seg.bbox]}] if seg.bbox else [], "confs": [], "ocr": 0, "segs": [seg]})
                    group = []
                if ln:
                    group.append(ln)
            continue
        text = seg.text
        if len(text) > HARD:  # one giant paragraph: split on sentence boundaries
            pieces, cur = [], ""
            for s_ in re.split(r"(?<=[.!?])\s+", text):
                if cur and len(cur) + len(s_) > TARGET:
                    pieces.append(cur)
                    cur = s_
                else:
                    cur = f"{cur} {s_}".strip()
            pieces.append(cur)
        else:
            pieces = [text]
        for piece in pieces:
            if buf is not None and buf["n"] + len(piece) > TARGET:
                flush()
            add(seg, piece)
            if buf["n"] >= TARGET and re.search(r"[.!?]$", piece):
                flush()
    flush()
    for c in chunks:
        c["kind"] = "table" if c["kind"] == "table" else "ocr" if c["ocr"] and c["ocr"] == len(c.get("segs", [])) else "text"
    return chunks


def clean_segs(ex: Extracted) -> dict:
    """Drop noise, repeated headers/footers and bare page numbers."""
    removed = Counter()
    segs = ex.segs
    if ex.paginated and ex.pages >= 3:
        norm = lambda t: re.sub(r"\d+", "#", t.lower()).strip()
        edge = Counter()
        for pg in {s.page for s in segs}:
            seen = set()
            for s in (x for x in segs if x.page == pg and x.bbox and (x.bbox[3] < 0.1 or x.bbox[1] > 0.9)):
                k = norm(s.text)
                if k not in seen:
                    seen.add(k)
                    edge[k] += 1
        repeated = {k for k, n in edge.items() if n >= max(3, ex.pages * 0.5)}
    else:
        repeated = set()
    out = []
    for s in segs:
        t = s.text.strip()
        if s.kind in ("text", "heading"):
            if re.fullmatch(r"(page\s*)?\d{1,4}(\s*(/|sur)\s*\d{1,4})?", t.lower()):
                removed["numéros de page"] += 1
                continue
            if repeated and s.bbox and (s.bbox[3] < 0.1 or s.bbox[1] > 0.9) and re.sub(r"\d+", "#", t.lower()).strip() in repeated:
                removed["en-têtes / pieds de page"] += 1
                continue
            if len(t) < 2 or alnum_ratio(t) < 0.35:
                removed["bruit"] += 1
                continue
        out.append(s)
    # merge a paragraph cut by a page break: previous text ends mid-sentence and next starts lowercase
    merged = 0
    for i in range(1, len(out)):
        a, b = out[i - 1], out[i]
        if a.kind == b.kind == "text" and a.src == b.src and b.page == a.page + 1 and not re.search(r"[.!?:;]$", a.text) and b.text[:1].islower():
            b.text = a.text + " " + b.text
            a.text = ""
            merged += 1
    ex.segs = [s for s in out if s.text.strip() or s.kind == "table"]
    return {"supprimés": sum(removed.values()), "détail": dict(removed), "paragraphes recollés": merged}


def _keywords(chunks: list[dict]) -> list[list[str]]:
    surf: dict[str, str] = {}
    per: list[Counter] = []
    df: Counter = Counter()
    for c in chunks:
        cnt: Counter = Counter()
        for w in re.findall(r"[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{3,}", c["text"]):
            f = fold(w)
            if f in STOP:
                continue
            st = stem(f)
            surf.setdefault(st, w.lower())
            cnt[st] += 1
        per.append(cnt)
        df.update(cnt.keys())
    n = max(1, len(chunks))
    out = []
    for cnt in per:
        sc = {t: v * math.log(1 + n / df[t]) for t, v in cnt.items()}
        out.append([surf[t] for t, _ in sorted(sc.items(), key=lambda kv: -kv[1])[:5]])
    return out


def process_document(doc_id: str) -> None:
    with SessionLocal() as db:
        doc = db.get(Document, doc_id)
        if not doc:
            return
        try:
            _process(db, doc)
        except Exception as e:  # never leave a document stuck in 'processing'
            log.exception("ingest crashed for %s", doc_id)
            db.rollback()
            doc = db.get(Document, doc_id)
            doc.status, doc.error = "failed", "Erreur interne pendant le traitement : " + type(e).__name__
            db.commit()
        else:
            if doc.status == "indexed":
                from .. import embeddings

                embeddings.index_document_embeddings(doc_id)  # best effort, no key => no-op


def _process(db: Session, doc: Document) -> None:
    t_all = time.perf_counter()
    doc.status, doc.error = "processing", ""
    run = _Run(db, doc)
    data = storage.load(doc.stored_path)

    # 1 reception ---------------------------------------------------------------
    run.start("reception")
    t0 = time.perf_counter()
    doc.sha256 = hashlib.sha256(data).hexdigest()
    dup = db.scalar(select(Document).where(Document.tenant_id == doc.tenant_id, Document.sha256 == doc.sha256, Document.id != doc.id, Document.status == "indexed"))
    run.done("reception", (time.perf_counter() - t0) * 1000, {"octets": len(data), "empreinte": doc.sha256[:12], "doublon": bool(dup)})
    if dup:
        run.stage("reception")["notes"] = [f"Identique à « {dup.filename} »"]
        run.fail("reception", f"Ce document est déjà dans la mémoire (« {dup.filename} »).")
        doc.status, doc.error = "failed", f"Ce document est déjà dans la mémoire (« {dup.filename} »)."
        db.commit()
        return

    # 2 detection -----------------------------------------------------------------
    run.start("detection")
    t0 = time.perf_counter()
    try:
        fmt = sniff(doc.filename, data)
    except IngestError as e:
        run.done("detection", (time.perf_counter() - t0) * 1000, {}, [str(e)], "failed")
        return _fail(db, doc, run, str(e))
    doc.kind = fmt
    run.done("detection", (time.perf_counter() - t0) * 1000, {"format": FORMAT_LABELS.get(fmt, fmt), "extension annoncée": doc.filename.rsplit(".", 1)[-1].lower() if "." in doc.filename else ""})

    # 3-5 extraction (texte / images / tables share one pass; timings are measured separately) ----
    for k in ("texte", "images", "tables"):
        run.start(k)
    ctx = Ctx(ocr_enabled=get_settings().ocr_enabled)
    try:
        ex = extract(doc.filename, data, ctx, fmt=fmt)
    except (IngestError, ocr.OCRUnavailable) as e:
        for k in ("texte", "images", "tables"):
            run.stage(k)["status"] = "failed" if k == "texte" else "skipped"
        return _fail(db, doc, run, str(e))
    native = [s for s in ex.segs if s.src == "native" and s.kind != "table"]
    tabs = [s for s in ex.segs if s.kind == "table"]
    langsample = " ".join(s.text for s in ex.segs[:200])[:20000]
    doc.pages, doc.paginated, doc.page_label = max(1, ex.pages), ex.paginated, ex.page_label
    doc.language = guess_language(langsample)
    if ex.title:
        doc.title = ex.title[:250]
    det = run.stage("detection")
    det["metrics"].update({"pages": doc.pages, "langue": {"fr": "français", "en": "anglais"}.get(doc.language, "indéterminée")})
    det["notes"] = list(ex.notes)
    run.done("texte", ctx.t["texte"] * 1000, {"blocs": len(native), "titres": sum(1 for s in native if s.kind == "heading"), "caractères": sum(len(s.text) for s in native)}, status="done" if native else "skipped")
    ocr_segs = [s for s in ex.segs if s.src == "ocr"]
    conf = round(sum(ex.ocr_conf) / len(ex.ocr_conf), 1) if ex.ocr_conf else None
    if ex.images_found or ex.ocr_pages:
        m = {"images détectées": ex.images_found, "pages lues par OCR": ex.ocr_pages, "mots reconnus": ex.ocr_words, "moteur": ocr.version() if ocr.available() else "indisponible"}
        if conf is not None:
            m["confiance moyenne"] = f"{conf} %"
        run.done("images", ctx.t["images"] * 1000, m, [n for n in ex.notes if "OCR" in n])
    else:
        run.done("images", 0, {}, ["Aucune image à lire dans ce document"], "skipped")
    if tabs:
        run.done("tables", ctx.t["tables"] * 1000, {"tableaux": len(tabs), "lignes": sum(s.text.count("\n") + 1 for s in tabs)})
    else:
        run.done("tables", 0, {}, ["Aucun tableau détecté"], "skipped")

    # 6 nettoyage -------------------------------------------------------------------
    run.start("nettoyage")
    t0 = time.perf_counter()
    cleaned = clean_segs(ex)
    run.done("nettoyage", (time.perf_counter() - t0) * 1000, {k: v for k, v in cleaned.items() if k != "détail"}, [f"{n} {k}" for k, n in cleaned["détail"].items()])

    # 7 decoupage ---------------------------------------------------------------------
    run.start("decoupage")
    t0 = time.perf_counter()
    chunks = build_chunks(ex.segs)
    # identical chunks inside one document are noise
    seen, uniq = set(), []
    for c in chunks:
        k = re.sub(r"\W+", "", c["text"].lower())
        if k not in seen:
            seen.add(k)
            uniq.append(c)
    dropped = len(chunks) - len(uniq)
    chunks = uniq
    if not chunks:
        run.stage("decoupage")["status"] = "failed"
        return _fail(db, doc, run, "Aucun extrait exploitable n'a pu être construit.")
    doc.stats = {"headings": sorted({c["heading"] for c in chunks if c["heading"]})[:12]}
    run.done("decoupage", (time.perf_counter() - t0) * 1000, {"extraits": len(chunks), "taille moyenne": f"{sum(len(c['text']) for c in chunks) // len(chunks)} car.", "sous un titre": sum(1 for c in chunks if c["heading"]), "doublons ignorés": dropped})

    # 8 faits ------------------------------------------------------------------------
    run.start("faits")
    t0 = time.perf_counter()
    kws = _keywords(chunks)
    facts_by_chunk = [extract_facts(c["text"]) for c in chunks]
    kinds = Counter(f.kind for fs in facts_by_chunk for f in fs)
    tagc: Counter = Counter()
    for k in kws:
        tagc.update(k)
    doc.tags = [t for t, _ in tagc.most_common(8)]
    run.done("faits", (time.perf_counter() - t0) * 1000, {"faits": sum(kinds.values()), **{KINDS[k]: n for k, n in kinds.items()}, "mots-clés": len({w for k in kws for w in k})})

    # 9 indexation ---------------------------------------------------------------------
    run.start("indexation")
    t0 = time.perf_counter()
    idx = Index([{"id": str(i), "document_id": doc.id, "filename": doc.filename, "page": c["page"], "heading": c["heading"], "text": c["text"]} for i, c in enumerate(chunks)])
    run.done("indexation", (time.perf_counter() - t0) * 1000, {"termes uniques": len(idx.df), "mots indexés": int(sum(len(d) for d in idx.docs)), "longueur moyenne": f"{idx.avg:.0f} termes"})

    # 10 base ----------------------------------------------------------------------------
    run.start("base")
    t0 = time.perf_counter()
    db.query(Fact).filter(Fact.document_id == doc.id).delete()
    db.query(Chunk).filter(Chunk.document_id == doc.id).delete()
    layout: list[dict] = []
    n_facts = 0
    rows = []
    for i, c in enumerate(chunks):
        confs = c["confs"]
        row = Chunk(
            tenant_id=doc.tenant_id, document_id=doc.id, page=c["page"], position=i, heading=c["heading"], kind=c["kind"], text=c["text"],
            words=len(c["text"].split()), confidence=round(sum(confs) / len(confs), 1) if confs else None, keywords=kws[i], rects=c["rects"][:16],
        )
        db.add(row)
        rows.append(row)
        for s in c.get("segs", []):
            if s.bbox and len(layout) < 2500:
                layout.append({"p": s.page, "r": [round(x, 3) for x in s.bbox], "k": "table" if s.kind == "table" else "ocr" if s.src == "ocr" else "text", "c": i})
    db.flush()
    for row, fs in zip(rows, facts_by_chunk):
        for f in fs[:25]:
            db.add(Fact(tenant_id=doc.tenant_id, document_id=doc.id, chunk_id=row.id, kind=f.kind, value=f.value[:200], raw=f.raw[:200], label=f.label[:400], page=row.page))
            n_facts += 1
    doc.layout = layout
    doc.chunk_count = len(rows)
    run.done("base", (time.perf_counter() - t0) * 1000, {"extraits écrits": len(rows), "faits écrits": n_facts, "régions de page": len(layout)})

    # 11 memoire ---------------------------------------------------------------------------
    run.start("memoire")
    t0 = time.perf_counter()
    db.flush()
    tot_chunks = db.query(Chunk).filter(Chunk.tenant_id == doc.tenant_id, Chunk.enabled.is_(True)).count()
    tot_docs = db.query(Document).filter(Document.tenant_id == doc.tenant_id, Document.status == "indexed").count() + 1
    tot_facts = db.query(Fact).filter(Fact.tenant_id == doc.tenant_id).count()
    first = rows[0].text[:90] if rows else ""
    run.done("memoire", (time.perf_counter() - t0) * 1000, {"mémoire de l'agent": f"{tot_docs} documents · {tot_chunks} extraits · {tot_facts} faits", "sujets connus": len(doc.stats.get("headings", []))}, [f"Exemple : « {first}… »"] if first else [])
    doc.stats = {
        **doc.stats,
        "formats": FORMAT_LABELS.get(fmt, fmt), "ocr_pages": ex.ocr_pages, "ocr_words": ex.ocr_words, "ocr_conf": conf, "images": ex.images_found,
        "tables": len(tabs), "facts": n_facts, "words": sum(len(c["text"].split()) for c in chunks), "terms": len(idx.df), "total_ms": int((time.perf_counter() - t_all) * 1000),
        "low_conf_chunks": sum(1 for r in rows if r.confidence is not None and r.confidence < 70), "notes": ex.notes[:6], "attachments": ex.attachments[:10],
    }
    doc.status, doc.processed_at = "indexed", _now()
    db.commit()
    invalidate_cached_index(doc.tenant_id)


def _fail(db: Session, doc: Document, run: _Run, msg: str) -> None:
    for st in run.p:
        if st["status"] == "running":
            st["status"] = "failed"
            st["notes"] = [msg]
        elif st["status"] == "pending":
            st["status"] = "skipped"
    run._save()
    doc.status, doc.error = "failed", msg
    db.commit()
    invalidate_cached_index(doc.tenant_id)
