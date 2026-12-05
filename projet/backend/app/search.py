"""Tenant-scoped lexical retrieval (BM25 + concept coverage). Pure Python, French-aware.

Why not just BM25 score? A BM25 score has no natural "I don't know" threshold. We also compute
*coverage*: the idf-weighted share of the question's meaningful terms found in the best excerpt.
Terms the corpus has never seen count in full against it, so "photo produit" on a corpus about
video campaigns scores low and the agent declines instead of improvising.
"""
import math
import re
import threading
import unicodedata
from dataclasses import dataclass, field

# In-memory index cache: rebuilding BM25 (tokenising every chunk + loading vectors) on each WS call
# or search was the hot path, especially on slow CPUs. A cheap aggregate fingerprint detects bulk
# changes; invalidate_cached_index() is called explicitly at every mutation point (ingest done,
# chunk edited/enabled, document deleted) so same-length edits can't serve a stale index.
_index_cache: dict[str, tuple[tuple, "Index"]] = {}
_cache_lock = threading.Lock()


def invalidate_cached_index(tenant_id: str) -> None:
    with _cache_lock:
        _index_cache.pop(tenant_id, None)


def get_cached_index(tenant_id: str, fingerprint: tuple, builder) -> "Index":
    with _cache_lock:
        cached = _index_cache.get(tenant_id)
        if cached and cached[0] == fingerprint:
            return cached[1]
    idx = builder()
    with _cache_lock:
        if len(_index_cache) > 32:
            _index_cache.clear()
        _index_cache[tenant_id] = (fingerprint, idx)
    return idx

STOP = set(
    """a au aux avec ce ces cet cette ceci cela ca c d de des du elle elles en est et etes etre sont suis
    il ils je j l la le les leur leurs lui m ma me mes moi mon ne ni nos notre nous on ou par pas pour qu
    que quel quelle quels quelles qui quoi s sa se ses si son sur t ta te tes toi ton tu un une vos votre
    vous y bonjour bonsoir salut allo svp merci oui non voudrais veux voulez souhaite souhaiterais aimerais
    aimerai savoir jusqu jusque depuis avant apres entre dans sans sous vers pendant selon environ quelques pouvez pouvoir peut peux puis faire faites fait font avez avoir ai as avons ont dire
    dites donner donnez proposez proposer propose concernant sujet question renseignement renseignements
    information informations infos info demande besoin chez plus tres bien alors aussi donc mais comment
    quand fois autre autres tout tous toute toutes ici la voila gerer faut""".split()
)

# Concept groups: any member of a group satisfies a query term from that group.
GROUPS = [
    {"tarif", "prix", "cout", "coute", "coût", "montant", "combien", "fcfa", "budget", "facture", "forfait", "tarifaire"},
    {"horaire", "heure", "ouverture", "ouvert", "ferme", "fermeture"},
    {"delai", "duree", "livraison", "livre", "jour", "semaine", "temps", "longtemps"},
    {"video", "film", "spot", "videaste"},
    {"adresse", "localisation", "situe", "lieu", "bureau", "agence", "local"},
    {"rendez", "rdv", "rencontre", "rencontrer"},
    {"paiement", "payer", "regler", "reglement", "acompte", "virement", "momo", "mobile", "money"},
    {"annuler", "annulation", "rembourser", "remboursement", "retractation"},
    {"service", "prestation", "catalogue", "metier", "activite", "propose", "proposez", "proposition"},
]
_GROUP_OF: dict[str, int] = {}
for _i, _g in enumerate(GROUPS):
    for _w in _g:
        _GROUP_OF[_w] = _i


