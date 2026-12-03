"""Post-call: structured summary (JSON), qualified-lead decision, outcome."""
import re

from .agent import CallSession
from .config import get_settings
from .llm import LLMError, llm
from .search import fold

MOTIVES = {
    "demande_devis": "Demande de devis",
    "horaires": "Horaires d'ouverture",
    "delais": "Délais",
    "hors_perimetre": "Demande hors périmètre",
    "reclamation": "Réclamation",
    "transfert": "Demande d'un conseiller",
    "renseignement": "Renseignement",
}
PRIORITY = ["reclamation", "demande_devis", "hors_perimetre", "transfert", "delais", "horaires", "renseignement"]
URGENCY = {"normale", "haute", "basse"}


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", fold(s)).strip("_")


def mask_phone(p: str) -> str:
    d = re.sub(r"\D", "", p)
    if len(d) < 8:
        return p
    return f"{'+' if p.startswith('+') else ''}{d[:-6]} •• •• {d[-2:]}" if len(d) > 8 else f"{d[:2]} •• •• {d[-2:]}"


def heuristic(s: CallSession) -> dict:
    motive = next((m for m in PRIORITY if m in s.motives), "renseignement" if any(e["role"] == "caller" for e in s.transcript) else "aucun")
    if s.handoff and motive in ("renseignement", "aucun"):
        motive = "transfert"
    if s.handoff:
        outcome = "transfere" if s.handoff.get("number") else "a_rappeler"
    elif motive == "demande_devis" and s.has_contact():
        outcome = "lead_qualifie"
    elif s.out_of_scope or (s.lead_offered and s.pending == "contact"):
        outcome = "a_rappeler"
    else:
        outcome = "resolu"
    urgency = "haute" if (s.urgent or s.handoff) else "normale"
    from collections import Counter

    label = Counter(x.split(" › ")[-1] for x in s.services).most_common(1)[0][0] if s.services else ""
    service = slug(label)
    first_src = s.sources_used[0] if s.sources_used else None
    action = {"transfere": "transfert_humain", "a_rappeler": "rappel_conseiller", "lead_qualifie": "rappel_conseiller", "resolu": "aucune"}[outcome]
    who = s.lead["name"] or "Un appelant"
    parts = [f"{who} a appelé : {MOTIVES.get(motive, motive).lower()}"]
    show_label = label if label and slug(label) != slug(MOTIVES.get(motive, "")) else ""
    if show_label:
        parts[0] += f" ({label.lower()})"
    if s.lead["budget"]:
        parts.append(f"Budget évoqué : {s.lead['budget']:,} FCFA".replace(",", " "))
    if outcome == "transfere":
        parts.append(f"Transféré à un conseiller ({s.handoff['reason']})")
    elif action == "rappel_conseiller":
        parts.append("Rappel conseiller à effectuer" + (f" au {s.lead['phone']}" if s.lead["phone"] else " (aucun numéro recueilli)"))
    return {
        "appelant": s.lead["name"] or None,
        "telephone": s.lead["phone"] or None,
        "email": s.lead["email"] or None,
        "motif": motive,
        "service": service or None,
        "service_label": show_label or None,
        "urgence": urgency,
        "budget_evoque": s.lead["budget"],
        "action": action,
        "source": f"{first_src['document']}#p{first_src['page']}" if first_src else None,
        "resume": ". ".join(parts) + ".",
        "questions_sans_reponse": list(getattr(s, "unanswered", [])),
        "hors_horaires": s.off_hours,
        "_outcome": outcome,
    }


def valid_llm_summary(d: dict) -> bool:
    return (
        isinstance(d.get("resume"), str)
        and d.get("motif") in MOTIVES
        and d.get("urgence") in URGENCY
        and (d.get("service") is None or isinstance(d.get("service"), str))
    )


async def summarize(s: CallSession) -> tuple[dict, str]:
    """Return (summary, outcome). Outcome and contact fields are deterministic; the LLM only enriches text fields."""
    base = heuristic(s)
    if llm.enabled and len(s.transcript) > 1:
        convo = "\n".join(f"{'Client' if e['role']=='caller' else 'Agent'}: {e['text']}" for e in s.transcript)
        system = (
            "Tu résumes un appel téléphonique client pour un tableau de bord commercial. Réponds en JSON strict avec les clés : "
            f'"resume" (2 phrases max), "motif" (un de {sorted(MOTIVES)}), "service" (slug ou null), "urgence" (normale|haute|basse). '
            "N'invente aucune information absente de la conversation."
        )
        try:
            d = await llm.chat_json(get_settings().model_summary, system, convo, max_tokens=800)
            if valid_llm_summary(d):
                base.update(resume=d["resume"], motif=d["motif"], service=d.get("service") or base["service"], urgence=d["urgence"])
                base["resume_source"] = "llm"
        except LLMError:
            base["resume_source"] = "heuristique"
    else:
        base["resume_source"] = "heuristique"
    outcome = base.pop("_outcome")
    return base, outcome
