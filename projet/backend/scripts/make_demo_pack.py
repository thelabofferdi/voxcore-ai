"""Pack démo « Agence Étoile » : DOCX + XLSX détaillés, prêts à être ré-ingérés dans le compte démo.

Lancement (conteneur api, repo monté dans /srv) :
    kiri compose -f docker-compose.dev.yml exec api python /srv/scripts/make_demo_pack.py

Sortie : backend/demo_pack/
"""
import zipfile
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

OUT = Path(__file__).resolve().parents[1] / "demo_pack"
OUT.mkdir(exist_ok=True)

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def _esc(t: str) -> str:
    return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _run(t: str, bold: bool = False, size: int = 22) -> str:
    b = "<w:b/>" if bold else ""
    sz = f'<w:sz w:val="{size}"/><w:szCs w:val="{size}"/>'
    return f'<w:r><w:rPr>{b}<w:sz w:val="{size}"/></w:rPr><w:t xml:space="preserve">{_esc(t)}</w:t></w:r>'


def _p(t: str, bold: bool = False, size: int = 22, space_after: int = 120) -> str:
    return (
        f'<w:p><w:pPr><w:spacing w:after="{space_after}"/></w:pPr>{_run(t, bold, size)}</w:p>'
    )


def write_docx(path: Path, title: str, blocks: list[tuple[str, str]]) -> None:
    """blocks : liste de (kind, texte) avec kind in {"h1", "h2", "p", "bullet"}."""
    sizes = {"h1": 36, "h2": 28, "p": 22, "bullet": 22}
    paras = [_p(title, bold=True, size=40, space_after=240)]
    for kind, text in blocks:
        if kind == "bullet":
            paras.append(
                f'<w:p><w:pPr><w:spacing w:after="80"/><w:ind w:left="480"/></w:pPr>{_run("•  " + text, size=sizes[kind])}</w:p>'
            )
        else:
            paras.append(_p(text, bold=(kind in ("h1", "h2")), size=sizes[kind], space_after=160 if kind == "h2" else 120))
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr("word/document.xml", f'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="{W}"><w:body>{"".join(paras)}<w:sectPr/></w:body></w:document>')


# ============================================================ 01 — CATALOGUE
write_docx(
    OUT / "01_catalogue_prestations_2026.docx",
    "Catalogue des prestations 2026 — Agence Étoile",
    [
        ("h2", "Présentation de l'agence"),
        ("p", "Agence Étoile est une agence de communication fondée en 2019 à Cotonou. Notre équipe de 18 personnes accompagne les PME du Bénin et du Togo : chefs de projet, graphistes, vidéastes et community managers."),
        ("p", "Notre bureau est situé à Haie Vive, Cotonou. Standard : +229 01 21 30 00 00. E-mail : contact@agence-etoile.bj. Horaires : du lundi au vendredi, de 8 h à 18 h."),
        ("p", "Zones d'intervention : Cotonou, Abomey-Calavi et Lomé."),
        ("h2", "1. Identité visuelle"),
        ("p", "Création de logo et charte graphique complète (logo, couleurs, typographies, déclinaisons) : 200 000 FCFA, livré en 10 jours ouvrés."),
        ("p", "Refonte de logo existant : 120 000 FCFA, délai de 7 jours ouvrés."),
        ("bullet", "Pack Lancement (logo + charte + kit de communication complet) : 750 000 FCFA au lieu de 890 000 FCFA, offre valable jusqu'au 31 décembre 2026."),
        ("h2", "2. Campagnes vidéo"),
        ("bullet", "Formule Essentiel : 150 000 FCFA. Film de 30 secondes, demi-journée de tournage, 2 séries de modifications."),
        ("bullet", "Formule Standard : 300 000 FCFA. Film de 60 secondes, journée de tournage, 3 séries de modifications, sous-titres inclus."),
        ("bullet", "Formule Signature : 550 000 FCFA. Film de 90 secondes, deux jours de tournage, musique originale et diffusion planifiée sur les réseaux sociaux."),
        ("p", "Délai de livraison d'une campagne vidéo : entre 5 et 10 jours ouvrés après validation du brief."),
        ("h2", "3. Community management"),
        ("bullet", "Gestion mensuelle de deux réseaux sociaux : 120 000 FCFA par mois, avec 12 publications par mois."),
        ("bullet", "Chaque réseau social supplémentaire : 40 000 FCFA par mois."),
        ("bullet", "Pack Démarrage : 8 publications par mois à 80 000 FCFA par mois."),
        ("bullet", "Pack Croissance : 20 publications par mois à 190 000 FCFA par mois."),
        ("h2", "4. Impression et supports"),
        ("bullet", "Flyers A5, 500 pièces : 45 000 FCFA, délai 3 jours."),
        ("bullet", "Bâche 3 x 2 m : 60 000 FCFA, délai 2 jours."),
        ("bullet", "Cartes de visite, 200 pièces : 18 000 FCFA, délai 2 jours."),
        ("bullet", "T-shirts floqués, 50 pièces : 175 000 FCFA, délai 7 jours."),
        ("h2", "5. Web et mobile"),
        ("bullet", "Site vitrine : à partir de 400 000 FCFA, délai de 15 jours ouvrés."),
        ("bullet", "Site e-commerce : à partir de 900 000 FCFA, délai de 30 jours ouvrés."),
        ("bullet", "Maintenance mensuelle d'un site : 50 000 FCFA par mois."),
        ("h2", "6. Événementiel"),
        ("bullet", "Sonorisation d'une journée : 150 000 FCFA."),
        ("bullet", "Animation avec hôtesses pour une demi-journée : 120 000 FCFA."),
        ("h2", "Conditions communes"),
        ("p", "Tous les prix sont en FCFA, hors taxes. Un acompte de 50 % est exigé à la commande, le solde à la livraison. Paiement par virement ou Mobile Money. Un devis personnalisé est établi par un conseiller sur demande."),
    ],
)

