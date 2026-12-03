"""The three acceptance cases of the brief (section 7.3) + acceptance criteria, end to end over the real WebSocket."""
import json
import re

from app.agent import norm_numbers
from conftest import talk, upload_samples


def test_case1_price_is_sourced_150000(client, tenant):
    h, tok, _ = tenant
    upload_samples(client, h)
    msgs, call = talk(client, tok, ["Quel est le tarif d'une campagne vidéo ?"])
    a = msgs[0]
    assert "150 000 FCFA" in a["text"]
    assert a["sources"] and a["sources"][0]["document"] == "tarifs_campagnes_2026.pdf"
    assert a["sources"][0]["page"] == 1
    # acceptance: no figure absent from the cited excerpts
    cited = " ".join(s["excerpt"] for s in a["sources"])
    spoken = a["text"].split("Souhaitez")[0]
    assert norm_numbers(spoken) <= norm_numbers(cited)
    assert call["summary"]["motif"] == "demande_devis"
    assert json.dumps(call["summary"])  # valid JSON


def test_case2_out_of_scope_creates_callback(client, tenant):
    h, tok, _ = tenant
    upload_samples(client, h)
    msgs, call = talk(client, tok, ["Vous faites de la photo produit ?", "Je m'appelle Awa Dossou, mon numéro est 01 97 12 34 56"])
    assert msgs[0]["action"] == "out_of_scope" and msgs[0]["flag"] == "hors_perimetre"
    assert not re.search(r"\d{3}", msgs[0]["text"])  # no invented figure
    assert call["outcome"] == "a_rappeler"
    assert call["caller_name"] == "Awa Dossou" and call["caller_phone"] == "0197123456"
    assert call["summary"]["action"] == "rappel_conseiller"


def test_case3_handoff_to_agency_number(client, tenant):
    h, tok, _ = tenant
    upload_samples(client, h)
    client.put("/api/agent", headers=h, json={"agent_name": "Clara", "company_display": "Agence Test", "handoff_number": "+229 01 21 30 00 00"})
    msgs, call = talk(client, tok, ["Bonjour, quel est le prix d'une campagne vidéo ?", "Je veux parler à quelqu'un"])
    ho = next(m for m in msgs if m["type"] == "handoff")
    assert ho["number"] == "+229 01 21 30 00 00"
    assert "campagne" in ho["context"].lower()  # context travels with the transfer
    assert call["outcome"] == "transfere"
