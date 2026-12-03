"""Format extractors: every input becomes an ordered list of Seg(page, kind, text, bbox) plus extraction notes.

Supported: PDF (native text, layout headings, tables, scanned pages and embedded pictures via OCR), images
(PNG/JPG/WEBP/TIFF/BMP/GIF/HEIC via OCR), DOCX, XLSX/XLSM, PPTX, ODT/ODS/ODP, HTML, CSV/TSV, JSON, XML, RTF, EML,
TXT/MD. Formats are detected from the file's bytes, not its extension.
"""
import csv
import email
import email.policy
import io
import json
import re
import time
import zipfile
from contextlib import contextmanager
from dataclasses import dataclass, field
from statistics import median
from xml.etree import ElementTree as ET

from PIL import Image, ImageSequence

from . import ocr
from .textutil import alnum_ratio, clean, decode_bytes, fmt_num, join_lines

MAX_OCR_PAGES = 60
MAX_SHEET_ROWS = 5000
MAX_FRAMES = 30
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"


class IngestError(ValueError):
    pass


@dataclass
class Seg:
    page: int
    kind: str  # text | heading | table
    text: str
    bbox: tuple[float, float, float, float] | None = None
    level: int = 0
    src: str = "native"  # native | ocr
    conf: float | None = None


@dataclass
class Extracted:
    segs: list[Seg] = field(default_factory=list)
    pages: int = 1
    paginated: bool = False  # True when 'page' is a real page / slide / sheet / frame
    page_label: str = "page"
    images_found: int = 0
    ocr_pages: int = 0
    ocr_words: int = 0
    ocr_conf: list[float] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    title: str = ""
    attachments: list[str] = field(default_factory=list)


class Ctx:
    """Collects real per-phase timings so the pipeline view can show honest durations."""

    def __init__(self, ocr_enabled: bool = True):
        self.t: dict[str, float] = {"texte": 0.0, "images": 0.0, "tables": 0.0}
        self.ocr_enabled = ocr_enabled
        self.ocr_budget = MAX_OCR_PAGES

    @contextmanager
    def phase(self, name: str):
        t0 = time.perf_counter()
        try:
            yield
        finally:
            self.t[name] = self.t.get(name, 0.0) + time.perf_counter() - t0


