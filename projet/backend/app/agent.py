"""Conversation engine for one call: intent routing, retrieval, guardrails, lead capture, handoff.

The engine is independent of the transport (WebSocket, SIP later) and of the DB: it gets an Index
and a config dict and returns Turn objects. Every factual sentence the agent speaks comes from a
retrieved excerpt (extractive offline mode) or from an LLM that is told to use only those excerpts
and whose output is then checked (ids must exist, every number must appear in the excerpts).
"""
import asyncio
import json
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Callable

from .config import LOCAL_TZ, get_settings
from .llm import LLMError, llm
from .search import Index, Retrieval, concepts, fold, tokens

NUM = re.compile(r"\d[\d\s.,]*\d|\d")

_CURRENCY = r"(?:f\s?cfa|fcfa|francs?|euros?|dollars?|€|\$)"
_UNIT = r"(?:km|kg|g|mg|jours?|heures?|h|minutes?|mois|ans?|%|personnes?|places?)"
_NUM_WORD = (
    r"(?:zero|zéro|un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|"
    r"quatorze|quinze|seize|dix[-\s]sept|dix[-\s]huit|dix[-\s]neuf|vingt|trente|quarante|"
    r"cinquante|soixante|cent|mille|million|millions|milliard|milliards)"
)
_SPOKEN_QTY = re.compile(rf"\b(?:{_NUM_WORD})(?:[-\s]+(?:{_NUM_WORD})){{0,6}}\s*(?:{_CURRENCY}|{_UNIT})\b", re.I)
_QTY_PAIR = re.compile(rf"(\d[\d\s.,]*\d|\d)\s*({_CURRENCY}|{_UNIT})\b", re.I)


def norm_numbers(text: str) -> set[str]:
    return {re.sub(r"\D", "", m) for m in NUM.findall(text.replace("\u00a0", " ")) if re.sub(r"\D", "", m)}


def _norm_text(text: str) -> str:
    # "150 000" / "1.000,50" -> "150000" / "100050" so the pair check is separator-agnostic.
    text = re.sub(r"(?<=\d)[\s.,](?=\d)", "", text.replace("\u00a0", " "))
    return re.sub(r"\s+", " ", text.lower()).strip()


def numbers_grounded(answer: str, excerpts: list[str]) -> bool:
    """A number is grounded only if its digits AND its unit/currency appear in the excerpts.
    Spelled-out quantities ("cent cinquante mille francs") must also be present verbatim:
    otherwise a hallucinated amount written in words would slip through."""
    allowed = set().union(*(norm_numbers(e) for e in excerpts)) if excerpts else set()
    if not norm_numbers(answer) <= allowed:
        return False
    ex = _norm_text(" ".join(excerpts))
    for m in _QTY_PAIR.finditer(answer.replace("\u00a0", " ")):
        num = re.sub(r"\D", "", m.group(1))
        unit = re.sub(r"\s+", " ", m.group(2).lower()).strip()
        if not re.search(rf"(?<!\d){re.escape(num)}(?!\d).{{0,16}}{re.escape(unit)}", ex):
            return False
    for m in _SPOKEN_QTY.finditer(answer.replace("\u00a0", " ")):
        if _norm_text(m.group(0)) not in ex:
            return False
    return True


