"""Text normalisation helpers shared by every extractor."""
import re
import unicodedata

LIGATURES = {"ﬁ": "fi", "ﬂ": "fl", "ﬀ": "ff", "ﬃ": "ffi", "ﬄ": "ffl", "’": "'", "‘": "'", "“": '"', "”": '"', "\u00a0": " ", "\u202f": " ", "\u2009": " ", "\u200b": "", "\ufeff": "", "\u00ad": ""}
_LIG = re.compile("|".join(map(re.escape, LIGATURES)))
FR_STOP = {"le", "la", "les", "de", "des", "du", "un", "une", "et", "est", "que", "pour", "dans", "avec", "sur", "nous", "vous", "au", "aux", "ce", "ces", "par", "qui", "pas", "sont", "plus"}
EN_STOP = {"the", "and", "of", "to", "in", "is", "for", "with", "that", "this", "are", "on", "you", "we", "your", "our", "by", "from"}


def clean(s: str) -> str:
    s = unicodedata.normalize("NFC", s)
    s = _LIG.sub(lambda m: LIGATURES[m.group(0)], s)
    s = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", " ", s)
    s = re.sub(r"[ \t]+", " ", s)
    return s.strip()


def join_lines(lines: list[str]) -> str:
    """Join wrapped lines of one paragraph; repairs 'exem-\\nple' hyphenation."""
    out = ""
    for ln in lines:
        ln = ln.strip()
        if not ln:
            continue
        if out.endswith("-") and ln[:1].islower() and len(out) > 2 and out[-2].isalpha():
            out = out[:-1] + ln
        else:
            out = f"{out} {ln}" if out else ln
    return out


def alnum_ratio(s: str) -> float:
    s = s.strip()
    return sum(c.isalnum() for c in s) / len(s) if s else 0.0


def guess_language(text: str) -> str:
    words = re.findall(r"[a-zà-ÿ']+", text.lower()[:20000])
    fr = sum(w in FR_STOP for w in words)
    en = sum(w in EN_STOP for w in words)
    if fr + en < 5:
        return "?"
    return "fr" if fr >= en else "en"


def decode_bytes(data: bytes) -> str:
    """Excel/Windows exports in West Africa are often cp1252, not UTF-8."""
    for enc in ("utf-8-sig", "utf-16") if data[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig",):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            pass
    try:
        return data.decode("cp1252")
    except UnicodeDecodeError:
        return data.decode("latin-1", errors="replace")


def fmt_num(v) -> str:
    if isinstance(v, bool):
        return "oui" if v else "non"
    if isinstance(v, int):
        return f"{v:,}".replace(",", " ")
    if isinstance(v, float):
        if v == int(v):
            return f"{int(v):,}".replace(",", " ")
        return f"{v:,.2f}".replace(",", " ").replace(".", ",")
    return str(v)


def sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+(?=[A-ZÀ-Ý0-9«\"])", text) if s.strip()]
