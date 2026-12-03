"""Generates the fictional 'Agence Étoile' documents used by the guided demo and the tests."""
import io
import zipfile
from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer

OUT = Path(__file__).resolve().parents[1] / "sample_docs"
OUT.mkdir(exist_ok=True)

# ---------- PDF: grille tarifaire
ss = getSampleStyleSheet()
h1 = ParagraphStyle("h1", parent=ss["Heading1"], fontSize=18, spaceAfter=10)
h2 = ParagraphStyle("h2", parent=ss["Heading2"], fontSize=13, spaceBefore=12, spaceAfter=4)
body = ParagraphStyle("b", parent=ss["BodyText"], fontSize=10.5, leading=15, spaceAfter=6)
doc = SimpleDocTemplate(str(OUT / "tarifs_campagnes_2026.pdf"), pagesize=A4, title="Grille tarifaire 2026")
doc.build(
    [
        Paragraph("Grille tarifaire 2026 Agence Étoile", h1),
        Paragraph("Campagnes vidéo", h2),
        Paragraph("Les campagnes vidéo démarrent à 150 000 FCFA avec la formule Essentiel.", body),
        Paragraph("Formule Essentiel : 150 000 FCFA. Un film de 30 secondes, une demi-journée de tournage et 2 séries de modifications.", body),
        Paragraph("Formule Standard : 300 000 FCFA. Un film de 60 secondes, une journée de tournage, 3 séries de modifications et les sous-titres inclus.", body),
        Paragraph("Formule Signature : 550 000 FCFA. Un film de 90 secondes, deux jours de tournage, une musique originale et une diffusion planifiée sur les réseaux sociaux.", body),
        PageBreak(),
        Paragraph("Community management", h2),
        Paragraph("La gestion mensuelle de deux réseaux sociaux coûte 120 000 FCFA par mois, avec 12 publications par mois.", body),
        Paragraph("Un réseau social supplémentaire coûte 40 000 FCFA par mois.", body),
        Paragraph("Identité visuelle", h2),
        Paragraph("La création d'un logo et d'une charte graphique coûte 200 000 FCFA. Le délai de livraison est de 10 jours ouvrés.", body),
        Paragraph("Conditions", h2),
        Paragraph("Tous les prix sont en FCFA, hors taxes. Un devis personnalisé est établi par un conseiller sur demande.", body),
    ]
)

# ---------- TXT: FAQ
(OUT / "faq_clients_agence.txt").write_text(
    """Horaires d'ouverture
Nos bureaux sont ouverts du lundi au vendredi, de 8 h à 18 h. Nous sommes fermés le samedi et le dimanche.

Zones couvertes
Nous intervenons à Cotonou, à Abomey-Calavi et à Lomé.

Délais de production
Une campagne vidéo est livrée entre 5 et 10 jours ouvrés après la validation du brief. Une identité visuelle demande 10 jours ouvrés.

Modalités de paiement
Nous demandons un acompte de 50 % à la commande et le solde à la livraison. Le paiement se fait par virement ou par Mobile Money.

Prise de rendez-vous
Pour un rendez-vous ou un devis personnalisé, un conseiller rappelle le client dans la journée ouvrée suivante.
""",
    encoding="utf-8",
)

# ---------- DOCX: procédures SAV
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def p(t: str) -> str:
    return f"<w:p><w:r><w:t xml:space=\"preserve\">{t}</w:t></w:r></w:p>"