# ============================================================ 02 — SAV
write_docx(
    OUT / "02_procedure_sav_reclamations.docx",
    "Procédure SAV et réclamations — Agence Étoile",
    [
        ("h2", "Réception d'une réclamation"),
        ("p", "Toute réclamation (retard, qualité, erreur de livraison, litige sur une facture) est transmise à la responsable de clientèle sous 24 heures ouvrées après l'appel."),
        ("p", "Le client reçoit une réponse écrite dans un délai de 3 jours ouvrés."),
        ("h2", "Retard de livraison"),
        ("bullet", "Un retard de plus de 5 jours ouvrés sur une livraison ouvre droit à une remise de 10 % sur la prestation concernée."),
        ("bullet", "Au-delà de 10 jours ouvrés de retard, le client peut demander l'annulation de la commande avec remboursement intégral de l'acompte."),
        ("h2", "Remboursement"),
        ("p", "Un remboursement n'est étudié que dans les 7 jours suivant la livraison, sur demande écrite et après accord de la direction."),
        ("p", "Toute annulation après le début du tournage ne donne lieu à aucun remboursement de l'acompte."),
        ("h2", "Modifications"),
        ("p", "Chaque formule inclut un nombre défini de séries de modifications (2 pour Essentiel, 3 pour Standard). Toute série supplémentaire est facturée 25 000 FCFA."),
        ("h2", "Transfert vers un conseiller"),
        ("p", " Lorsqu'un client demande à parler à un conseiller ou à la direction, l'assistant note la demande avec le contexte de l'échange et un conseiller rappelle le client dans la journée ouvrée suivante."),
    ],
)