def fold(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")


def stem(w: str) -> str:
    if len(w) > 4 and w.endswith(("s", "x")):
        w = w[:-1]
    if len(w) >= 7 and w.endswith("ent") and not w.endswith(("ment", "ement")):
        w = w[:-3]  # "coutent" -> "cout" (3rd person plural verbs); nouns in -ment keep their ending
    if len(w) > 5 and w.endswith("e"):
        w = w[:-1]
    return w


def tokens(text: str, keep_stop: bool = False) -> list[str]:
    out = []
    for w in re.findall(r"[a-z0-9]+", fold(text)):
        if not keep_stop and (w in STOP or len(w) < 2 and not w.isdigit()):
            continue
        out.append(stem(w))
    return out


def _alts(term: str) -> set[str]:
    g = _GROUP_OF.get(term)
    return {stem(w) for w in GROUPS[g]} | {term} if g is not None else {term}


def concepts(query: str) -> dict[str, set[str]]:
    """Meaningful query terms; terms from the same concept group collapse into one concept."""
    out: dict[str, set[str]] = {}
    for t in tokens(query):
        if len(t) >= 6 and t.endswith("ez") and t not in _GROUP_OF:
            continue  # "vous travaillez", "livrez-vous": generic 2nd-person verbs, not a topic
        g = _GROUP_OF.get(t)
        out.setdefault(f"g{g}" if g is not None else t, _alts(t))
    return out


@dataclass
class Hit:
    chunk_id: str
    document_id: str
    filename: str
    page: int
    heading: str
    text: str
    bm25: float
    coverage: float
    matched: list[str] = field(default_factory=list)


@dataclass
class Retrieval:
    hits: list[Hit]
    confidence: float  # coverage of best hit, 0..1
    query_terms: list[str]
    unknown_terms: list[str]


class Index:
    """Built once per call/session from a tenant's chunk rows (dicts with the Chunk fields).
    If `vectors` (chunk_id -> embedding) and a `query_vec` are provided, BM25 top candidates are
    reranked with cosine similarity (hybrid retrieval)."""

    def __init__(self, rows: list[dict], vectors: dict[str, list[float]] | None = None):
        self.rows = rows
        self.vectors = vectors or {}
        self.docs = []
        df: dict[str, int] = {}
        for r in rows:
            toks = tokens((r.get("heading") or "") + " " + r["text"])
            self.docs.append(toks)
            for t in set(toks):
                df[t] = df.get(t, 0) + 1
        self.n = len(rows)
        self.df = df
        self.avg = (sum(len(d) for d in self.docs) / self.n) if self.n else 1
        self.max_idf = math.log(1 + (self.n + 0.5) / 0.5)

    def idf(self, t: str) -> float:
        d = self.df.get(t, 0)
        return math.log(1 + (self.n - d + 0.5) / (d + 0.5))

    def _in_doc(self, alt_set: set[str], toks_set: set[str], toks: list[str]) -> str | None:
        for a in alt_set:
            if a in toks_set:
                return a
        for a in alt_set:  # prefix rule: "tarif" ~ "tarifaire", "photo" ~ "photographie"
            if len(a) >= 5 and any(t.startswith(a) for t in toks_set):
                return a
        return None

    def search(self, query: str, k: int = 4, query_vec: list[float] | None = None) -> Retrieval:
        q_alts = concepts(query)
        qterms = list(q_alts)
        if not self.n or not qterms:
            return Retrieval([], 0.0, qterms, qterms)
        # idf of a query term = best idf among its alternatives present in corpus; unseen => max
        q_idf, unknown = {}, []
        for t, alts in q_alts.items():
            seen = [self.idf(a) for a in alts if a in self.df]
            if not seen:
                seen = [self.idf(a) for a in alts if len(a) >= 5 and any(v.startswith(a) for v in self.df)]
            if seen:
                q_idf[t] = max(seen)
            else:
                q_idf[t] = self.max_idf
                unknown.append(t)
        denom = sum(q_idf.values()) or 1.0
        scored = []
        for r, toks in zip(self.rows, self.docs):
            ts = set(toks)
            dl = len(toks) or 1
            bm, cov, matched = 0.0, 0.0, []
            for t in qterms:
                hit = self._in_doc(q_alts[t], ts, toks)
                if not hit:
                    continue
                tf = toks.count(hit) or max(1, sum(1 for x in toks if x.startswith(hit)))
                bm += q_idf[t] * (tf * 2.4) / (tf + 1.4 * (0.25 + 0.75 * dl / self.avg))
                cov += q_idf[t]
                matched.append(t)
            if matched:
                scored.append((bm, cov / denom, r, matched))
        scored.sort(key=lambda x: (x[0], x[1]), reverse=True)
        if query_vec and self.vectors:
            from .embeddings import cosine

            cands = scored[:20]
            reranked = []
            for b, c, r, m in cands:
                v = self.vectors.get(r["id"])
                cos = cosine(query_vec, v) if v else 0.0
                bm_n = b / (1 + b)  # squash to 0..1 so it can be mixed with cosine
                reranked.append((0.6 * bm_n + 0.4 * cos, c, r, m))
            reranked.sort(key=lambda x: (x[0], x[1]), reverse=True)
            scored = [(x[0], x[1], x[2], x[3]) for x in reranked] + scored[20:]
        hits = [
            Hit(r["id"], r["document_id"], r.get("filename", ""), r["page"], r.get("heading", ""), r["text"], round(b, 3), round(c, 3), m)
            for b, c, r, m in scored[:k]
        ]
        # Confidence = coverage of the best single hit, OR the union of concepts matched across the
        # top hits: a multi-topic question ("tarifs et délais") is legitimately spread over several
        # excerpts, so ranking the best hit alone would wrongly look like "no data".
        conf = max((h.coverage for h in hits), default=0.0)
        combined: set[str] = set()
        for h in hits[:4]:
            combined.update(h.matched)
        if combined:
            conf = max(conf, sum(q_idf[t] for t in combined) / denom)
        return Retrieval(hits, round(min(conf, 1.0), 3), qterms, unknown)