paras = [
    p("Procédure de réclamation"),
    p("Toute réclamation est transmise à la responsable de clientèle sous 24 heures ouvrées."),
    p("Le client reçoit une réponse écrite dans un délai de 3 jours ouvrés."),
    p("Remboursement"),
    p("Un remboursement n'est étudié que dans les 7 jours suivant la livraison, sur demande écrite et après accord de la direction."),
]
with zipfile.ZipFile(OUT / "procedure_sav.docx", "w") as z:
    z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    z.writestr("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr("word/document.xml", f'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="{W}"><w:body>{"".join(paras)}</w:body></w:document>')
print("ok", [f.name for f in OUT.iterdir()])

# ---------- extra formats used by the demo: XLSX price list, HTML page, scanned promo (PNG), scanned conditions (image-only PDF)
import random
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import openpyxl

wb = openpyxl.Workbook()
ws = wb.active
ws.title = "Impression & supports"
ws.append(["Produit", "Quantité", "Prix (FCFA)", "Délai"])
for row in [("Flyers A5", "500 pièces", 45000, "3 jours"), ("Bâche 3 x 2 m", "1 pièce", 60000, "2 jours"), ("Cartes de visite", "200 pièces", 18000, "2 jours"), ("T-shirts floqués", "50 pièces", 175000, "7 jours")]:
    ws.append(list(row))
ws2 = wb.create_sheet("Réseaux sociaux")
ws2.append(["Pack", "Publications par mois", "Prix mensuel (FCFA)"])
ws2.append(["Démarrage", 8, 80000])
ws2.append(["Croissance", 20, 190000])
wb.save(OUT / "catalogue_impression.xlsx")

(OUT / "a_propos_agence.html").write_text(
    """<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>À propos — Agence Étoile</title></head><body>
<nav>Accueil Contact</nav><main><h1>Agence Étoile, agence de communication à Cotonou</h1>
<p>Fondée en 2019, l'agence accompagne les PME du Bénin et du Togo dans leur communication.</p>
<h2>Nous trouver</h2><p>Notre bureau est situé à Haie Vive, Cotonou. Le téléphone du standard est le +229 01 21 30 00 00 et l'adresse e-mail contact@agence-etoile.bj.</p>
<h2>Équipe</h2><p>Une équipe de 18 personnes : chefs de projet, graphistes, vidéastes et community managers.</p>
</main><footer>© 2026 Agence Étoile</footer></body></html>""",
    encoding="utf-8",
)


def _font(size):
    for f in ("/usr/share/fonts/opentype/inter/Inter-Regular.otf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(f, size)
        except OSError:
            continue
    return ImageFont.load_default()


def scan_look(img: Image.Image, angle: float = 0.0, seed: int = 1) -> Image.Image:
    rnd = random.Random(seed)
    img = img.convert("L").rotate(angle, expand=True, fillcolor=235)
    px = img.load()
    for _ in range(img.width * img.height // 60):
        x, y = rnd.randrange(img.width), rnd.randrange(img.height)
        px[x, y] = max(0, min(255, px[x, y] + rnd.randint(-40, 25)))
    return img.filter(ImageFilter.GaussianBlur(0.6)).convert("RGB")


def poster(lines, size=(1240, 1000), title_size=64, body_size=38):
    im = Image.new("RGB", size, (250, 247, 240))
    d = ImageDraw.Draw(im)
    y = 80
    for i, ln in enumerate(lines):
        f = _font(title_size if i == 0 else body_size)
        d.text((80, y), ln, font=f, fill=(25, 25, 40))
        y += (title_size + 40) if i == 0 else body_size + 26
    return im


poster_im = poster(
    ["PROMOTION DE DÉCEMBRE", "Pack Lancement : logo, charte graphique", "et kit de communication complet.", "Prix : 750 000 FCFA au lieu de 890 000 FCFA.", "Offre valable jusqu'au 31 décembre 2026.", "Réservation au +229 01 21 30 00 00"]
)
scan_look(poster_im, 1.2, 3).save(OUT / "affiche_promo_decembre.png")

cg = poster(
    ["Conditions générales (extrait)", "Article 1. Un acompte de 50 % est exigé à la commande.", "Article 2. Les modifications supplémentaires sont", "facturées 25 000 FCFA par série.", "Article 3. Toute annulation après le tournage ne donne", "lieu à aucun remboursement de l'acompte."],
    size=(1240, 1100), title_size=50, body_size=34,
)
scanned = scan_look(cg, -0.8, 5)
import pymupdf

pdf = pymupdf.open()
page = pdf.new_page(width=595, height=842)
buf = io.BytesIO() if False else None
scanned.save(OUT / "_scan.png")
page.insert_image(pymupdf.Rect(30, 40, 565, 560), filename=str(OUT / "_scan.png"))
pdf.save(OUT / "conditions_generales_scan.pdf")
(OUT / "_scan.png").unlink()
print("extra ok", sorted(f.name for f in OUT.iterdir()))