# ============================================================ 03 — CGV
write_docx(
    OUT / "03_conditions_generales_vente_2026.docx",
    "Conditions générales de vente 2026 — Agence Étoile",
    [
        ("h2", "Article 1 — Acompte"),
        ("p", "Un acompte de 50 % du montant total est exigé à la signature du devis. Aucun travail ne démarre avant réception de l'acompte."),
        ("h2", "Article 2 — Modifications"),
        ("p", "Les modifications demandées au-delà des séries incluses dans la formule sont facturées 25 000 FCFA par série supplémentaire."),
        ("h2", "Article 3 — Annulation"),
        ("p", "Toute annulation après le début du tournage ou de la production ne donne lieu à aucun remboursement de l'acompte. Avant production, l'acompte est remboursé à hauteur de 50 %."),
        ("h2", "Article 4 — Livraison et délais"),
        ("p", "Les délais annoncés courent à partir de la validation écrite du brief. La livraison se fait par e-mail ou par remise en main propre à notre bureau de Haie Vive, Cotonou."),
        ("h2", "Article 5 — Paiement"),
        ("p", "Le solde est exigible à la livraison. Paiement par virement bancaire ou par Mobile Money. Tout retard de paiement supérieur à 15 jours entraîne des pénalités de 5 % du solde restant dû."),
        ("h2", "Article 6 — Réclamations"),
        ("p", "Toute réclamation doit être adressée par écrit à contact@agence-etoile.bj dans les 7 jours suivant la livraison. Elle est traitée selon notre procédure SAV : accusé sous 24 heures ouvrées, réponse sous 3 jours ouvrés."),
        ("h2", "Article 7 — Données personnelles"),
        ("p", "Les coordonnées des clients (nom, téléphone, e-mail) sont conservées uniquement pour le suivi commercial et ne sont jamais cédées à des tiers."),
    ],
)

# ============================================================ 04 — FAQ
write_docx(
    OUT / "04_faq_clients.docx",
    "Questions fréquentes des clients — Agence Étoile",
    [
        ("h2", "Horaires d'ouverture"),
        ("p", "Nos bureaux sont ouverts du lundi au vendredi, de 8 h à 18 h. Nous sommes fermés le samedi et le dimanche."),
        ("h2", "Zones couvertes"),
        ("p", "Nous intervenons à Cotonou, à Abomey-Calavi et à Lomé."),
        ("h2", "Délais de production"),
        ("p", "Une campagne vidéo est livrée entre 5 et 10 jours ouvrés après la validation du brief. Une identité visuelle demande 10 jours ouvrés. Un site vitrine demande 15 jours ouvrés."),
        ("h2", "Modalités de paiement"),
        ("p", "Nous demandons un acompte de 50 % à la commande et le solde à la livraison. Le paiement se fait par virement ou par Mobile Money."),
        ("h2", "Prise de rendez-vous"),
        ("p", "Pour un rendez-vous ou un devis personnalisé, un conseiller rappelle le client dans la journée ouvrée suivante au numéro indiqué."),
        ("h2", "Contact"),
        ("p", "Standard : +229 01 21 30 00 00. E-mail : contact@agence-etoile.bj. Bureau : Haie Vive, Cotonou."),
    ],
)

# ============================================================ 05 — XLSX DÉTAILLÉ
wb = openpyxl.Workbook()
HEADER_FILL = PatternFill("solid", fgColor="2E1065")
HEADER_FONT = Font(bold=True, color="FFFFFF")
TITLE_FONT = Font(bold=True, size=13, color="2E1065")


def sheet(name: str, title: str, headers: list[str], rows: list[list], widths: list[int]) -> None:
    ws = wb.create_sheet(name) if wb.sheetnames != ["Sheet"] else wb.active
    ws.title = name
    ws.append([title])
    ws["A1"].font = TITLE_FONT
    ws.append(headers)
    for c in ws[2]:
        c.fill, c.font, c.alignment = HEADER_FILL, HEADER_FONT, Alignment(vertical="center")
    for row in rows:
        ws.append(list(row))
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "A3"


