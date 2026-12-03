# VoxCore AI — Besoins extraits du canevas (équipe 4, RodiumAi Bootcamp)

Source : `Canevas_VoxCore.pdf` (30 novembre 2026). Ce document dit **ce que j'ai retenu**, **ce que j'en ai déduit** et **ce que le canevas ne tranche pas**.

## 1. Le problème en une phrase

Les PME et agences de 15 à 50 salariés de Cotonou et Lomé perdent des prospects parce que leurs appels (hors horaires *et* aux heures de pointe) restent sans réponse, sans trace exploitable, et qu'aucun outil ne connaît leurs offres.

**Utilisateur** : Kévin, directeur de clientèle (34 ans), Cotonou/Lomé, smartphone + Excel + WhatsApp Business.
**Décideur / payeur** : le Directeur Général. **Prix plafond entendu en entretien : 25 000 FCFA/mois.**

## 2. Besoins fonctionnels (priorisés)

| # | Besoin (user story) | Origine dans le canevas | MVP | Livré |
|---|---|---|---|---|
| B1 | En tant que Kévin, je crée un espace entreprise isolé en < 1 min | §9, annexe C-1 | oui | oui |
| B2 | Je configure l'agent : nom, ton (accueil / prospection / SAV), voix, message d'accueil | §8.2 écran 2 | oui | oui (la voix est un réglage ; voir §5) |
| B3 | J'importe mes documents (tarifs, FAQ, procédures) et l'agent ne répond **qu'avec eux** | §7.2, §9 | oui | oui (PDF, DOCX, TXT, MD, CSV) |
| B4 | Je teste l'agent en direct dans le navigateur, avec interruptions | §8.2 écran 4, annexe A-4 | oui | oui (Chrome/Edge ; mode texte en secours) |
| B5 | Garde-fous : jamais de tarif inventé ; hors périmètre → refus + rappel programmé | §7.1, recette cas 2 | oui | oui, **testé** |
| B6 | Chaque appel laisse transcription + résumé JSON + coordonnées + extrait source | §6.1 (3), entretien 3 | oui | oui |
| B7 | Transfert vers un humain avec le contexte de la conversation | §6.1 (5), entretien 2, recette cas 3 | oui | oui (le contexte est transmis ; sur le lien d'appel, l'appelant reçoit le numéro de l'entreprise avec un bouton d'appel ; le transfert automatique d'un vrai appel téléphonique viendra avec la SIP) |
| B8 | Je vois d'un coup d'œil combien d'appels, quels motifs, quels leads, quoi rappeler | §6.1 (3), annexe C-5 | oui | oui |
| B9 | ~~Numéro de test entrant (SIP)~~ → **lien d'appel web partageable** : l'entreprise le génère, le diffuse (WhatsApp, site, carte), l'appelant parle à l'agent dans son navigateur | §9, **décision du 1er décembre** (la SIP n'est pas faisable pour l'instant) | oui | oui (liens multiples, QR code, pause/expiration/quota, statistiques par lien) |
| B10 | Campagnes sortantes, Google Calendar, portabilité des lignes vertes, Fon/Éwé | §6.1, §9 | non | non (volontairement) |

## 3. Besoins non fonctionnels

| Sujet | Exigence du canevas | État |
|---|---|---|
| Isolation multi-tenant | « une entreprise ne peut jamais lire les extraits d'une autre » (annexe B.3) | Appliquée dans chaque requête (filtre `tenant_id` + jointure document/tenant) et **testée** (lecture, modification, suppression, recherche, appel vocal). Row-Level Security PostgreSQL : **non faite** |
| Secrets | clés côté serveur uniquement | oui : aucune clé dans le build React, clé lue depuis l'environnement |
| Données | audio brut jamais conservé ; transcription + résumé avec rétention configurable | oui : aucun audio n'atteint le serveur ; purge à la rétention choisie (7 à 365 jours) |
| Anti-hallucination | « aucun chiffre absent des extraits » | oui : tout nombre prononcé est vérifié contre les extraits ; sinon repli sur la phrase source |
| Latence | 2 s entre fin de question et premier mot | **non mesurable** sans clé RodiumAi ; l'étape RAG locale prend quelques ms |
| Coût | quelques FCFA par appel de 3 min (annexe B.4) | **à mesurer** (voir §4) |
| Hébergement | 1 VPS 2 vCPU/4 Go, Caddy + FastAPI + PostgreSQL 16, Docker Compose | oui : `docker-compose.yml` fourni et construit |

## 4. Ce que les entretiens changent (traçabilité entretien → décision)

| Entretien | Ce qu'on a appris | Décision de conception |
|---|---|---|
| 1 — agence de com, Cotonou | le manque à gagner est surtout le **pic 11 h–15 h**, pas la nuit | Le tableau de bord montre les appels **par heure** (hors horaires en orange, heures ouvrées en gris) : le gérant voit lui-même où est son problème |
| 2 — PME B2B, Lomé | veut pouvoir **passer la main à un humain** en cas de litige | Mots de litige détectés → transfert avec contexte ; sans numéro configuré, l'appel devient un rappel prioritaire |
| 3 — agence digitale | veut la **trace écrite de chaque appel** | Transcription complète + source de chaque réponse dans le journal |
| 4 — assistante de direction | doute que l'agent gère les accents ; préfère un rappel humain pour les cas complexes | Seuil de confiance : en dessous, **refus + rappel** plutôt que réponse approximative |
| 5 — agence immo | **max 25 000 FCFA/mois** | Architecture sobre (un conteneur, mode hors-ligne gratuit, modèles légers, escalade rare) |

## 5. Écarts et points que le canevas ne tranche pas (à valider par l'équipe)

1. **SIP / numéro de téléphone : écarté pour l'instant, remplacé par le lien d'appel web.** Il faut un opérateur (SIP trunk), un numéro et un pont audio ; rien de cela n'existe encore. Le moteur de conversation est indépendant du transport (`CallSession`) : la SIP sera un adaptateur de plus à côté du WebSocket du navigateur. Limite du lien : l'appelant doit avoir un navigateur et un accès Internet ; la reconnaissance vocale utilisée est celle du navigateur (Chrome/Edge conseillés), avec un champ texte en secours.
2. **Voix GPT Audio Mini en streaming non branchée.** Je n'ai ni clé RodiumAi ni sa documentation d'API audio. Le MVP utilise la reconnaissance et la synthèse vocales **du navigateur** (Web Speech) ; le serveur reste maître de toutes les décisions. Les appels de texte vers Claude Haiku 5.5 et DeepSeek sont implémentés au format OpenAI-compatible et testés **contre un faux serveur**, pas contre RodiumAi.
3. **Chiffre de coût (« quelques FCFA par appel »)** : non vérifié. À 25 000 FCFA/mois de prix cible et 650 à 2 600 appels/mois (150 à 600/semaine), il faut un coût inférieur à environ 10 FCFA/appel pour garder une marge. À mesurer dès la première clé.
4. **« 35 à 45 % des appels hors horaires »** vient de 5 entretiens et est marqué « à confirmer » dans le canevas. Les chiffres du tableau de bord de démonstration sont **fictifs**.
5. **Accents d'Afrique de l'Ouest** : le risque principal du canevas ; la reconnaissance vocale du navigateur n'a pas été testée sur des enregistrements réels.
6. **Fidélité d'une réponse sans modèle** : sans clé, l'agent restitue la phrase la plus pertinente *telle qu'écrite dans le document*. C'est sûr mais moins fluide qu'une réponse rédigée ; c'est le compromis assumé du mode démo.

## 6. Critères d'acceptation (section 7.3) et preuve

| Cas | Attendu | Test automatisé |
|---|---|---|
| « Quel est le tarif d'une campagne vidéo ? » | 150 000 FCFA, sourcé sur la grille tarifaire | `test_recette.py::test_case1_price_is_sourced_150000` |
| « Vous faites de la photo produit ? » | refus hors périmètre + rappel programmé | `test_case2_out_of_scope_creates_callback` |
| « Je veux parler à quelqu'un » | transfert vers le numéro de l'agence, avec contexte | `test_case3_handoff_to_agency_number` |
| Réponse sourcée, aucun chiffre absent des extraits, résumé JSON valide | | vérifiés dans les trois tests ci-dessus + `test_llm_hallucinated_number_is_blocked` |

## 7. Gestion des données (exigence du 1er décembre : « pas un truc léger, un truc costaud »)

| Besoin | Réponse |
|---|---|
| Prendre « plein de formats » | 24 formats lus **depuis les octets** (pas l'extension) : PDF, images PNG/JPEG/WebP/TIFF/BMP/GIF/HEIC, Word, Excel, PowerPoint, OpenDocument (texte, tableur, présentation), pages web (HTML), CSV/TSV (encodage Windows géré), JSON, XML, RTF, e-mails (.eml avec pièces jointes), TXT/Markdown, archives ZIP (chaque fichier devient un document) ; import par adresse web (adresses publiques seulement) |
| OCR | Tesseract (français + anglais) : PDF scannés page par page, grandes images incluses dans un PDF/Word/PowerPoint, photos ; contraste et taille normalisés, rotation automatique, confiance mesurée par extrait, limite de 60 pages par document |
| Tableaux et feuilles | chaque ligne devient une phrase autonome (« Flyers A5 — Quantité : 500 pièces ; Prix : 45 000 FCFA ») pour que la recherche et l'agent la retrouvent ; une colonne « Prix (FCFA) » produit de vrais faits de prix |
| Robustesse | doublons refusés (empreinte SHA-256), en-têtes/pieds de page et numéros retirés, césures réparées, bruit OCR écarté, erreurs expliquées en français, aucun document bloqué « en cours » (reprise après redémarrage), taille et archives bornées (anti « zip bomb »), blocage des adresses internes (SSRF) |
| Voir le processus | 11 étapes enregistrées avec leurs vraies mesures et durées, rejouées sur la page réelle (zones lues, OCR, tableaux, extraits colorés, faits, index, base, mémoire) |
| Une vraie mémoire consultable | bibliothèque (rayons, lecture page par page avec zones cliquables, extraits, faits), correction d'un extrait (par ex. une faute d'OCR), « l'agent oublie cet extrait », recherche, question-test avec confiance et seuil, réindexation, téléchargement de l'original |
