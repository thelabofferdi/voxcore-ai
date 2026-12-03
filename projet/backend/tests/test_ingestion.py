"""Robust ingestion: many formats, OCR, observable pipeline, memory library."""
import io
import json
import zipfile

import pytest
from PIL import Image, ImageDraw, ImageFont

from conftest import SAMPLES, signup, upload_samples


def up(client, h, name, data):
    r = client.post("/api/documents", headers=h, files={"files": (name, data)})
    assert r.status_code == 200, r.text
    return r.json()["documents"]


def font(sz=44):
    try:
        return ImageFont.truetype("/usr/share/fonts/opentype/inter/Inter-Regular.otf", sz)
    except OSError:
        return ImageFont.load_default()


def text_png(lines, rotate=0):
    im = Image.new("RGB", (1300, 120 + 90 * len(lines)), "white")
    d = ImageDraw.Draw(im)
    for i, ln in enumerate(lines):
        d.text((60, 60 + i * 90), ln, fill="black", font=font())
    if rotate:
        im = im.rotate(rotate, expand=True, fillcolor="white")
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


def chunks_of(client, h, doc_id):
    return client.get(f"/api/documents/{doc_id}/chunks", headers=h).json()


def test_pipeline_is_observable_and_complete(client, tenant):
    h, _, _ = tenant
    d = up(client, h, "tarifs_campagnes_2026.pdf", open(f"{SAMPLES}/tarifs_campagnes_2026.pdf", "rb").read())[0]
    full = client.get(f"/api/documents/{d['id']}", headers=h).json()
    keys = [s["key"] for s in full["pipeline"]]
    assert keys == ["reception", "detection", "texte", "images", "tables", "nettoyage", "decoupage", "faits", "indexation", "base", "memoire"]
    assert all(s["status"] in ("done", "skipped") for s in full["pipeline"])
    assert full["pipeline"][2]["metrics"]["blocs"] > 0 and full["pipeline"][6]["metrics"]["extraits"] == full["chunk_count"]
    assert full["page_index"] and full["facts_by_kind"]["Prix"] >= 5
    layout = client.get(f"/api/documents/{d['id']}/layout", headers=h).json()
    assert layout and {"p", "r", "k", "c"} <= set(layout[0])


def test_ocr_reads_a_photographed_price_list(client, tenant):
    h, _, _ = tenant
    d = up(client, h, "photo_tarifs.png", text_png(["Tarifs Atelier Soleil", "Coupe homme : 3 500 FCFA", "Tresses africaines : 15 000 FCFA", "Ouvert de 9 h à 19 h"]))[0]
    assert d["status"] == "indexed" and d["kind"] == "png"
    full = client.get(f"/api/documents/{d['id']}", headers=h).json()
    ocr_stage = next(s for s in full["pipeline"] if s["key"] == "images")
    assert ocr_stage["status"] == "done" and ocr_stage["metrics"]["pages lues par OCR"] == 1
    text = " ".join(c["text"] for c in chunks_of(client, h, d["id"]))
    assert "3 500" in text and "15 000" in text
    assert chunks_of(client, h, d["id"])[0]["kind"] == "ocr" and chunks_of(client, h, d["id"])[0]["confidence"] > 70
    facts = client.get("/api/memory/facts?kind=prix", headers=h).json()
    assert {"3 500 FCFA", "15 000 FCFA"} <= {f["value"] for f in facts}


def test_ocr_fixes_sideways_photo(client, tenant):
    h, _, _ = tenant
    d = up(client, h, "tourne.png", text_png(["Conditions de livraison", "La livraison est gratuite à Cotonou", "au dessus de 20 000 FCFA d'achat."], rotate=90))[0]
    assert d["status"] == "indexed", d["error"]
    assert "gratuite" in " ".join(c["text"] for c in chunks_of(client, h, d["id"])).lower()


def test_scanned_pdf_goes_through_ocr(client, tenant):
    h, _, _ = tenant
    d = up(client, h, "conditions_generales_scan.pdf", open(f"{SAMPLES}/conditions_generales_scan.pdf", "rb").read())[0]
    assert d["status"] == "indexed" and d["stats"]["ocr_pages"] == 1
    assert "acompte" in chunks_of(client, h, d["id"])[0]["text"].lower()


