"""Structured facts mined from chunks: prices, hours, contacts, durations... (the agent's 'known facts')."""
import re
from dataclasses import dataclass

from .textutil import sentences

CUR = r"(?:F\s?CFA|FCFA|XOF|CFA|francs?|€|EUR|euros?|\$|USD|F\b)"
PRICE = re.compile(rf"(?<![\w.])(\d{{1,3}}(?:[ .]\d{{3}})+|\d+)(?:[.,](\d{{1,2}}))?\s*{CUR}", re.I)
TIME_RANGE = re.compile(r"(\d{1,2})\s*(?:h|:)\s*(\d{2})?\s*(?:à|a|-|–|—|jusqu'à)\s*(\d{1,2})\s*(?:h|:)\s*(\d{2})?", re.I)
DAYS = "lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche"
DAY_RANGE = re.compile(rf"\b({DAYS})\b\s*(?:au|à|-|–)\s*\b({DAYS})\b", re.I)
PHONE = re.compile(r"(?<![\d.,])(\+?\d{2,3}[\s.\-]?(?:\d[\s.\-]?){7,11}\d)(?![\d])")
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
URL = re.compile(r"https?://[^\s)>\]\"']+|www\.[^\s)>\]\"']+", re.I)
DURATION = re.compile(r"(\d+)\s*(?:à|-|–|et)?\s*(\d+)?\s*(jours?(?:\s+ouvr[ée]s?)?|heures?|semaines?|mois|minutes?|ans?)\b", re.I)
PERCENT = re.compile(r"(\d+(?:[.,]\d+)?)\s*%")
DATE = re.compile(r"\b(\d{1,2}/\d{1,2}/\d{2,4}|\d{1,2}\s+(?:janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre)\s+\d{4})\b", re.I)

KINDS = {"prix": "Prix", "horaire": "Horaires", "telephone": "Téléphone", "email": "E-mail", "url": "Site web", "duree": "Délais & durées", "pourcentage": "Pourcentages", "date": "Dates"}


@dataclass
class Fact:
    kind: str
    value: str
    raw: str
    label: str  # the sentence the fact comes from, trimmed


def _ctx(sent: str, start: int, end: int) -> str:
    s = sent.strip()
    return s if len(s) <= 170 else s[max(0, start - 70) : end + 70].strip(" ,;:")


def extract_facts(text: str) -> list[Fact]:
    out: list[Fact] = []
    seen: set[tuple] = set()

    def add(kind, value, raw, sent, m):
        key = (kind, value, sent[:60])
        if key not in seen:
            seen.add(key)
            out.append(Fact(kind, value, raw, _ctx(sent, m.start(), m.end())))

    for sent in sentences(text) or [text]:
        for m in PRICE.finditer(sent):
            n = int(re.sub(r"\D", "", m.group(1)))
            if n:
                add("prix", f"{n:,}".replace(",", " ") + " FCFA" if re.search(r"cfa|xof|franc|\bF\b", m.group(0), re.I) else m.group(0).strip(), m.group(0).strip(), sent, m)
        for m in TIME_RANGE.finditer(sent):
            a, b = int(m.group(1)), int(m.group(3))
            if 0 <= a <= 24 and 0 <= b <= 24 and a != b:
                add("horaire", f"{a} h{m.group(2) or ''} – {b} h{m.group(4) or ''}", m.group(0), sent, m)
        for m in DAY_RANGE.finditer(sent):
            add("horaire", f"{m.group(1).lower()} → {m.group(2).lower()}", m.group(0), sent, m)
        for m in EMAIL.finditer(sent):
            add("email", m.group(0).lower().rstrip(".,;"), m.group(0), sent, m)
        for m in URL.finditer(sent):
            add("url", m.group(0).rstrip(".,;"), m.group(0), sent, m)
        price_spans = [m.span() for m in PRICE.finditer(sent)]
        for m in PHONE.finditer(sent):
            digits = re.sub(r"\D", "", m.group(1))
            if 8 <= len(digits) <= 13 and not any(x <= m.start() < y for x, y in price_spans):
                add("telephone", m.group(1).strip(), m.group(1), sent, m)
        for m in DURATION.finditer(sent):
            lo, hi, unit = m.group(1), m.group(2), m.group(3).lower()
            add("duree", f"{lo}{'–' + hi if hi else ''} {unit}", m.group(0), sent, m)
        for m in PERCENT.finditer(sent):
            add("pourcentage", f"{m.group(1)} %", m.group(0), sent, m)
        for m in DATE.finditer(sent):
            add("date", m.group(1), m.group(0), sent, m)
    return out