HANDOFF_STRONG = re.compile(r"parler a (?:quelqu|un |une |votre |le |la )|passez.moi|quelqu'?un\b|\bhumain\b|vraie? personne|conseill(?:er|ere)\b")
# Safety net used only when the LLM classifier is unsure: "humain" alone is too blunt (a question
# about being a robot is smalltalk, not a handoff), so it is excluded here.
HANDOFF_SAFE = re.compile(r"parler a (?:quelqu|un |une |votre |le |la )|passez.moi|quelqu'?un\b|conseill(?:er|ere)\b")
# "responsable/directeur" is only a handoff when the caller explicitly asks to reach them
# ("lequel est le responsable ?" is a question, not a transfer).
HANDOFF_RESP = re.compile(r"\b(?:parler|joindre|contacter|avoir|demander)\s+(?:a|au|avec|le|la|un|une)?\s*(?:responsable|directeur|directrice)\b")
# A policy question ("quelle est votre politique de remboursement ?") is NOT a complaint;
# only an actual grievance or a demand to be refunded triggers the handoff.
LITIGE = re.compile(r"reclam|\blitige\b|mecontent|arnaque|\bplainte\b|scandal|inadmissible|pas acceptable|\bfraude\b|\bvole[er]?\b|je (?:veux|souhaite|demande) (?:etre |un |le |la |mon |ma )?rembourse")
GOODBYE = re.compile(r"\b(au revoir|bonne (?:journee|soiree|fin)|a bientot|c'est tout|ce sera tout|merci beaucoup|c'est bon merci|je vous remercie)\b")
GREETING_ONLY = re.compile(r"^(bonjour|bonsoir|salut|allo|allo\?|hello|oui bonjour|bonjour madame|bonjour monsieur)[\s.!?]*$")
YES = re.compile(r"^(oui|ouais|volontiers|d'accord|ok|okay|avec plaisir|bien sur|si vous voulez|ca marche|yes|oui s'il vous plait|oui merci)\b")
NO = re.compile(r"^(non|non merci|pas besoin|pas maintenant|ca ira|c'est bon|plus tard)\b")
PHONE = re.compile(r"(?<!\d)(\+?\d(?:[\s.\-]?\d){7,13})(?!\d)")
# A phone number needs context ("numéro", "appelez-moi", "+...") unless the agent asked for it;
# a date or an order reference must never become the callback number.
PHONE_CTX = re.compile(r"\b(?:numero|numéro|tel|telephone|téléphone|portable|mobile|appele|appelez|appeler|joindre|rappeler|rappel|contact|whatsapp|fixe)\b|appelez.moi|rappelez.moi|\+", re.I)
DATE_RE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b|\b\d{1,2}\s+\d{1,2}\s+\d{4}\b")
DECLINE_RE = re.compile(r"je (?:ne )?(?:veux|souhaite|peux) pas (?:donner|laisser|communiquer)|sans (?:coordonnees|numero|telephone)|pas (?:de )?coordonnees|ne pas (?:etre )?rappele", re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
NAME_STRONG = re.compile(
    r"(?:je m'appelle|je me nomme|mon nom (?:est|c'est)|mon nom, c'est|moi c'est|ici)\s+([A-Za-zÀ-ÿ'’-]+(?:\s+[A-Za-zÀ-ÿ'’-]+)?)", re.I
)
NAME_WEAK = re.compile(r"(?i:c'est|je suis)\s+([A-ZÀ-Ý][\wÀ-ÿ'’-]+(?:\s+[A-ZÀ-Ý][\wÀ-ÿ'’-]+)?)")
NAME_STOP = {"et", "mon", "ma", "numero", "je", "a", "au", "pour", "de", "du", "le", "la", "les", "voudrais", "souhaite", "appelle", "suis", "cherche", "interesse", "interessee", "ici", "avec", "qui", "que", "tres", "bien", "ok", "oui", "non", "pas", "un", "une"}
BUDGET = re.compile(r"(?:budget[^\d]{0,25})?(\d[\d\s.]{2,11}\d)\s*(?:f\s?cfa|cfa|francs?|f\b)", re.I)
URGENT = re.compile(r"urgent|urgence|vite|rapidement|au plus tot|aujourd'hui|ce soir|demain|immediat|asap|tout de suite")

# "Quels services proposez-vous ?", "Vous faites quoi ?", "Vos prestations ?"… — meta-questions about
# the whole offer, matched on the folded query (accents/case removed).
_GENERIC_OFFER_RE = re.compile(
    r"(quels?|quelles?) (sont )?(vos|leurs|les) (services?|prestations?|offres?|catalogue|produits?)"
    r"|que (proposez|propose|faites|fait) ?[-]?vous"
    r"|vous faites quoi|quoi comme (services?|prestations?|offres?)"
    r"|parlez.moi de (vos|vos) (offres?|services?|prestations?)"
    r"|^(vos|vos) (offres?|services?|prestations?|catalogue) ?$"
    r"|de quoi (parlez|vous occupez)"
    r"|que vendez.vous"
)
# Robust fallback: ANY phrasing asking what the company offers ("dis-moi ce que vous proposez",
# "l'agence Étoile fait quoi comme service") = offer word + second person. Never refuse those when
# the tenant has documents: answer with the catalogue overview instead of "hors périmètre".
_OFFER_WORDS_RE = re.compile(r"propose|proposez|offre|offrons|service|prestation|catalogue|vendez|activite|metier|tarif|prix|cout|combien|delai|délai", re.I)
_ABOUT_US_RE = re.compile(r"\b(vous|votre|vos|l.?agence|l.?entreprise|la societe|la boite|vous meme)\b", re.I)

REPEAT_RE = re.compile(r"^(hein|quoi|pardon|repete|repite|répète|repetez|répétez|vous pouvez repeter|j'ai pas compris|j ai pas compris|pouvez vous repeter|comment)\s*[.?!]?$", re.I)
# L'agent représente l'entreprise : jamais de « vous proposez / vos services » adressé au client.
WRONG_PERSON_RE = re.compile(r"\bvous (proposez|propose|proposons|faites|fait|vendez|vende|offrez)\b|\bvos (services?|offres?|prestations?|tarifs?|produits?|domaines?)\b", re.I)
VAGUE_RE = re.compile(r"\b(il|elle|ca|cela|ceci|ce produit|c'est|combien|ça|ça coute|livrez|livraison la|où|quand)\b", re.I)
# Turns that clearly continue the previous subject: conjunctions and demonstrative/possessive pronouns.
COREF_RE = re.compile(r"^(et|mais|alors|donc|du coup|en plus|aussi|sinon|leurs?|ceux|elles?|ces|ça|cela|de quoi|combien)\b", re.I)
SMALLTALK: list[tuple[re.Pattern, str]] = [
    (re.compile(r"(ca va|comment (vas tu|allez vous|tu vas))", re.I), "Ça va très bien, merci ! Et vous, puis-je vous renseigner sur nos offres ?"),
    (re.compile(r"(es tu|êtes vous|es un|etre un) (un |une )?(robot|bot|ia|intelligence artificielle|machine|ordinateur|programme)\b", re.I), "Je suis l'assistant virtuel de {company} : je réponds à partir des documents officiels de l'entreprise, et je passe la main à un conseiller si besoin."),
    (re.compile(r"^(qui es.tu|tu es qui|c'est quoi ton (nom|metier))\b", re.I), "Je suis {agent}, l'assistant de {company}."),
    (re.compile(r"quel temps|meteo|météo|il fait (beau|chaud|froid)", re.I), "Je suis au téléphone, je ne vois pas le ciel ! En revanche je connais bien nos offres."),
    (re.compile(r"^(merci|merci beaucoup|ok merci)\b.*(rien|de rien|ca va|derien)", re.I), "Je vous en prie ! Autre chose ?"),
]

TONE_CLOSERS = {
    "accueil": "Puis-je vous aider sur autre chose ?",
    "prospection": "Souhaitez-vous que je note vos coordonnées pour qu'un conseiller vous envoie un devis ?",
    "sav": "Souhaitez-vous que je transmette votre demande au service client ?",
}


@dataclass
class Turn:
    text: str
    action: str  # answer | out_of_scope | handoff | goodbye | ask_contact | smalltalk | contact_saved
    sources: list[dict] = field(default_factory=list)
    flag: str | None = None
    latency_ms: int = 0
    mode: str = "offline"
    confidence: float = 0.0
    end: bool = False
    reasoning: str | None = None  # COT interne (jamais prononcé, juste tracé dans le journal)


def default_greeting(agent: str, company: str, now: datetime | None = None) -> str:
    hour = (now or datetime.now(timezone.utc)).astimezone(LOCAL_TZ).hour
    hello = "Bonsoir" if hour >= 18 else "Bonjour"
    return f"{hello}, vous êtes bien chez {company}. Je suis {agent}, je peux vous renseigner sur nos offres et prendre vos coordonnées."


def is_off_hours(dt: datetime, open_hour: int, close_hour: int) -> bool:
    local = dt.astimezone(LOCAL_TZ)
    return local.weekday() >= 5 or not (open_hour <= local.hour < close_hour)


class CallSession:
    def __init__(self, cfg: dict, index: Index, tenant: dict, source: str = "simulator", clock: Callable[[], datetime] | None = None):
        self.cfg, self.index, self.tenant, self.source = cfg, index, tenant, source
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self.started_at = self.clock()
        self.transcript: list[dict] = []
        self.lead: dict = {"name": "", "phone": "", "email": "", "budget": None}
        self.motives: list[str] = []
        self.services: list[str] = []
        self.sources_used: list[dict] = []
        self.out_of_scope = 0
        self.unanswered: list[str] = []  # caller questions that fell out of scope (feed the content suggestions)
        self.handoff: dict | None = None
        self.pending: str | None = None  # lead_offer | contact | more
        self.last_query = ""
        self._clarified = False
        self.awaiting_contact = False  # the agent asked for a name/number: capture context
        self.contact_declined = False
        # Fil de conversation : état structuré et persistant de l'appel, injecté dans chaque
        # prompt LLM pour que l'agent ne perde jamais le sujet en cours d'un tour à l'autre.
        self.thread: dict = {"sujet": "", "abordes": [], "ouvert": []}
        self.urgent = False
        self.lead_offered = False
        self.off_hours = is_off_hours(self.started_at, tenant["open_hour"], tenant["close_hour"])

    # ---- transcript helpers
    def _log(self, role: str, text: str, **extra) -> dict:
        now = self.clock()
        entry = {"role": role, "text": text, "t": round((now - self.started_at).total_seconds(), 1), "ts": now.isoformat(), **extra}
        self.transcript.append(entry)
        return entry

    def greet(self) -> str:
        text = self.cfg.get("greeting") or default_greeting(self.cfg["agent_name"], self.cfg["company_display"], self.clock())
        self._log("agent", text, kind="greeting")
        return text

    def mark_interrupted(self) -> None:
        for e in reversed(self.transcript):
            if e["role"] == "agent":
                e["interrupted"] = True
                break

    # ---- lead capture
    def _capture(self, text: str) -> None:
        low = fold(text)
        allow_phone = self.awaiting_contact or bool(PHONE_CTX.search(text))
        phone_text = DATE_RE.sub(" ", text)  # a date is not a phone number
        for m in PHONE.finditer(phone_text):
            digits = re.sub(r"\D", "", m.group(1))
            if allow_phone and 8 <= len(digits) <= 13 and not self.lead["phone"]:
                self.lead["phone"] = ("+" if m.group(1).strip().startswith("+") else "") + digits
        if (m := EMAIL.search(text)) and not self.lead["email"]:
            self.lead["email"] = m.group(0).lower()
        if not self.lead["name"]:
            # NAME_WEAK ("c'est Génial") only when we explicitly asked for a name.
            m = NAME_STRONG.search(text) or (NAME_WEAK.search(text) if self.awaiting_contact else None)
            if m:
                words = []
                for w in m.group(1).split():
                    if fold(w) in NAME_STOP:
                        break
                    words.append(w[:1].upper() + w[1:].lower())
                if words:
                    self.lead["name"] = " ".join(words)
        if (m := BUDGET.search(text)) :
            v = int(re.sub(r"\D", "", m.group(1)))
            if v >= 1000:
                self.lead["budget"] = v
        if URGENT.search(low):
            self.urgent = True

    def has_contact(self) -> bool:
        return bool(self.lead["phone"] or self.lead["email"])

    def _callback_phrase(self) -> str:
        return "dès l'ouverture" if self.off_hours else "dans la journée"

    # ---- main entry
    async def turn(self, text: str, interrupted_prev: bool = False, on_delta=None) -> Turn:
        t0 = time.perf_counter()
        text = text.strip()
        self._log("caller", text)
        self._capture(text)
        low = fold(text).strip()
        res = await self._route(text, low, on_delta)
        res.latency_ms = int((time.perf_counter() - t0) * 1000)
        self._update_thread(text, res)
        self._log(
            "agent", res.text, sources=res.sources, flag=res.flag, action=res.action, latency_ms=res.latency_ms, mode=res.mode,
            confidence=round(res.confidence, 2), **({"reasoning": res.reasoning} if res.reasoning else {}),
        )
        return res

    # ---- fil de conversation (mémoire de travail persistante)
    def _thread_line(self) -> str:
        t = self.thread
        parts = []
        if t.get("sujet"):
            parts.append(f"sujet en cours : {t['sujet']}")
        abordes = t.get("abordes") or []
        if abordes:
            parts.append("déjà abordé : " + " ; ".join(abordes[-4:]))
        ouvert = t.get("ouvert") or []
        if ouvert:
            parts.append("en attente : " + " ; ".join(ouvert[-3:]))
        lead_bits = []
        if self.lead.get("name"):
            lead_bits.append(f"nom = {self.lead['name']}")
        if self.lead.get("phone"):
            lead_bits.append("téléphone noté")
        if self.lead.get("email"):
            lead_bits.append("e-mail noté")
        if self.lead.get("budget"):
            lead_bits.append(f"budget = {self.lead['budget']}")
        if lead_bits:
            parts.append("coordonnées : " + ", ".join(lead_bits))
        return " | ".join(parts) if parts else "début d'appel"

    def _update_thread(self, query: str, res: Turn) -> None:
        """Mise à jour heuristique du fil après chaque tour (le LLM peut aussi l'enrichir)."""
        t = self.thread
        abordes = t.setdefault("abordes", [])
        ouvert = t.setdefault("ouvert", [])
        llm_set = getattr(self, "_thread_from_llm", False)
        self._thread_from_llm = False
        if res.action == "answer":
            m = self.motives[-1] if self.motives else "renseignement"
            label = {
                "demande_devis": "devis / tarif",
                "horaires": "horaires d'ouverture",
                "delais": "délais",
                "renseignement": "renseignement",
            }.get(m, m)
            if not llm_set:
                t["sujet"] = label
            if label not in abordes:
                abordes.append(label)
            del abordes[:-6]
            ouvert[:] = [o for o in ouvert if o != query[:120]]
        elif res.action == "out_of_scope":
            t["sujet"] = "demande hors périmètre"
            if query and query[:120] not in ouvert:
                ouvert.append(query[:120])
                del ouvert[:-4]
        elif res.action in ("ask_contact", "contact_saved"):
            t["sujet"] = "prise de coordonnées"
        elif res.action == "handoff":
            t["sujet"] = "transfert vers un conseiller"

    def _apply_fil(self, fil) -> None:
        """Applique l'état de fil renvoyé par le LLM (COT), en restant défensif sur les types."""
        if not isinstance(fil, dict):
            return
        sujet = fil.get("sujet")
        if isinstance(sujet, str) and sujet.strip():
            self.thread["sujet"] = sujet.strip()[:120]
            self._thread_from_llm = True  # le LLM a posé le sujet pendant ce tour : ne pas l'écraser
        abordes = fil.get("abordes")
        if isinstance(abordes, list):
            cur = self.thread.setdefault("abordes", [])
            for a in abordes:
                if isinstance(a, str) and a.strip() and a.strip() not in cur:
                    cur.append(a.strip()[:80])
            del cur[:-6]
        ouvert = fil.get("ouvert")
        if isinstance(ouvert, list):
            cur = self.thread.setdefault("ouvert", [])
            for o in ouvert:
                if isinstance(o, str) and o.strip() and o.strip() not in cur:
                    cur.append(o.strip()[:120])
            del cur[:-4]

    async def _cot_clarify(self, query: str) -> str:
        """COT interne : une question ambiguë (« et ça ? », « combien ? ») est d'abord réécrite
        en question explicite à partir du fil de conversation, AVANT la recherche documentaire —
        c'est ce qui évite de perdre le sujet d'un tour à l'autre. Retourne la question d'origine
        si le LLM est indisponible ou si la question est déjà explicite."""
        if not llm.enabled:
            return query
        low = fold(query)
        ambiguous = bool(VAGUE_RE.search(low) or COREF_RE.match(low) or len(query.split()) <= 3)
        if not ambiguous:
            return query
        history = "\n".join(f"{'Client' if e['role'] == 'caller' else self.cfg['agent_name']}: {e['text']}" for e in self.transcript[-6:])
        try:
            d = await llm.chat_json(
                get_settings().model_rag,
                "Tu es l'analyste interne d'un agent vocal téléphonique (chaîne de raisonnement cachée). "
                "On te donne le FIL de la conversation et la dernière phrase du client. Réécris cette phrase en une "
                "question explicite et autonome : résous les pronoms (il / elle / ça / ce produit) et précise le sujet "
                "dont il est question grâce à l'historique. Ne réponds JAMAIS au client. "
                'Réponds en JSON strict : {"question_explicite": string, "sujet": string}.',
                f"FIL: {self._thread_line()}\nHISTORIQUE:\n{history}\n\nPHRASE DU CLIENT: {query}",
                max_tokens=120,
            )
        except LLMError:
            return query
        self._apply_fil({"sujet": d.get("sujet")})
        q = d.get("question_explicite")
        if isinstance(q, str) and q.strip() and fold(q.strip()) != low:
            return q.strip()
        return query

    @staticmethod
    def _classify_regex(text: str, low: str) -> str:
        """Offline intent mapping (regexes). Used alone on clear-cut turns so the common
        path never pays for an LLM round-trip."""
        if LITIGE.search(low):
            return "complaint"
        if HANDOFF_STRONG.search(low) or HANDOFF_RESP.search(low):
            return "handoff"
        if REPEAT_RE.match(low):
            return "repeat"
        if GOODBYE.search(low) and len(tokens(text)) <= 4:
            return "goodbye"
        if GREETING_ONLY.match(low):
            return "greeting"
        if PHONE.search(text) or EMAIL.search(text) or NAME_STRONG.search(text):
            return "contact"
        if YES.match(low):
            return "yes"
        if NO.match(low):
            return "no"
        for pat, _ in SMALLTALK:
            if pat.search(low):
                return "smalltalk"
        return "question"

    async def _classify(self, text: str, low: str) -> str:
        """Semantic intent routing. Regexes decide alone for clear-cut turns (greeting,
        smalltalk, repeat, goodbye, yes/no, contact, explicit complaint or handoff) so a
        normal question pays zero classification latency. The LLM only arbitrates the
        ambiguous turns: a plain question with soft hints ("humain", smalltalk wording),
        or a handoff matched only by weak words ("humain", "vraie personne") — those are
        exactly the cases where regexes used to misfire ("tu es un robot ou un humain ?")."""
        rx = self._classify_regex(text, low)
        needs_llm = False
        if rx == "question":
            needs_llm = bool(
                HANDOFF_SAFE.search(low) or HANDOFF_RESP.search(low) or "humain" in low or "personne" in low
                or any(p.search(low) for p, _ in SMALLTALK)
            )
        elif rx == "handoff" and not (HANDOFF_SAFE.search(low) or HANDOFF_RESP.search(low)):
            needs_llm = True  # only weak words matched: confirm with the LLM
        if not needs_llm:
            return rx
        if llm.enabled:
            try:
                d = await llm.chat_json(
                    get_settings().model_rag,
                    "Tu es le classifieur d'intents d'un agent vocal téléphonique. Réponds UNIQUEMENT en JSON strict: "
                    '{"intent": un parmi greeting, smalltalk, repeat, goodbye, handoff, complaint, yes, no, contact, question}. '
                    'greeting = salutation pure (bonjour, bonsoir, salut, allo). smalltalk = salutation avec question (« ça va ? », "comment tu vas") '
                    'ou aparté poli (météo, "tu es un robot ?", "qui es-tu ?" — même si le mot "humain" apparaît, ce n\'est PAS un handoff). '
                    'repeat = demande de répéter la dernière phrase. goodbye = fin d\'appel (au revoir, merci c\'est tout). '
                    "handoff = demande explicite de parler à un conseiller/une personne humaine maintenant (\"passez-moi quelqu'un\"). complaint = réclamation/litige. "
                    "yes/no = réponse oui/non à une question de l'agent. contact = donne un nom, téléphone ou e-mail. "
                    "question = tout le reste (demande d'information).",
                    f"Historique récent: {json.dumps(self.transcript[-3:], ensure_ascii=False)[:400]}\nTour du client: {text}",
                    max_tokens=120,
                )
                intent = d.get("intent")
                if intent in ("greeting", "smalltalk", "repeat", "goodbye", "handoff", "complaint", "yes", "no", "contact", "question"):
                    return intent
            except LLMError:
                pass
        if rx == "handoff" and not (HANDOFF_SAFE.search(low) or HANDOFF_RESP.search(low)):
            return "question"  # weak-word handoff, LLM unavailable: don't misfire on "robot ou un humain ?"
        return rx

    async def _route(self, text: str, low: str, on_delta=None) -> Turn:
        name = self.lead["name"]
        pending, self.pending = self.pending, None
        intent = await self._classify(text, low)
        # safety net: a complaint is always honored; a handoff regex only overrides when the
        # classifier was unsure (question) — otherwise "robot ou un humain ?" would misfire
        if LITIGE.search(low):
            intent = "complaint"
        elif intent == "question" and (HANDOFF_SAFE.search(low) or HANDOFF_RESP.search(low)):
            intent = "handoff"

        if intent in ("complaint", "handoff"):
            return self._do_handoff(litige=(intent == "complaint"))
        if intent == "goodbye":
            who = f" {name}" if name else ""
            hour = self.clock().astimezone(LOCAL_TZ).hour
            daypart = "bonne soirée" if hour >= 18 else "bonne journée"
            tail = f" Un conseiller vous rappellera {self._callback_phrase()}." if self.out_of_scope or self.lead_offered and self.has_contact() else ""
            return Turn(f"Merci{who} pour votre appel, et {daypart} !{tail}", "goodbye", end=True)
        if intent == "repeat":
            last = next((e["text"] for e in reversed(self.transcript) if e["role"] == "agent" and e.get("kind") != "greeting"), None)
            return Turn(f"Je disais : {last}" if last else "Je n'ai encore rien dit, je vous écoute.", "smalltalk")
        if intent == "greeting":
            hour = self.clock().astimezone(LOCAL_TZ).hour
            return Turn("Bonsoir ! Je vous écoute." if hour >= 18 else "Bonjour ! Je vous écoute.", "smalltalk")
        if intent == "smalltalk":
            for pat, tpl in SMALLTALK:
                if pat.search(low):
                    return Turn(tpl.format(agent=self.cfg["agent_name"], company=self.cfg["company_display"]), "smalltalk")
            return Turn(f"Je suis {self.cfg['agent_name']}, chez {self.cfg['company_display']}. Que puis-je faire pour vous ?", "smalltalk")
        if pending == "lead_offer":
            if intent == "no" or NO.match(low):
                return Turn("Très bien, pas de souci. Puis-je vous aider sur autre chose ?", "smalltalk")
            if intent == "yes" or self.has_contact():
                return self._ask_or_confirm_contact()
        if pending == "contact":
            if intent == "no" or NO.match(low) or DECLINE_RE.search(low):
                self.pending, self.awaiting_contact, self.contact_declined = None, False, True
                return Turn("Très bien, je ne note rien. Puis-je vous aider sur autre chose ?", "smalltalk")
            if self.has_contact() or name:
                return self._ask_or_confirm_contact()
        if intent == "yes" and self.last_query:
            return await self._answer(self.last_query, more=True, on_delta=on_delta)
        return await self._answer(text, on_delta=on_delta)

    def _ask_or_confirm_contact(self) -> Turn:
        if not self.lead["name"] and not self.has_contact():
            self.pending, self.awaiting_contact = "contact", True
            return Turn("Avec plaisir. Quel est votre nom, et le meilleur numéro pour vous joindre ?", "ask_contact")
        if not self.has_contact():
            self.pending, self.awaiting_contact = "contact", True
            return Turn(f"Merci {self.lead['name']}. Quel numéro de téléphone puis-je noter pour vous rappeler ?", "ask_contact")
        self.awaiting_contact = False
        who = f"Merci {self.lead['name']}" if self.lead["name"] else "Merci"
        return Turn(f"{who}, c'est noté. Un conseiller vous rappellera {self._callback_phrase()}. Puis-je vous aider sur autre chose ?", "contact_saved")

    def _do_handoff(self, litige: bool) -> Turn:
        number = self.cfg.get("handoff_number", "")
        reason = "litige / réclamation" if litige else "demande de parler à un conseiller"
        who = f"{self.lead['name']} " if self.lead["name"] else ""
        callers = [e["text"] for e in self.transcript if e["role"] == "caller"]
        self.handoff = {
            "number": number,
            "reason": reason,
            "context": f"Appelant {who}: {reason}. " + " | ".join(callers[-3:]),
        }
        self.motives.append("reclamation" if litige else "transfert")
        if number:
            txt = f"Je comprends. Voici le numéro d'un conseiller : {number}. Vous pouvez l'appeler directement ; je transmets aussi le résumé de notre échange pour que vous n'ayez pas à répéter."
        else:
            txt = "Je comprends. Aucun conseiller n'est joignable en direct pour le moment : je note votre demande avec le contexte, et un conseiller vous rappelle " + self._callback_phrase() + "."
            self.out_of_scope += 1
        return Turn(txt, "handoff", flag="transfert", end=bool(number))

    # ---- RAG answer
    async def _answer(self, query: str, more: bool = False, on_delta=None) -> Turn:
        s = get_settings()
        # COT : clarifie d'abord la question dans le contexte du fil (résout « et ça ? » etc.)
        if llm.enabled:
            clarified = await self._cot_clarify(query)
            if clarified != query:
                query = clarified
        terms = tokens(query)
        full_query = query
        low_q = fold(query)
        # Coreference ("il coûte combien ?", "et leurs tarifs ?", "et la livraison ?") is resolved
        # lazily: search the question as-is first, and only prepend the previous subject when the
        # coverage is too low — otherwise "délai de livraison" would inherit the previous topic.
        looks_coref = (len(terms) <= 2 or VAGUE_RE.search(low_q) or COREF_RE.match(low_q) or more) and bool(self.last_query)
        from . import embeddings

        qvec = await embeddings.embed_query(full_query) if self.index.vectors else None  # skip the API call when nothing is embedded
        ret = self.index.search(full_query, query_vec=qvec)
        if looks_coref and not more and (not ret.hits or ret.confidence < s.min_coverage):
            full_query = (self.last_query[-200:] + " " + query).strip()  # cap: no unbounded accumulation
            qvec2 = await embeddings.embed_query(full_query) if self.index.vectors else None
            ret2 = self.index.search(full_query, query_vec=qvec2)
            if ret2.hits and ret2.confidence > ret.confidence:
                ret, qvec = ret2, qvec2
        # Generic "what do you offer?" questions ("quels services ?", "dis-moi ce que vous proposez…")
        # rarely match the corpus lexically: re-query with pure offer vocabulary so the catalogue
        # chunks surface, and let the LLM summarise them (its out_of_scope guardrail still applies).
        explicit_offer = bool(_GENERIC_OFFER_RE.search(fold(full_query)))
        soft_offer = bool(_OFFER_WORDS_RE.search(fold(full_query)) and _ABOUT_US_RE.search(fold(full_query)))
        # A precise question ("combien coûte votre campagne vidéo ?") must keep its specific
        # excerpt; the catalogue fallback only kicks in when retrieval is weak.
        generic_offer = explicit_offer or (soft_offer and (not ret.hits or ret.confidence < s.min_coverage))
        if generic_offer:
            alt = self.index.search("offres tarifs catalogue prestations services", query_vec=qvec)
            if alt.hits:
                ret = Retrieval(alt.hits, max(alt.confidence, s.min_coverage), alt.query_terms, alt.unknown_terms)
        self.last_query = full_query
        if not ret.hits or ret.confidence < s.min_coverage:
            # Never refuse a question about our own offer when we have a catalogue: fall back to a
            # broad overview of the indexed documents.
            if generic_offer and self.index.rows:
                alt = self.index.search("offres", k=6)
                if alt.hits:
                    ret = Retrieval(alt.hits, s.min_coverage, alt.query_terms, alt.unknown_terms)
            if ret.hits and ret.confidence >= s.min_coverage:
                pass  # proceed to answer below
            else:
                # Ambiguous short question ("c'est combien ?", "et la livraison ?"): ask which offer
                # instead of refusing — propose the catalogue headings as choices (once per call).
                if VAGUE_RE.search(low_q) and not self._clarified:
                    self._clarified = True
                    heads = []
                    for r in self.index.rows:
                        h = (r.get("heading") or "").strip()
                        if h and h not in heads and len(heads) < 4:
                            heads.append(h)
                    if heads:
                        return Turn("Je n'ai pas bien saisi : vous parlez d'un de nos services (" + " · ".join(heads) + ") ou d'autre chose ?", "clarify")
                return self._out_of_scope(ret, full_query)

        hits = ret.hits[:4]
        sources = [self._src(h) for h in hits[:2]]
        text, mode, flag = None, "offline", None
        if llm.enabled and on_delta is not None:
            # Realtime path: stream the LLM answer, the caller hears each sentence as it is generated.
            text, used, mode, flag, reasoning = await self._llm_answer_stream(full_query, hits, on_delta)
            if mode == "out_of_scope":
                return self._out_of_scope(ret, full_query)  # HORS_PERIMETRE from the stream: refuse properly, don't extract
            if text is None:
                text, used, mode, flag, reasoning = await self._llm_answer(full_query, hits)
                if text is None and mode == "out_of_scope":
                    return self._out_of_scope(ret, full_query)
        elif llm.enabled:
            text, used, mode, flag, reasoning = await self._llm_answer(full_query, hits)
            if text is None and mode == "out_of_scope":
                return self._out_of_scope(ret, full_query)
            if used:
                sources = [self._src(h) for h in hits if h.chunk_id in used] or sources
        else:
            reasoning = None
        if text is None:
            text, used_ids = self._extractive(full_query, hits, more=more)
            sources = [self._src(h) for h in hits if h.chunk_id in used_ids]
            if llm.enabled:
                mode, flag = "extractive_fallback", "repli_extractif"
        if not numbers_grounded(text, [h.text for h in hits]):  # final guard, covers every path
            text, used_ids = self._extractive(full_query, hits)
            flag, sources = "garde_fou_chiffre", [self._src(h) for h in hits if h.chunk_id in used_ids]
        self._clarified = False
        cur = self._motive_of(full_query)
        self.motives.append(cur)
        for sdict in sources:
            self.sources_used.append(sdict)
        if hits[0].heading:
            self.services.append(hits[0].heading)
        text = text.strip()
        tone = self.cfg.get("tone", "accueil")
        if cur == "demande_devis" and not self.has_contact() and not self.lead_offered and tone != "sav":
            self.lead_offered, self.pending, self.awaiting_contact = True, "lead_offer", True
            text += " " + TONE_CLOSERS["prospection"]
        elif not more and tone == "sav" and not self.lead_offered:
            self.lead_offered, self.pending, self.awaiting_contact = True, "lead_offer", True
            text += " " + TONE_CLOSERS["sav"]
        return Turn(text, "answer", sources=sources, flag=flag, mode=mode, confidence=ret.confidence, reasoning=reasoning)

    def _out_of_scope(self, ret: Retrieval, query: str = "") -> Turn:
        self.out_of_scope += 1
        if query and len(query) >= 8 and query not in self.unanswered:
            self.unanswered.append(query[:300])
        self.motives.append("hors_perimetre")
        if not self.has_contact():
            if self.contact_declined:
                txt = "Cette demande ne figure pas dans nos prestations documentées. Je ne note rien, comme demandé. Puis-je vous aider sur autre chose ?"
            else:
                self.pending, self.awaiting_contact = "contact", True
                txt = "Cette demande ne figure pas dans nos prestations documentées, je préfère ne pas vous répondre à tort. Je peux noter votre demande pour qu'un conseiller vous rappelle : quel est votre nom et votre numéro ?"
        else:
            txt = f"Cette demande ne figure pas dans nos prestations documentées. Je note votre demande, un conseiller vous rappellera {self._callback_phrase()}."
        return Turn(txt, "out_of_scope", flag="hors_perimetre", confidence=ret.confidence)

    @staticmethod
    def _src(h) -> dict:
        return {"chunk_id": h.chunk_id, "document": h.filename, "page": h.page, "heading": h.heading, "excerpt": h.text[:280], "score": h.coverage}

    @staticmethod
    def _motive_of(q: str) -> str:
        low = fold(q)
        if re.search(r"tarif|prix|combien|cout|devis|budget|formule|forfait|fcfa|campagne|offre", low):
            return "demande_devis"
        if re.search(r"horaire|ouvert|ouverture|ferme|heure", low):
            return "horaires"
        if re.search(r"delai|livraison|duree|jours|semaine", low):
            return "delais"
        return "renseignement"

    @staticmethod
    def _extractive(query: str, hits, max_sent: int = 1, more: bool = False) -> tuple[str, set[str]]:
        """Pick the best-matching sentence(s) verbatim from the excerpts: nothing is generated, so nothing can be invented."""
        qalts = list(concepts(query).values())

        def sc(sent: str) -> int:
            st = set(tokens(sent))
            return sum(1 for alts in qalts if any(a in st or (len(a) >= 5 and any(w.startswith(a) for w in st)) for a in alts))

        def split(h):
            return [x.strip() for x in re.split(r"(?<=[.!?])\s+|\n", h.text) if len(x.strip()) > 12]

        top_cov = hits[0].coverage or 1.0
        out: list[str] = []
        used: set[str] = set()
        best_so_far = 0
        for rank, h in enumerate(hits[:2]):
            if rank and (best_so_far >= len(qalts) or h.coverage < 0.85 * top_cov or h.bm25 < 0.7 * hits[0].bm25):
                break  # one excerpt is enough when it already covers every concept of the question
            sents = split(h)
            scored = [(sc(x), -i, x) for i, x in enumerate(sents)]
            scored = [t for t in scored if t[0] > 0]
            if not scored:
                continue
            if more:  # "give me details": walk the best excerpt in reading order
                out += [x for _, _, x in sorted(scored, key=lambda t: -t[1])][:5]
                used.add(h.chunk_id)
                break
            best = max(scored)[0]
            best_so_far = max(best_so_far, best)
            ties = [t for t in sorted(scored, key=lambda t: -t[1]) if t[0] == best]
            out += [t[2] for t in ties][: (2 if rank == 0 else 1)]
            used.add(h.chunk_id)
        if not out:
            out, used = [hits[0].text[:300]], {hits[0].chunk_id}
        out = [o if o[-1] in ".!?" else o + "." for o in out]
        return " ".join(dict.fromkeys(out)), used

    async def _llm_answer_stream(self, query: str, hits, on_delta) -> tuple[str | None, set[str], str, str | None, str | None]:
        """Streaming variant: plain-text contract (fast to speak), same guardrails at the end.
        The model must answer HORS_PERIMETRE verbatim when the excerpts don't contain the answer.
        Le COT a lieu en amont (voir _cot_clarify) : ici on ne streame que la réponse parlée."""
        s = get_settings()
        agent, company = self.cfg["agent_name"], self.cfg["company_display"]
        system = (
            f"Tu es {agent}, agent vocal téléphonique de {company}. Ton : {self.cfg.get('tone', 'accueil')}. "
            "Tu parles au téléphone comme un humain, pas comme un robot : 1 à 3 phrases courtes, naturelles, en français, "
            "sans liste ni markdown, sans copier-coller des extraits, texte simple (pas de JSON). "
            f"Tu REPRÉSENTES {company} : parle à la première personne du pluriel — « nous proposons », « nos tarifs », « notre équipe », "
            "« chez nous » — et vouvoie l'appelant (« vous »). Ne dis JAMAIS « vous proposez », « vos services », « vous avez évoqué » "
            "en parlant de l'entreprise : c'est NOUS qui proposons, pas le client. "
            "Ne commence JAMAIS par Bonjour/Bonsoir si la conversation a déjà commencé (regarde le FIL et l'HISTORIQUE). "
            "Ne répète JAMAIS une information déjà dite (voir FIL : 'déjà abordé') — poursuis le fil au lieu de le redire. "
            "Réponds à la DERNIERE question du client en t'appuyant sur le FIL (sujet en cours, coordonnées connues) et l'HISTORIQUE. "
            "RÈGLES ABSOLUES : réponds uniquement avec les EXTRAITS fournis. N'invente jamais un tarif, un délai, un chiffre. "
            "Si les extraits ne contiennent pas la réponse, réponds exactement : HORS_PERIMETRE."
        )
        ctx = "\n".join(f"[{h.chunk_id}] ({h.filename}, p.{h.page}) {h.text[:900]}" for h in hits)
        history = "\n".join(f"{'Client' if e['role']=='caller' else agent}: {e['text']}" for e in self.transcript[-7:-1])
        user = f"FIL DE CONVERSATION: {self._thread_line()}\n\nEXTRAITS:\n{ctx}\n\nHISTORIQUE:\n{history}\n\nQUESTION DU CLIENT: {query}"
        excerpts = [h.text for h in hits]
        buf = ""
        emitted = ""
        sent_re = re.compile(r"(?<=[.!?…])\s+|\n+")

        async def _safe_emit(seg: str) -> bool:
            """Release a sentence only once it is grounded; never speak a raw delta."""
            nonlocal emitted
            if not seg.strip():
                return True
            if "HORS_PERIMETRE" in seg.upper() or WRONG_PERSON_RE.search(seg) or not numbers_grounded(seg, excerpts):
                return False
            emitted += seg
            if on_delta:
                try:
                    r = on_delta(seg)
                    if asyncio.iscoroutine(r):
                        await r
                except Exception:
                    pass
            return True

        def _partial() -> tuple:
            return (
                emitted.strip() or None,
                {h.chunk_id for h in hits} if emitted else set(),
                "llm_stream_partial" if emitted else "extractive_fallback",
                "garde_fou_stream" if emitted else "repli_extractif",
                None,
            )

        try:
            async for delta in llm.chat_stream(s.model_rag, system, user, max_tokens=400):
                buf += delta
                while True:
                    m = sent_re.search(buf)
                    if not m:
                        break
                    seg, buf = buf[: m.end()], buf[m.end():]
                    if not await _safe_emit(seg):
                        return _partial()
        except LLMError:
            return None, set(), "extractive_fallback", "repli_extractif", None
        if buf and not await _safe_emit(buf):
            return _partial()
        text = emitted.strip()
        if not text:
            return None, set(), "extractive_fallback", "repli_extractif", None
        if "HORS_PERIMETRE" in text.upper():
            return None, set(), "out_of_scope", None, None
        if WRONG_PERSON_RE.search(text):
            return None, set(), "extractive_fallback", "repli_extractif", None
        if not numbers_grounded(text, excerpts):
            return None, set(), "extractive_fallback", "repli_extractif", None
        return text, {h.chunk_id for h in hits}, "llm_stream", None, None

    async def _llm_answer(self, query: str, hits) -> tuple[str | None, set[str], str, str | None, str | None]:
        s = get_settings()
        agent, company = self.cfg["agent_name"], self.cfg["company_display"]
        system = (
            f"Tu es {agent}, agent vocal téléphonique de {company}. Ton : {self.cfg.get('tone', 'accueil')}. "
            "Tu parles au téléphone comme un humain : 1 à 3 phrases courtes, naturelles, en français, sans liste ni markdown, "
            "sans copier-coller les extraits, et sans salutation si la conversation a déjà commencé. Ne termine jamais par une question : le système ajoute lui-même la relance. "
            f"Tu REPRÉSENTES {company} : première personne du pluriel uniquement (« nous proposons », « nos tarifs », « chez nous »), "
            "et vouvoiement de l'appelant (« vous »). Ne dis JAMAIS « vous proposez », « vos services » en parlant de l'entreprise : c'est nous, pas le client. "
            "Avant de répondre, raisonne en interne (champ 'raisonnement') : 1) que demande exactement le client, 2) quel est le sujet en cours (FIL), "
            "3) quels extraits y répondent, 4) ce qu'il ne faut PAS répéter car déjà dit. Ce raisonnement reste caché, seul 'answer' est prononcé. "
            "Ne répète JAMAIS une information du FIL marquée 'déjà abordé'. "
            "RÈGLES ABSOLUES : réponds uniquement avec les EXTRAITS fournis. N'invente jamais un tarif, un délai, une offre, "
            "un chiffre. Si les extraits ne contiennent pas la réponse, mets out_of_scope à true. "
            'Réponds en JSON strict : {"answer": string, "used": [ids des extraits utilisés], "out_of_scope": boolean, '
            '"raisonnement": string (ta chaîne de réflexion interne, 2-3 phrases max), '
            '"fil": {"sujet": string, "abordes": [string], "ouvert": [string]} (état du fil mis à jour après ce tour)}.'
        )
        ctx = "\n".join(f"[{h.chunk_id}] ({h.filename}, p.{h.page}) {h.text[:900]}" for h in hits)  # cap excerpt size: less tokens, faster first reply
        history = "\n".join(f"{'Client' if e['role']=='caller' else agent}: {e['text']}" for e in self.transcript[-7:-1])
        user = f"FIL DE CONVERSATION: {self._thread_line()}\n\nEXTRAITS:\n{ctx}\n\nHISTORIQUE:\n{history}\n\nQUESTION DU CLIENT: {query}"
        ids = {h.chunk_id for h in hits}
        models = [(s.model_rag, "llm")] + ([(s.model_escalation, "llm_escalated")] if s.model_escalation else [])
        for model, mode in models:
            try:
                d = await llm.chat_json(model, system, user)
            except LLMError:
                continue  # replay on the stronger model, then fall back to extractive
            ans, used = d.get("answer"), d.get("used") or []
            if d.get("out_of_scope") is True and mode == "llm" and len(models) > 1:
                continue
            if d.get("out_of_scope") is True:
                return None, set(), "out_of_scope", None, None
            if not isinstance(ans, str) or not ans.strip() or not isinstance(used, list) or not set(used) <= ids:
                continue
            if WRONG_PERSON_RE.search(ans):  # « vous proposez… » : mauvaise personne, on rejette
                continue
            if not numbers_grounded(ans, [h.text for h in hits]):
                continue
            self._apply_fil(d.get("fil"))
            reasoning = d.get("raisonnement")
            return ans, set(used), mode, None, (reasoning.strip()[:400] if isinstance(reasoning, str) and reasoning.strip() else None)
        return None, set(), "extractive_fallback", "repli_extractif", None