# ------------------------------------------------------------------ sniffing
def sniff(filename: str, data: bytes) -> str:
    """Return a format key from magic bytes first, extension second."""
    h = data[:16]
    if h.startswith(b"%PDF"):
        return "pdf"
    if h.startswith(b"\x89PNG"):
        return "png"
    if h[:3] == b"\xff\xd8\xff":
        return "jpg"
    if h[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if h[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if h[:4] in (b"II*\x00", b"MM\x00*"):
        return "tiff"
    if h[:2] == b"BM":
        return "bmp"
    if data[4:8] == b"ftyp" and data[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"heim", b"hevc"):
        return "heic"
    if h[:4] == b"PK\x03\x04":
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                names = z.namelist()
                if "word/document.xml" in names:
                    return "docx"
                if any(n.startswith("xl/") for n in names):
                    return "xlsx"
                if any(n.startswith("ppt/") for n in names):
                    return "pptx"
                if "mimetype" in names:
                    mt = z.read("mimetype").decode(errors="ignore")
                    return {"application/vnd.oasis.opendocument.text": "odt", "application/vnd.oasis.opendocument.spreadsheet": "ods", "application/vnd.oasis.opendocument.presentation": "odp"}.get(mt, "zip")
        except zipfile.BadZipFile:
            raise IngestError("Archive corrompue.")
        return "zip"
    if h[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        raise IngestError("Ancien format Office (.doc, .xls, .ppt) non pris en charge : enregistrez-le en DOCX, XLSX ou PPTX.")
    if h[:5] == b"{\\rtf":
        return "rtf"
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    head = data[:2000].lstrip().lower()
    if ext in ("html", "htm", "xhtml") or head.startswith((b"<!doctype html", b"<html")):
        return "html"
    if ext == "eml" or head.startswith((b"from:", b"received:", b"return-path:", b"mime-version:", b"subject:", b"date:")) and b"\n" in head:
        return "eml"
    if ext == "json":
        return "json"
    if ext == "xml" or head.startswith(b"<?xml"):
        return "xml"
    if ext in ("csv", "tsv"):
        return ext
    if ext in ("md", "markdown"):
        return "md"
    if ext in ("txt", "text", "log", ""):
        return "txt"
    if b"\x00" in data[:4096]:
        raise IngestError(f"Format non reconnu (.{ext}). Formats acceptés : PDF, images, DOCX, XLSX, PPTX, ODT/ODS/ODP, HTML, CSV, JSON, XML, RTF, EML, TXT, MD, ZIP.")
    return "txt"


FORMAT_LABELS = {
    "pdf": "PDF", "png": "Image PNG", "jpg": "Image JPEG", "webp": "Image WebP", "gif": "Image GIF", "tiff": "Image TIFF", "bmp": "Image BMP", "heic": "Image HEIC",
    "docx": "Word", "xlsx": "Excel", "pptx": "PowerPoint", "odt": "OpenDocument texte", "ods": "OpenDocument tableur", "odp": "OpenDocument présentation",
    "html": "Page web", "csv": "CSV", "tsv": "TSV", "json": "JSON", "xml": "XML", "rtf": "RTF", "eml": "E-mail", "txt": "Texte", "md": "Markdown", "zip": "Archive ZIP",
}
IMAGE_FORMATS = {"png", "jpg", "webp", "gif", "tiff", "bmp", "heic"}


# ------------------------------------------------------------------ OCR glue
def _ocr_into(ex: Extracted, ctx: Ctx, img: Image.Image, page: int, rect: tuple[float, float, float, float] = (0, 0, 1, 1), kind_hint: str = "text") -> int:
    """OCR one picture and append its paragraphs as segments, boxes mapped into the page rect (normalised)."""
    if not ctx.ocr_enabled:
        ex.notes.append("OCR désactivé")
        return 0
    if ctx.ocr_budget <= 0:
        if not any("limité" in n for n in ex.notes):
            ex.notes.append(f"OCR limité aux {MAX_OCR_PAGES} premières images/pages")
        return 0
    ctx.ocr_budget -= 1
    try:
        with ctx.phase("images"):
            blocks = ocr.ocr_image(img)
    except ocr.OCRTimeout as e:
        ex.notes.append(f"OCR : page {page} ignorée ({e})")
        return 0
    x0, y0, x1, y1 = rect
    n = 0
    for b in blocks:
        txt = clean(b.text.replace("\n", " "))
        if len(txt) < 2 or alnum_ratio(txt) < 0.4 or b.conf < 25:
            continue
        bx0, by0, bx1, by1 = b.box
        box = (x0 + bx0 * (x1 - x0), y0 + by0 * (y1 - y0), x0 + bx1 * (x1 - x0), y0 + by1 * (y1 - y0))
        ex.segs.append(Seg(page, "text", txt, box, src="ocr", conf=b.conf))
        ex.ocr_words += b.words
        ex.ocr_conf.append(b.conf)
        n += 1
    ex.ocr_pages += 1
    return n


# ------------------------------------------------------------------ PDF
def extract_pdf(data: bytes, ctx: Ctx) -> Extracted:
    import pymupdf

    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as e:
        raise IngestError("PDF illisible ou corrompu.") from e
    if doc.needs_pass:
        raise IngestError("PDF protégé par mot de passe.")
    ex = Extracted(pages=len(doc), paginated=True)
    ex.title = (doc.metadata or {}).get("title") or ""
    raw: list[dict] = []
    for pno, page in enumerate(doc, start=1):
        W_, H_ = page.rect.width, page.rect.height
        norm = lambda r: (max(0, r[0] / W_), max(0, r[1] / H_), min(1, r[2] / W_), min(1, r[3] / H_))
        table_boxes: list[tuple] = []
        with ctx.phase("tables"):
            try:
                tabs = page.find_tables()
                for t in tabs.tables:
                    rows = t.extract()
                    if rows and len(rows) >= 2 and len(rows[0]) >= 2:
                        raw.append({"p": pno, "kind": "table", "rows": rows, "bbox": norm(t.bbox)})
                        table_boxes.append(t.bbox)
            except Exception:
                pass
        with ctx.phase("texte"):
            d = page.get_text("dict")
        chars = 0
        for b in d.get("blocks", []):
            if b.get("type") != 0:
                continue
            x0, y0, x1, y1 = b["bbox"]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            if any(t[0] <= cx <= t[2] and t[1] <= cy <= t[3] for t in table_boxes):
                continue
            lines, sizes, bold = [], [], 0
            for ln in b.get("lines", []):
                txt = "".join(s["text"] for s in ln["spans"])
                if txt.strip():
                    lines.append(txt)
                for s in ln["spans"]:
                    if s["text"].strip():
                        sizes += [s["size"]] * len(s["text"])
                        bold += len(s["text"]) if s["flags"] & 16 or "bold" in s["font"].lower() else 0
            text = join_lines(lines)
            if text:
                chars += len(text)
                raw.append({"p": pno, "kind": "text", "text": text, "bbox": norm(b["bbox"]), "size": median(sizes) if sizes else 0, "bold": bold / max(1, len(sizes)) > 0.6, "lines": len(lines)})
        # pictures: scanned page, or a large embedded picture (price list photographed, logo with text...)
        imgs = []
        try:
            for info in page.get_image_info():
                r = pymupdf.Rect(info["bbox"]) & page.rect
                if r.width * r.height >= 0.12 * W_ * H_:
                    imgs.append(r)
        except Exception:
            pass
        ex.images_found += len(imgs)
        full_scan = chars < 60 and (imgs or chars == 0)
        todo = [page.rect] if full_scan else imgs
        for r in todo:
            if not ctx.ocr_enabled or ctx.ocr_budget <= 0:
                _ocr_into(ex, ctx, Image.new("L", (1, 1)), pno)  # records the note
                break
            pix = page.get_pixmap(dpi=200, clip=r)
            img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
            before = len(ex.segs)
            _ocr_into(ex, ctx, img, pno, norm(tuple(r)))
            for s in ex.segs[before:]:
                raw.append({"p": pno, "kind": "ocrseg", "seg": s})
    # classify headings against the document's body font size
    sizes = [r["size"] for r in raw if r["kind"] == "text" and r["size"]]
    body = median(sizes) if sizes else 11
    for r in raw:
        if r["kind"] == "text":
            t, size = r["text"], r["size"]
            short = len(t) <= 90 and r["lines"] <= 2 and not t.rstrip().endswith((".", ";", ","))
            lvl = 1 if size >= body * 1.45 else 2 if size >= body * 1.2 else 3 if (size >= body * 1.05 or r["bold"]) and short else 0
            ex.segs.append(Seg(r["p"], "heading" if lvl and short else "text", t, r["bbox"], level=lvl if short else 0))
        elif r["kind"] == "table":
            ex.segs.extend(table_to_segs(r["rows"], r["p"], r["bbox"]))
        else:
            ex.segs.append(r["seg"])
    # reading order: keep the PDF's own order, except on pages mixing tables / OCR'd pictures with text (sort those by y)
    by_page: dict[int, list[Seg]] = {}
    for sg in ex.segs:
        by_page.setdefault(sg.page, []).append(sg)
    ex.segs = []
    for pno in sorted(by_page):
        lst = by_page[pno]
        if len({(x.kind == "table") or x.src == "ocr" for x in lst}) > 1:
            lst.sort(key=lambda x: (round(x.bbox[1], 2) if x.bbox else 0, x.bbox[0] if x.bbox else 0))
        ex.segs.extend(lst)
    if not ex.segs:
        raise IngestError("Aucun texte lisible dans ce PDF" + ("" if ctx.ocr_enabled else " (OCR désactivé)") + ".")
    return ex


# ------------------------------------------------------------------ tables -> self-describing sentences
def table_to_segs(rows: list[list], page: int, bbox=None, title: str = "") -> list[Seg]:
    rows = [[clean(str(c)) if c is not None else "" for c in r] for r in rows if any(c not in (None, "") for c in r)]
    if not rows:
        return []
    header, body = None, rows
    first = rows[0]
    if len(rows) > 1 and sum(1 for c in first if c) >= max(2, len(first) // 2) and not any(re.fullmatch(r"[\d\s.,]+", c) for c in first if c):
        header, body = first, rows[1:]
    segs: list[Seg] = []
    lines = []
    cur_re = re.compile(r"\s*\((F\s?CFA|FCFA|XOF|CFA|€|EUR|\$)\)\s*$", re.I)
    units = {}
    if header:  # "Prix (FCFA)" column: keep the unit with each value so prices become real facts
        for i, h in enumerate(header):
            m = cur_re.search(h or "")
            if m:
                units[i] = m.group(1).upper().replace(" ", "")
                header[i] = cur_re.sub("", h)
    for r in body:
        cells = [(header[i] if header and i < len(header) and header[i] else None, (c + " " + units[i]) if i in units and re.fullmatch(r"[\d\s.,]+", c) else c) for i, c in enumerate(r) if c]
        if not cells:
            continue
        if header:
            first_label, first_val = cells[0]
            rest = "; ".join(f"{h}: {v}" if h else v for h, v in cells[1:])
            lines.append(f"{first_val}" + (f" — {rest}" if rest else "") + ".")
        else:
            lines.append(" ; ".join(v for _, v in cells) + ".")
    if lines:
        segs.append(Seg(page, "table", "\n".join(lines), bbox))
    return segs


# ------------------------------------------------------------------ images
def extract_image(data: bytes, ctx: Ctx) -> Extracted:
    try:
        import pillow_heif

        pillow_heif.register_heif_opener()
    except Exception:
        pass
    try:
        im = Image.open(io.BytesIO(data))
        im.load()
    except Exception as e:
        raise IngestError("Image illisible ou format non pris en charge.") from e
    frames = [f.copy() for f in ImageSequence.Iterator(im)][:MAX_FRAMES]
    ex = Extracted(pages=len(frames), paginated=len(frames) > 1, page_label="image" if len(frames) > 1 else "page")
    ex.images_found = len(frames)
    if not ocr.available() and ctx.ocr_enabled:
        raise IngestError("L'OCR (Tesseract) n'est pas disponible sur ce serveur : impossible de lire une image.")
    for i, fr in enumerate(frames, start=1):
        _ocr_into(ex, ctx, fr, i)
    if not ex.segs:
        raise IngestError("Aucun texte lisible sur cette image (photo trop floue, trop sombre ou sans texte).")
    return ex


# ------------------------------------------------------------------ Office Open XML
def _ocr_media(ex: Extracted, ctx: Ctx, z: zipfile.ZipFile, prefix: str, page: int = 1):
    for n in z.namelist():
        if n.startswith(prefix) and n.lower().rsplit(".", 1)[-1] in ("png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp"):
            try:
                im = Image.open(io.BytesIO(z.read(n)))
                im.load()
            except Exception:
                continue
            ex.images_found += 1
            if im.width >= 300 and im.height >= 120 and ocr.available():
                _ocr_into(ex, ctx, im, page)


def extract_docx(data: bytes, ctx: Ctx) -> Extracted:
    ex = Extracted()
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
        root = ET.fromstring(z.read("word/document.xml"))
    except Exception as e:
        raise IngestError("Fichier DOCX illisible.") from e
    with ctx.phase("texte"):
        body = root.find(f"{W}body")
        for el in body if body is not None else []:
            if el.tag == f"{W}p":
                text = clean("".join(t.text or "" for t in el.iter() if t.tag in (f"{W}t",)))
                if not text:
                    continue
                st = el.find(f"{W}pPr/{W}pStyle")
                style = (st.get(f"{W}val") if st is not None else "") or ""
                mm = re.match(r"(?i)(?:heading|titre)\s*(\d)", style)
                lvl = int(mm.group(1)) if mm else 1 if re.fullmatch(r"(?i)title|titre", style) else 0
                ex.segs.append(Seg(1, "heading", text, level=min(lvl, 4)) if lvl else Seg(1, "text", text))
            elif el.tag == f"{W}tbl":
                with ctx.phase("tables"):
                    rows = [[clean("".join(t.text or "" for t in tc.iter(f"{W}t"))) for tc in tr.findall(f"{W}tc")] for tr in el.iter(f"{W}tr")]
                    ex.segs.extend(table_to_segs(rows, 1))
    _ocr_media(ex, ctx, z, "word/media/")
    if not ex.segs:
        raise IngestError("Aucun texte exploitable dans ce document Word.")
    return ex


def extract_xlsx(data: bytes, ctx: Ctx) -> Extracted:
    import openpyxl

    try:
        wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as e:
        raise IngestError("Classeur Excel illisible (ou protégé).") from e
    ex = Extracted(paginated=True, page_label="feuille")
    ex.pages = 0
    with ctx.phase("tables"):
        for si, ws in enumerate(wb.worksheets, start=1):
            rows = []
            for ri, row in enumerate(ws.iter_rows(values_only=True)):
                if ri >= MAX_SHEET_ROWS:
                    ex.notes.append(f"Feuille « {ws.title} » tronquée à {MAX_SHEET_ROWS} lignes")
                    break
                vals = []
                for v in row:
                    if v is None:
                        vals.append("")
                    elif hasattr(v, "strftime"):
                        vals.append(v.strftime("%d/%m/%Y"))
                    else:
                        vals.append(fmt_num(v) if isinstance(v, (int, float)) else clean(str(v)))
                if any(vals):
                    rows.append(vals)
            ex.pages = si
            if rows:
                ex.segs.append(Seg(si, "heading", ws.title, level=1))
                ex.segs.extend(table_to_segs(rows, si))
    if not ex.segs:
        raise IngestError("Classeur vide.")
    return ex


def extract_pptx(data: bytes, ctx: Ctx) -> Extracted:
    from pptx import Presentation
    from pptx.util import Emu  # noqa: F401

    try:
        prs = Presentation(io.BytesIO(data))
    except Exception as e:
        raise IngestError("Présentation PowerPoint illisible.") from e
    ex = Extracted(paginated=True, page_label="diapositive", pages=len(prs.slides))
    with ctx.phase("texte"):
        for i, slide in enumerate(prs.slides, start=1):
            title = slide.shapes.title.text_frame.text.strip() if slide.shapes.title is not None and slide.shapes.title.has_text_frame else ""
            if title:
                ex.segs.append(Seg(i, "heading", clean(title), level=1))
            for sh in slide.shapes:
                if sh.has_text_frame and sh is not slide.shapes.title:
                    t = clean(join_lines([p.text for p in sh.text_frame.paragraphs]))
                    if t:
                        ex.segs.append(Seg(i, "text", t))
                if getattr(sh, "has_table", False) and sh.has_table:
                    ex.segs.extend(table_to_segs([[c.text for c in r.cells] for r in sh.table.rows], i))
                if sh.shape_type == 13:  # picture
                    ex.images_found += 1
                    try:
                        im = Image.open(io.BytesIO(sh.image.blob))
                        if im.width >= 300 and im.height >= 120 and ocr.available():
                            _ocr_into(ex, ctx, im, i)
                    except Exception:
                        pass
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
                n = clean(slide.notes_slide.notes_text_frame.text)
                if n:
                    ex.segs.append(Seg(i, "text", "Notes : " + n))
    if not ex.segs:
        raise IngestError("Aucun texte dans cette présentation.")
    return ex


# ------------------------------------------------------------------ OpenDocument
def extract_odf(data: bytes, ctx: Ctx, kind: str) -> Extracted:
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
        root = ET.fromstring(z.read("content.xml"))
    except Exception as e:
        raise IngestError("Document OpenDocument illisible.") from e
    T = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}"
    TB = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
    ex = Extracted(paginated=kind in ("ods", "odp"), page_label={"ods": "feuille", "odp": "diapositive"}.get(kind, "page"))
    page = [1]

    def text_of(el):
        return clean("".join(el.itertext()))

    def walk(el):
        for c in el:
            if c.tag == f"{T}h":
                t = text_of(c)
                if t:
                    ex.segs.append(Seg(page[0], "heading", t, level=int(c.get(f"{T}outline-level", "1") or 1)))
            elif c.tag == f"{T}p":
                t = text_of(c)
                if t:
                    ex.segs.append(Seg(page[0], "text", t))
            elif c.tag == f"{TB}table":
                rows = []
                for tr in c.iter(f"{TB}table-row"):
                    cells = []
                    for tc in tr.findall(f"{TB}table-cell"):
                        rep = min(int(tc.get(f"{TB}number-columns-repeated", "1") or 1), 20)
                        cells += [text_of(tc)] * rep
                    if any(cells):
                        rows.append(cells)
                if kind == "ods":
                    ex.segs.append(Seg(page[0], "heading", c.get(f"{TB}name", f"Feuille {page[0]}"), level=1))
                ex.segs.extend(table_to_segs(rows, page[0]))
                if kind == "ods":
                    page[0] += 1
            else:
                if c.tag.endswith("}page") and kind == "odp":
                    page[0] += 1
                walk(c)

    with ctx.phase("texte"):
        body = root.find("{urn:oasis:names:tc:opendocument:xmlns:office:1.0}body")
        walk(body if body is not None else root)
    ex.pages = max(1, page[0] - (1 if kind == "ods" else 0))
    if not ex.segs:
        raise IngestError("Document vide.")
    return ex


# ------------------------------------------------------------------ web / text-like
def html_to_segs(html: str, ex: Extracted) -> None:
    from bs4 import BeautifulSoup

    soup = BeautifulSoup(html, "lxml")
    if soup.title and soup.title.string:
        ex.title = clean(soup.title.string)
    for t in soup(["script", "style", "noscript", "nav", "footer", "header", "aside", "form", "iframe", "svg", "template"]):
        t.decompose()
    root = soup.find("main") or soup.find("article") or soup.body or soup
    seen_tables = set()
    for el in root.descendants:
        if not getattr(el, "name", None):
            continue
        if el.name in ("h1", "h2", "h3", "h4", "h5", "h6"):
            t = clean(el.get_text(" "))
            if t:
                ex.segs.append(Seg(1, "heading", t, level=int(el.name[1])))
        elif el.name in ("p", "li", "blockquote", "figcaption", "dd", "dt", "pre"):
            if el.find_parent("table") is not None:
                continue
            t = clean(el.get_text(" "))
            if len(t) > 1:
                ex.segs.append(Seg(1, "text", t))
        elif el.name == "table" and id(el) not in seen_tables:
            seen_tables.add(id(el))
            rows = [[clean(c.get_text(" ")) for c in tr.find_all(["th", "td"])] for tr in el.find_all("tr")]
            ex.segs.extend(table_to_segs(rows, 1))
    if not ex.segs:
        t = clean(root.get_text("\n"))
        if t:
            ex.segs.append(Seg(1, "text", t))


def extract_html(data: bytes, ctx: Ctx) -> Extracted:
    ex = Extracted()
    with ctx.phase("texte"):
        html_to_segs(decode_bytes(data), ex)
    if not ex.segs:
        raise IngestError("Aucun texte dans cette page web.")
    return ex


def extract_text(data: bytes, ctx: Ctx, md: bool = False) -> Extracted:
    ex = Extracted()
    text = decode_bytes(data).replace("\r\n", "\n").replace("\r", "\n")
    with ctx.phase("texte"):
        paras = re.split(r"\n\s*\n", text)
        for p in paras:
            lines = [ln for ln in p.split("\n") if ln.strip()]
            if not lines:
                continue
            first = lines[0].strip()
            mh = re.match(r"^(#{1,6})\s+(.*)", first)
            if mh:
                ex.segs.append(Seg(1, "heading", clean(mh.group(2)), level=len(mh.group(1))))
                lines = lines[1:]
            elif len(lines) > 1 and len(first) <= 80 and not first.endswith((".", ":", ";", ",", "?", "!")) and sum(len(x) for x in lines[1:]) > 25:
                ex.segs.append(Seg(1, "heading", clean(first), level=2))  # "Title\nBody" style used in FAQs
                lines = lines[1:]
            elif len(lines) == 1 and len(first) <= 60 and not first.endswith((".", ":", ";", ",", "?", "!")) and first[:1].isupper() and len(first.split()) <= 8 and not re.search(r"\d{3}", first):
                ex.segs.append(Seg(1, "heading", clean(first), level=2))
                continue
            if lines:
                ex.segs.append(Seg(1, "text", clean(join_lines(lines))))
    if not ex.segs:
        raise IngestError("Fichier vide.")
    return ex


def extract_csv(data: bytes, ctx: Ctx, delim: str | None = None) -> Extracted:
    text = decode_bytes(data)
    try:
        d = delim or csv.Sniffer().sniff(text[:5000], delimiters=",;\t|").delimiter
    except csv.Error:
        d = ";" if text[:2000].count(";") > text[:2000].count(",") else ","
    ex = Extracted(paginated=False)
    with ctx.phase("tables"):
        rows = []
        for i, r in enumerate(csv.reader(io.StringIO(text), delimiter=d)):
            if i >= MAX_SHEET_ROWS:
                ex.notes.append(f"CSV tronqué à {MAX_SHEET_ROWS} lignes")
                break
            rows.append([clean(c) for c in r])
        ex.segs.extend(table_to_segs(rows, 1))
    if not ex.segs:
        raise IngestError("CSV vide.")
    return ex


def extract_json(data: bytes, ctx: Ctx) -> Extracted:
    try:
        obj = json.loads(decode_bytes(data))
    except json.JSONDecodeError as e:
        raise IngestError(f"JSON invalide : {e.msg} (ligne {e.lineno}).") from e
    ex = Extracted()
    lines: list[str] = []

    def walk(o, path=""):
        if isinstance(o, dict):
            for k, v in o.items():
                walk(v, f"{path} › {k}" if path else str(k))
        elif isinstance(o, list):
            if o and all(isinstance(x, dict) for x in o):
                rows = [list(o[0].keys())] + [[("" if x.get(k) is None else str(x.get(k))) for k in o[0].keys()] for x in o]
                ex.segs.append(Seg(1, "heading", path or "Données", level=2))
                ex.segs.extend(table_to_segs(rows, 1))
            else:
                for i, v in enumerate(o):
                    walk(v, f"{path}[{i}]")
        elif o is not None and str(o).strip():
            lines.append(f"{path} : {o}.")

    with ctx.phase("texte"):
        walk(obj)
        if lines:
            ex.segs.append(Seg(1, "text", "\n".join(lines)))
    if not ex.segs:
        raise IngestError("JSON sans contenu.")
    return ex


def extract_xml(data: bytes, ctx: Ctx) -> Extracted:
    try:
        root = ET.fromstring(data)
    except ET.ParseError as e:
        raise IngestError("XML invalide.") from e
    ex = Extracted()
    with ctx.phase("texte"):
        for el in root.iter():
            t = clean(el.text or "")
            if len(t) > 1:
                ex.segs.append(Seg(1, "text", f"{el.tag.split('}')[-1]} : {t}"))
    if not ex.segs:
        raise IngestError("XML sans texte.")
    return ex


def extract_rtf(data: bytes, ctx: Ctx) -> Extracted:
    s = data.decode("latin-1")
    s = re.sub(r"\{\\\*[^{}]*\}", "", s)
    s = re.sub(r"\\'([0-9a-fA-F]{2})", lambda m: bytes.fromhex(m.group(1)).decode("cp1252", "replace"), s)
    s = re.sub(r"\\u(-?\d+)\??", lambda m: chr(int(m.group(1)) % 65536), s)
    s = re.sub(r"\\par[d]?\b", "\n", s)
    s = re.sub(r"\\tab\b", " ", s)
    s = re.sub(r"\\[a-zA-Z]+-?\d* ?", "", s)
    s = re.sub(r"[{}]", "", s)
    return extract_text(s.encode("utf-8"), ctx)


def extract_eml(data: bytes, ctx: Ctx, depth: int = 0) -> Extracted:
    msg = email.message_from_bytes(data, policy=email.policy.default)
    ex = Extracted()
    ex.title = str(msg["subject"] or "")
    head = [f"Objet : {msg['subject']}" if msg["subject"] else "", f"De : {msg['from']}" if msg["from"] else "", f"Date : {msg['date']}" if msg["date"] else ""]
    with ctx.phase("texte"):
        if ex.title:
            ex.segs.append(Seg(1, "heading", ex.title, level=1))
        ex.segs.append(Seg(1, "text", " ; ".join(h for h in head if h)))
        body = msg.get_body(preferencelist=("plain", "html"))
        if body is not None:
            content = body.get_content()
            if body.get_content_type() == "text/html":
                html_to_segs(content, ex)
            else:
                ex.segs.extend(extract_text(content.encode(), ctx).segs)
    for att in msg.iter_attachments():
        name = att.get_filename() or "pièce jointe"
        ex.attachments.append(name)
        if depth < 1:
            try:
                sub = extract(name, att.get_content() if isinstance(att.get_content(), bytes) else att.get_content().encode(), ctx, depth + 1)
                ex.segs.append(Seg(1, "heading", f"Pièce jointe : {name}", level=2))
                ex.segs.extend(Seg(1, s.kind, s.text, None, s.level, s.src, s.conf) for s in sub.segs)
                ex.ocr_words += sub.ocr_words
                ex.ocr_pages += sub.ocr_pages
                ex.ocr_conf += sub.ocr_conf
            except IngestError as e:
                ex.notes.append(f"Pièce jointe « {name} » ignorée : {e}")
    return ex


# ------------------------------------------------------------------ dispatch
def extract(filename: str, data: bytes, ctx: Ctx, depth: int = 0, fmt: str | None = None) -> Extracted:
    fmt = fmt or sniff(filename, data)
    if fmt == "pdf":
        return extract_pdf(data, ctx)
    if fmt in IMAGE_FORMATS:
        return extract_image(data, ctx)
    if fmt == "docx":
        return extract_docx(data, ctx)
    if fmt == "xlsx":
        return extract_xlsx(data, ctx)
    if fmt == "pptx":
        return extract_pptx(data, ctx)
    if fmt in ("odt", "ods", "odp"):
        return extract_odf(data, ctx, fmt)
    if fmt == "html":
        return extract_html(data, ctx)
    if fmt == "csv":
        return extract_csv(data, ctx)
    if fmt == "tsv":
        return extract_csv(data, ctx, "\t")
    if fmt == "json":
        return extract_json(data, ctx)
    if fmt == "xml":
        return extract_xml(data, ctx)
    if fmt == "rtf":
        return extract_rtf(data, ctx)
    if fmt == "eml":
        return extract_eml(data, ctx, depth)
    if fmt in ("txt", "md"):
        return extract_text(data, ctx, md=fmt == "md")
    raise IngestError("Format non pris en charge.")
