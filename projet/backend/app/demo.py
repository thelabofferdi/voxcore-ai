"""Guided demo: a fictional 'Agence Étoile' workspace with documents and ~30 days of realistic calls.

The calls are not hard-coded rows: scripted caller lines are replayed through the real conversation
engine on a simulated clock, so transcripts, sources, summaries and outcomes are what the product
would actually produce.
"""
import random
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from .agent import CallSession, default_greeting
from .config import LOCAL_TZ
from .llm import offline
from .db import AgentConfig, CallLink, Tenant
from .routes_links import new_slug
from .services import agent_cfg, clone_knowledge, create_tenant, finalize_call, load_index, queue_document, tenant_dict

SAMPLES = Path(__file__).resolve().parents[1] / "sample_docs"
FIRST = ["Koffi", "Awa", "Serge", "Céline", "Kossi", "Afi", "Mawuli", "Yaovi", "Adjoa", "Codjo", "Sênami", "Hermann", "Fatou", "Rodrigue", "Nadège", "Kokou", "Mariam", "Constant", "Judith", "Eric"]
LAST = ["Agbo", "Dossou", "Mensah", "Hounkpatin", "Amoussou", "Tchalla", "Adjovi", "Sossou", "Gnonlonfoun", "Akakpo", "Zinsou", "Badarou", "Houessou", "Kpadonou", "Lawson"]

SCENARIOS = [  # (weight, caller lines with {name}/{phone} placeholders)
    (24, ["Bonjour, je voudrais savoir combien coûte une campagne vidéo.", "Oui volontiers", "Je m'appelle {name}, mon numéro est {phone}", "Merci, au revoir"]),
    (10, ["J'ai un budget de {budget} FCFA pour une campagne vidéo, c'est possible ?", "Oui", "Moi c'est {name}, {phone}", "Merci au revoir"]),
    (14, ["Vous êtes ouverts jusqu'à quelle heure ?", "Merci, au revoir"]),
    (9, ["Quel est le délai pour une identité visuelle ?", "Merci beaucoup"]),
    (8, ["Combien coûte la gestion des réseaux sociaux ?", "Non merci"]),
    (6, ["Comment peut-on payer ?", "Merci, au revoir"]),
    (6, ["Vous faites de la photo produit ?", "Je m'appelle {name}, mon numéro est {phone}"]),
    (3, ["Vous faites du développement de site web ?", "Je suis {name}, {phone}"]),
    (4, ["Bonjour, j'ai un litige sur ma facture, je veux parler à quelqu'un"]),
    (3, ["Je veux parler à un conseiller s'il vous plaît"]),
    (4, ["Vous livrez à Lomé ?", "D'accord merci"]),
]


def _when(rng: random.Random, now: datetime) -> datetime:
    day = now - timedelta(days=rng.randint(0, 29))
    if rng.random() < 0.4:  # off-hours: evenings, early morning, weekends (the landing quotes 35-45 %)
        hour = rng.choice([6, 7, 18, 19, 19, 20, 20, 21, 22]) if rng.random() < 0.7 else rng.randint(9, 17)
        if hour >= 9:
            day += timedelta(days=(5 - day.astimezone(LOCAL_TZ).weekday()) % 7 or 1)
    else:  # office hours with a 11h-15h peak
        hour = rng.choice([8, 9, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 16, 17])
    local = day.astimezone(LOCAL_TZ).replace(hour=hour, minute=rng.randint(0, 59), second=rng.randint(0, 59), microsecond=0)
    return min(local.astimezone(timezone.utc), now - timedelta(minutes=3))


async def _fill_calls(db: Session, tenant, links: list, n_calls: int, seed: int) -> None:
    with offline():
        await _fill_calls_inner(db, tenant, links, n_calls, seed)