def test_unreadable_image_fails_cleanly(client, tenant):
    h, _, _ = tenant
    blank = io.BytesIO()
    Image.new("RGB", (900, 600), "white").save(blank, "PNG")
    d = up(client, h, "vide.png", blank.getvalue())[0]
    assert d["status"] == "failed" and "texte lisible" in d["error"]
    stages = client.get(f"/api/documents/{d['id']}", headers=h).json()["pipeline"]
    assert any(s["status"] == "failed" for s in stages) and all(s["status"] != "running" and s["status"] != "pending" for s in stages)


def test_many_formats(client, tenant):
    h, _, _ = tenant
    import openpyxl
    from pptx import Presentation

    # xlsx: header-aware, currency column becomes a real price fact
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Tarifs"
    ws.append(["Service", "Prix (FCFA)"]); ws.append(["Audit réseaux sociaux", 90000]); ws.append(["Atelier formation", 120000])
    b = io.BytesIO(); wb.save(b)
    d = up(client, h, "grille.xlsx", b.getvalue())[0]
    assert d["status"] == "indexed" and "90 000 FCFA" in chunks_of(client, h, d["id"])[0]["text"]
    # pptx
    prs = Presentation(); s = prs.slides.add_slide(prs.slide_layouts[1]); s.shapes.title.text = "Offre d'été"; s.placeholders[1].text = "Réduction de 20 % sur les packs jusqu'au 30 août 2026."
    b = io.BytesIO(); prs.save(b)
    d = up(client, h, "offre.pptx", b.getvalue())[0]
    assert d["status"] == "indexed" and d["page_label"] == "diapositive" and "20 %" in chunks_of(client, h, d["id"])[0]["text"]
    # csv in cp1252 with semicolons (Excel export)
    d = up(client, h, "contacts.csv", "Ville;Téléphone\nCotonou;+229 01 21 30 00 00\nLomé;+228 90 12 34 56\n".encode("cp1252"))[0]
    assert d["status"] == "indexed" and "Lomé" in chunks_of(client, h, d["id"])[0]["text"]
    # json list of objects
    d = up(client, h, "offres.json", json.dumps([{"offre": "Pack A", "prix": "50 000 FCFA"}, {"offre": "Pack B", "prix": "80 000 FCFA"}]).encode())[0]
    assert d["status"] == "indexed" and "80 000 FCFA" in chunks_of(client, h, d["id"])[0]["text"]
    bad = up(client, h, "casse.json", b"{not json")[0]
    assert bad["status"] == "failed" and "JSON" in bad["error"]
    # rtf
    d = up(client, h, "note.rtf", rb"{\rtf1\ansi Horaires\par Ouvert du lundi au samedi de 9 h \'e0 17 h.\par }")[0]
    assert d["status"] == "indexed" and "17 h" in chunks_of(client, h, d["id"])[0]["text"]
    # eml with body
    eml = b"From: a@b.bj\nSubject: Offre fournisseur\nContent-Type: text/plain; charset=utf-8\n\nBonjour, notre carton de 100 unites coute 25 000 FCFA.\n"
    d = up(client, h, "mail.eml", eml)[0]
    assert d["status"] == "indexed" and "25 000" in " ".join(c["text"] for c in chunks_of(client, h, d["id"]))
    # odt
    odt = io.BytesIO()
    with zipfile.ZipFile(odt, "w") as z:
        z.writestr("mimetype", "application/vnd.oasis.opendocument.text")
        z.writestr("content.xml", '<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:h text:outline-level="1">Livraison</text:h><text:p>Livraison sous 48 heures à Porto-Novo.</text:p></office:text></office:body></office:document-content>')
    d = up(client, h, "doc.odt", odt.getvalue())[0]
    assert d["status"] == "indexed" and d["kind"] == "odt" and "48 heures" in chunks_of(client, h, d["id"])[0]["text"]


def test_format_is_detected_from_bytes_not_extension(client, tenant):
    h, _, _ = tenant
    d = up(client, h, "faux.txt", open(f"{SAMPLES}/tarifs_campagnes_2026.pdf", "rb").read())[0]
    assert d["kind"] == "pdf" and d["status"] == "indexed"
    old = up(client, h, "vieux.doc", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 100)[0]
    assert old["status"] == "failed" and "DOCX" in old["error"]