sheet(
    "Identité visuelle", "Identité visuelle — Agence Étoile (prix en FCFA)",
    ["Prestation", "Contenu", "Prix (FCFA)", "Délai"],
    [
        ["Logo + charte graphique", "Logo, couleurs, typographies, déclinaisons papeterie", 200000, "10 jours ouvrés"],
        ["Refonte de logo", "Modernisation d'un logo existant", 120000, "7 jours ouvrés"],
        ["Pack Lancement (promo)", "Logo, charte graphique et kit de communication complet — au lieu de 890 000 FCFA, jusqu'au 31/12/2026", 750000, "15 jours ouvrés"],
        ["Papeterie (500 cartes de visite)", "Conception + impression", 35000, "5 jours ouvrés"],
    ],
    [34, 60, 14, 18],
)
sheet(
    "Vidéo", "Campagnes vidéo — Agence Étoile (prix en FCFA)",
    ["Formule", "Contenu", "Prix (FCFA)", "Délai"],
    [
        ["Essentiel", "Film 30 s, demi-journée de tournage, 2 séries de modifications", 150000, "5 à 10 jours ouvrés"],
        ["Standard", "Film 60 s, journée de tournage, 3 séries de modifications, sous-titres inclus", 300000, "5 à 10 jours ouvrés"],
        ["Signature", "Film 90 s, 2 jours de tournage, musique originale, diffusion planifiée sur les réseaux", 550000, "10 jours ouvrés"],
        ["Série de modification supplémentaire", "Au-delà des séries incluses", 25000, "2 jours ouvrés"],
    ],
    [34, 62, 14, 20],
)
sheet(
    "Community management", "Community management — Agence Étoile (prix mensuels en FCFA)",
    ["Pack", "Détail", "Prix mensuel (FCFA)", "Engagement"],
    [
        ["2 réseaux sociaux", "12 publications par mois", 120000, "3 mois"],
        ["Réseau supplémentaire", "Par réseau social ajouté", 40000, "3 mois"],
        ["Démarrage", "8 publications par mois", 80000, "3 mois"],
        ["Croissance", "20 publications par mois", 190000, "3 mois"],
    ],
    [28, 44, 20, 14],
)
sheet(
    "Impression & supports", "Impression & supports — Agence Étoile (prix en FCFA)",
    ["Produit", "Quantité", "Prix (FCFA)", "Délai"],
    [
        ["Flyers A5", "500 pièces", 45000, "3 jours"],
        ["Bâche 3 x 2 m", "1 pièce", 60000, "2 jours"],
        ["Cartes de visite", "200 pièces", 18000, "2 jours"],
        ["T-shirts floqués", "50 pièces", 175000, "7 jours"],
        ["Affiches A2", "100 pièces", 55000, "4 jours"],
    ],
    [30, 16, 14, 12],
)
sheet(
    "Web & mobile", "Web & mobile — Agence Étoile (prix en FCFA)",
    ["Prestation", "Détail", "Prix (FCFA)", "Délai"],
    [
        ["Site vitrine", "Jusqu'à 5 pages, responsive, formulaire de contact", 400000, "15 jours ouvrés"],
        ["Site e-commerce", "Catalogue, panier, paiement Mobile Money", 900000, "30 jours ouvrés"],
        ["Maintenance mensuelle", "Mises à jour, sécurité, sauvegardes", 50000, "—"],
    ],
    [30, 52, 14, 18],
)
sheet(
    "Événementiel", "Événementiel — Agence Étoile (prix en FCFA)",
    ["Prestation", "Détail", "Prix (FCFA)", "Délai de préavis"],
    [
        ["Sonorisation", "Par journée", 150000, "7 jours"],
        ["Animation hôtesses", "Par demi-journée", 120000, "7 jours"],
        ["Pack lancement événement", "Sonorisation + hôtesses + supports imprimés", 350000, "14 jours"],
    ],
    [30, 48, 14, 18],
)
sheet(
    "Infos pratiques", "Agence Étoile — informations pratiques",
    ["Rubrique", "Détail"],
    [
        ["Horaires", "Lundi au vendredi, 8 h à 18 h. Fermé samedi et dimanche."],
        ["Adresse", "Haie Vive, Cotonou, Bénin"],
        ["Téléphone", "+229 01 21 30 00 00"],
        ["E-mail", "contact@agence-etoile.bj"],
        ["Zones d'intervention", "Cotonou, Abomey-Calavi, Lomé"],
        ["Paiement", "Acompte de 50 % à la commande, solde à la livraison. Virement ou Mobile Money."],
        ["Devis", "Devis personnalisé établi par un conseiller ; le client est rappelé dans la journée ouvrée suivante."],
        ["Réclamations", "Accusé sous 24 h ouvrées, réponse écrite sous 3 jours ouvrés (contact@agence-etoile.bj)."],
        ["Année de fondation", "2019 — équipe de 18 personnes"],
    ],
    [26, 80],
)
wb.save(OUT / "05_tarifs_detaillees_2026.xlsx")

print("pack ok:", sorted(f.name for f in OUT.iterdir()))