async def _fill_calls_inner(db: Session, tenant, links: list, n_calls: int, seed: int) -> None:
    rng = random.Random(seed)
    index, conf, tdict = load_index(db, tenant.id), agent_cfg(db, tenant.id), tenant_dict(tenant)
    now = datetime.now(timezone.utc)
    weights = [w for w, _ in SCENARIOS]
    used_names: set[str] = set()
    for _ in range(n_calls):
        when = _when(rng, now)
        clock_state = {"t": when}
        lines = rng.choices(SCENARIOS, weights)[0][1]
        name = f"{rng.choice(FIRST)} {rng.choice(LAST)}"
        while name in used_names:
            name = f"{rng.choice(FIRST)} {rng.choice(LAST)}"
        used_names.add(name)
        phone = "01 97 " + " ".join(f"{rng.randint(0, 99):02d}" for _ in range(3))
        budget = f"{rng.choice([100, 150, 200, 250, 300, 400]) * 1000:,}".replace(",", " ")
        link = rng.choices(links, [5, 3, 2][: len(links)])[0] if links else None
        s = CallSession(conf, index, tdict, source="link" if link else "demo", clock=lambda: clock_state["t"])
        s.greet()
        for ln in lines:
            clock_state["t"] += timedelta(seconds=rng.randint(9, 34))
            await s.turn(ln.format(name=name, phone=phone, budget=budget))
        clock_state["t"] += timedelta(seconds=rng.randint(4, 12))
        call = await finalize_call(db, tenant.id, s, link_id=link.id if link else None)
        if call.outcome in ("a_rappeler", "lead_qualifie") and (now - when).days >= 2:
            call.callback_done = rng.random() < 0.85  # old callbacks are mostly done; fresh ones stay open
    db.commit()


async def ensure_public_demo(db: Session) -> Tenant:
    """The always-on workspace behind the landing page's 'talk to the agent' button (slug 'demo')."""
    t = db.scalar(select(Tenant).where(Tenant.keep.is_(True), Tenant.is_demo.is_(True)))
    if t:
        return t
    t, _u = create_tenant(db, "Agence Étoile", f"public-{secrets.token_hex(4)}@voxcore.demo", secrets.token_urlsafe(18), "Cotonou", demo=True)
    t.keep = True
    cfg = db.get(AgentConfig, t.id)
    cfg.agent_name, cfg.tone, cfg.handoff_number = "Jako", "prospection", "+229 01 21 30 00 00"
    cfg.greeting = default_greeting("Jako", "Agence Étoile")
    db.commit()
    for f in sorted(SAMPLES.iterdir()):
        queue_document(db, t.id, f.name, f.read_bytes(), inline=True)
    link = CallLink(tenant_id=t.id, slug="demo", label="Démo publique")
    db.add(link)
    db.commit()
    await _fill_calls(db, t, [link], 40, seed=7)
    return t


async def seed_demo(db: Session, n_calls: int = 110) -> tuple[str, str, str]:
    """A fresh private copy of the demo workspace for one visitor (knowledge cloned, calls replayed through the real engine)."""
    src = await ensure_public_demo(db)
    email, password = f"demo-{secrets.token_hex(4)}@voxcore.demo", secrets.token_urlsafe(9)
    tenant, _user = create_tenant(db, "Agence Étoile", email, password, "Cotonou", demo=True)
    cfg = db.get(AgentConfig, tenant.id)
    cfg.agent_name, cfg.tone, cfg.handoff_number, cfg.greeting = "Jako", "prospection", "+229 01 21 30 00 00", default_greeting("Jako", "Agence Étoile")
    clone_knowledge(db, src.id, tenant.id)
    links = [CallLink(tenant_id=tenant.id, slug=new_slug(db) + str(i), label=lbl) for i, lbl in enumerate(["Site web", "Carte de visite", "Statut WhatsApp"])]
    db.add_all(links)
    db.commit()
    await _fill_calls(db, tenant, links, n_calls, seed=2026)
    return email, password, tenant.id
