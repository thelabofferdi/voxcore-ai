"""OCR with Tesseract (fra+eng): preprocessing, auto-rotation, per-paragraph boxes and confidence."""
import io
import os
import re
import shutil
import subprocess
from dataclasses import dataclass

from PIL import Image, ImageOps

LANGS = "fra+eng"
# Tesseract's OpenMP threads fight each other when several OCR jobs run at once (50 s instead of 2 s on a laptop-sized photo): one thread per process.
ENV = {**os.environ, "OMP_THREAD_LIMIT": "1"}
MIN_WIDTH, MAX_SIDE = 1600, 5000


class OCRUnavailable(RuntimeError):
    pass


class OCRTimeout(RuntimeError):
    pass


@dataclass
class OCRBlock:
    text: str
    box: tuple[float, float, float, float]  # normalised x0,y0,x1,y1 in the image
    conf: float
    words: int


def available() -> bool:
    return shutil.which("tesseract") is not None


def version() -> str:
    try:
        return subprocess.run(["tesseract", "--version"], capture_output=True, text=True, timeout=5).stdout.splitlines()[0]
    except Exception:
        return "indisponible"


def preprocess(img: Image.Image) -> Image.Image:
    img = ImageOps.exif_transpose(img)
    if img.mode in ("RGBA", "LA", "P"):
        bg = Image.new("RGB", img.size, "white")
        bg.paste(img.convert("RGBA"), mask=img.convert("RGBA").split()[-1])
        img = bg
    img = img.convert("L")
    w, h = img.size
    if w < MIN_WIDTH:  # tesseract reads best around 300 dpi
        k = MIN_WIDTH / w
        img = img.resize((int(w * k), int(h * k)), Image.LANCZOS)
    elif max(w, h) > MAX_SIDE:
        k = MAX_SIDE / max(w, h)
        img = img.resize((int(w * k), int(h * k)), Image.LANCZOS)
    return ImageOps.autocontrast(img, cutoff=1)


def _run(img: Image.Image, psm: int = 3, timeout: int = 90) -> str:
    buf = io.BytesIO()
    img.save(buf, "PNG")
    try:
        p = subprocess.run(["tesseract", "stdin", "stdout", "-l", LANGS, "--psm", str(psm), "tsv"], input=buf.getvalue(), capture_output=True, timeout=timeout, env=ENV)
    except subprocess.TimeoutExpired as e:
        raise OCRTimeout(f"La lecture OCR a dépassé {timeout} s") from e
    if p.returncode != 0:
        raise RuntimeError(p.stderr.decode(errors="replace")[:200])
    return p.stdout.decode("utf-8", errors="replace")


def _osd_rotation(img: Image.Image) -> int:
    buf = io.BytesIO()
    img.save(buf, "PNG")
    try:
        p = subprocess.run(["tesseract", "stdin", "stdout", "--psm", "0"], input=buf.getvalue(), capture_output=True, timeout=30, env=ENV)
        m = re.search(r"Rotate:\s*(\d+)", p.stdout.decode(errors="replace"))
        return int(m.group(1)) if m else 0
    except Exception:
        return 0


def _parse(tsv: str, W: int, H: int) -> list[OCRBlock]:
    paras: dict[tuple, list] = {}
    for ln in tsv.splitlines()[1:]:
        c = ln.split("\t")
        if len(c) < 12 or c[0] != "5":
            continue
        try:
            conf = float(c[10])
        except ValueError:
            continue
        txt = c[11].strip()
        if not txt or conf < 0:
            continue
        key = (c[2], c[3])  # block, paragraph
        paras.setdefault(key, []).append((int(c[4]), int(c[6]), int(c[7]), int(c[8]), int(c[9]), conf, txt))
    out = []
    for words in paras.values():
        lines: dict[int, list] = {}
        for w in words:
            lines.setdefault(w[0], []).append(w)
        text = "\n".join(" ".join(x[6] for x in sorted(ws, key=lambda x: x[1])) for _, ws in sorted(lines.items()))
        x0 = min(w[1] for w in words); y0 = min(w[2] for w in words)
        x1 = max(w[1] + w[3] for w in words); y1 = max(w[2] + w[4] for w in words)
        conf = sum(w[5] for w in words) / len(words)
        out.append(OCRBlock(text, (x0 / W, y0 / H, x1 / W, y1 / H), round(conf, 1), len(words)))
    out.sort(key=lambda b: (round(b.box[1], 2), b.box[0]))
    return out


def ocr_image(img: Image.Image) -> list[OCRBlock]:
    if not available():
        raise OCRUnavailable("Tesseract n'est pas installé sur ce serveur")
    base = preprocess(img)
    blocks = _parse(_run(base), *base.size)
    mean = sum(b.conf * b.words for b in blocks) / max(1, sum(b.words for b in blocks))
    if mean < 55 and base.size[0] * base.size[1] > 250_000:  # maybe sideways / upside-down
        rot = _osd_rotation(base)
        if rot:
            rotated = base.rotate(-rot, expand=True)
            alt = _parse(_run(rotated), *rotated.size)
            alt_mean = sum(b.conf * b.words for b in alt) / max(1, sum(b.words for b in alt))
            if alt_mean > mean + 10:
                return alt  # boxes refer to the rotated image; acceptable for text, approximate for highlights
    return blocks