def test_zip_is_expanded_and_duplicates_rejected(client, tenant):
    h, _, _ = tenant
    z = io.BytesIO()
    with zipfile.ZipFile(z, "w") as zz:
        zz.writestr("a/faq.txt", "Horaires\nNous ouvrons de 8 h à 18 h du lundi au vendredi.")
        zz.writestr("b/zones.txt", "Zones\nNous livrons à Cotonou et Abomey-Calavi uniquement.")
        zz.writestr("__MACOSX/x", "junk")
    docs = up(client, h, "pack.zip", z.getvalue())
    assert len(docs) == 2 and all(d["status"] == "indexed" for d in docs)
    again = up(client, h, "copie.txt", b"Horaires\nNous ouvrons de 8 h \xc3\xa0 18 h du lundi au vendredi.")
    # identical bytes -> duplicate
    same = up(client, h, "faq_bis.txt", "Horaires\nNous ouvrons de 8 h à 18 h du lundi au vendredi.".encode())
    assert same[0]["status"] == "failed" and "déjà dans la mémoire" in same[0]["error"]


def test_chunk_controls_change_what_the_agent_knows(client, tenant):
    h, tok, _ = tenant
    d = up(client, h, "offre.txt", "Promotion\nLa promotion de rentrée offre 15 % de réduction sur le pack logo.".encode())[0]
    c = chunks_of(client, h, d["id"])[0]
    r = client.get("/api/memory/search?q=promotion de rentrée réduction", headers=h).json()
    assert r["answerable"] and "15 %" in r["hits"][0]["excerpt"]
    # fix an OCR-style error by editing the text
    client.patch(f"/api/chunks/{c['id']}", headers=h, json={"text": "La promotion de rentrée offre 25 % de réduction sur le pack logo."})
    assert "25 %" in client.get("/api/memory/search?q=promotion de rentrée réduction", headers=h).json()["hits"][0]["excerpt"]
    facts = client.get("/api/memory/facts?kind=pourcentage", headers=h).json()
    assert [f["value"] for f in facts] == ["25 %"]
    # disabling removes it from the agent's memory
    client.patch(f"/api/chunks/{c['id']}", headers=h, json={"enabled": False})
    assert not client.get("/api/memory/search?q=promotion de rentrée réduction", headers=h).json()["answerable"]
    ov = client.get("/api/memory/overview", headers=h).json()
    assert ov["disabled_chunks"] == 1 and ov["documents"] == 1


def test_page_images_need_a_scoped_token(client):
    ha, _, _ = signup(client, "Agence A")
    hb, _, _ = signup(client, "Agence B")
    d = up(client, ha, "tarifs_campagnes_2026.pdf", open(f"{SAMPLES}/tarifs_campagnes_2026.pdf", "rb").read())[0]
    full = client.get(f"/api/documents/{d['id']}", headers=ha).json()
    ok = client.get(f"/api/documents/{d['id']}/pages/1/image?t={full['image_token']}&w=600")
    assert ok.status_code == 200 and ok.headers["content-type"] == "image/webp"
    assert client.get(f"/api/documents/{d['id']}/pages/1/image?t=garbage").status_code == 401
    other = client.get(f"/api/documents/{up(client, hb, 'x.txt', b'Bonjour le monde entier ici')[0]['id']}", headers=hb).json()
    assert client.get(f"/api/documents/{d['id']}/pages/1/image?t={other['image_token']}").status_code == 401  # token of another document/tenant
    assert client.get(f"/api/documents/{d['id']}/pages/9/image?t={full['image_token']}").status_code == 404


def test_reindex_reruns_the_pipeline(client, tenant):
    h, _, _ = tenant
    d = up(client, h, "faq.txt", "Horaires\nNous ouvrons de 8 h à 18 h.".encode())[0]
    client.post(f"/api/documents/{d['id']}/reindex", headers=h)
    after = client.get(f"/api/documents/{d['id']}", headers=h).json()
    assert after["status"] == "indexed" and after["chunk_count"] == 1 and len(chunks_of(client, h, d["id"])) == 1


@pytest.mark.parametrize("url", ["http://127.0.0.1/admin", "http://localhost:8000/api/health", "http://169.254.169.254/latest/meta-data", "http://10.0.0.5/", "file:///etc/passwd"])
def test_url_import_blocks_internal_targets(client, tenant, url):
    h, _, _ = tenant
    r = client.post("/api/documents/url", headers=h, json={"url": url})
    assert r.status_code == 422
