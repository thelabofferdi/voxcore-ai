# VoxCore AI — MVP

Agent vocal IA qui décroche pour les PME et agences de Cotonou et Lomé, répond **uniquement** avec leurs documents,
et transforme chaque appel en lead qualifié. **Pas de numéro de téléphone** : l'entreprise génère un **lien d'appel** (WhatsApp, site, carte de visite) ; qui l'ouvre parle à l'agent dans son navigateur, comme à un vrai standard. Construit à partir du canevas *VoxCore AI — Équipe 4* (RodiumAi Bootcamp).

```
docs/01-besoins.md           besoins extraits du canevas, écarts, critères d'acceptation
docs/02-identite-visuelle.md identité « Aura » (v2, refonte 2026)
docs/04-design-system.md     jetons, composants, règles UI/UX
docs/05-landing-jako.md      landing autour de la mascotte Jako : style, Rare UI, cadrage mesuré
docs/03-architecture.md      architecture, décisions, dette technique
backend/                     FastAPI (Python 3.12) + tests
frontend/                    React 18 + Vite + TypeScript
docker-compose.yml           Caddy + FastAPI + PostgreSQL 16 (1 VPS)
```

## Essayer en 2 minutes (sans clé, sans Docker)

```bash
# 1. API
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn app.main:app --port 8000

# 2. Interface (autre terminal) — Node 20+
cd frontend && npm install && npm run build      # l'API sert frontend/dist sur http://localhost:8000
# ou, pour développer :  npm run dev             # http://localhost:5173 (proxy vers :8000)
```

Ouvrez http://localhost:8000 : page d'accueil → **Parler à l'agent démo** (un vrai appel via lien, sans compte) ou **Démo guidée** (une agence fictive avec ses documents, ses liens et 30 jours d'appels).
Dans l'espace : **Mémoire** (déposez un PDF, une photo, un Excel… et regardez le traitement), **Liens d'appel**, **Atelier** (test avec sources et garde-fous), **Journal**.
L'OCR demande Tesseract : `sudo apt install tesseract-ocr tesseract-ocr-fra tesseract-ocr-eng` (déjà dans l'image Docker).

## Mode hors-ligne vs RodiumAi

La clé se place dans `backend/.env` (ignoré par git) : `VOXCORE_RODIUM_API_KEY=rd_sk_…`. Base URL vérifiée : `https://api.rodiumai.io/v1` (compatible OpenAI).
Testé avec une vraie clé : réponses RAG par `anthropic/claude-haiku-5-5` (≈ 1,3 à 1,7 s, sourcées, garde-fous intacts), résumé d'appel par le même modèle. `openai/gpt-audio-mini` et `deepseek/deepseek-v4.1-flash-1017` répondent « solde insuffisant » (portefeuille à 0 RODI) ; `openai/gpt-realtime-2.1` n'est pas offert par la passerelle ; la synthèse vocale (`/v1/audio/speech`) était indisponible lors du test.

| | Sans clé (défaut) | Avec `VOXCORE_RODIUM_API_KEY` |
|---|---|---|
| Réponse | phrase la plus pertinente **recopiée** du document | rédigée par Claude Haiku 5.5, limitée aux extraits |
| Résumé d'appel | règles locales | DeepSeek V4.1 Flash (JSON validé, sinon règles locales) |
| Garde-fous | refus sous le seuil, chiffres vérifiés | idem, + escalade vers `VOXCORE_MODEL_ESCALATION` |
| Voix | reconnaissance + synthèse du navigateur | idem (GPT Audio Mini non branché, voir ci-dessous) |

## Au-delà du MVP (ajouts livrés)

- **Voix serveur RodiumAi** : `POST /api/voice/stt` + `/api/voice/tts` (authentifié) et `/api/public/voice/{slug}/stt|tts` (lien public, mêmes limites de débit que le WebSocket). Activés dès que `VOXCORE_RODIUM_API_KEY` est renseignée (`/api/health` expose `voice`) ; le front choisit la voix serveur puis retombe sur la Web Speech du navigateur. Modèles : `VOXCORE_MODEL_STT`, `VOXCORE_MODEL_TTS`, `VOXCORE_TTS_VOICE`.
- **Rappels planifiés** : chaque appel « à rappeler » reçoit un `callback_at` (prochaine ouverture, `LOCAL_TZ`) stocké dans le résumé, ré-ajustable via `PATCH /api/calls/{id}`, affiché dans le tableau de bord (« en retard » si dépassé) et dans le journal.
- **Rendez-vous proposés** : un lead qualifié reçoit un créneau `rdv` (ouverture + 1 h, 30 min) ; le journal propose un lien Google Calendar et un téléchargement `.ics`.
- **Webhooks sortants** : URL réglable par entreprise (page Agent), événements `call.ended`, `lead.created`, `callback.due` (rappel en retard, notifié par une tâche périodique), livraison en 2 tentatives et journal `webhook_events` consultable via `GET /api/webhooks`.
- **Contenus suggérés** : les questions hors périmètre des appels (`GET /api/memory/suggestions`) alimentent une carte « Contenus suggérés » dans la Mémoire ; un clic crée un brouillon de document à compléter (`POST /api/memory/suggestions/draft`).
- **Recherche sémantique hybride** : embeddings RodiumAi (`VOXCORE_MODEL_EMBED`) stockés par extrait dans une table dédiée et re-rangés en cosinus sur les 20 meilleurs résultats BM25 ; sans clé, BM25 seul (comportement inchangé).

## Tests

```bash
cd backend && .venv/bin/pytest -q            # 55 tests, SQLite
VOXCORE_TEST_DATABASE_URL=postgresql+psycopg://user:pw@host/db .venv/bin/pytest -q   # mêmes tests sur PostgreSQL 16
```
Couvre : les 3 cas de recette du canevas (sur le vrai WebSocket), l'isolation entre entreprises, l'authentification, les liens d'appel (appelant anonyme, flux public appauvri, pause/expiration/quota),
l'ingestion (24 formats, OCR d'une photo, d'une photo tournée et d'un PDF scanné, ZIP, doublons, jetons d'image, blocage SSRF), les contrôles de la mémoire (correction/oubli d'un extrait),
le blocage d'un chiffre inventé par un modèle, l'escalade, la panne du fournisseur, la rétention,
les rappels planifiés et créneaux de RDV, les suggestions de contenu, les webhooks (émission + journal), la voix serveur STT/TTS (contrat RodiumAi, avec et sans clé), la recherche hybride (embeddings stockés + re-rang sémantique).

## Déploiement (1 VPS)

```bash
cp .env.example .env   # renseigner POSTGRES_PASSWORD, VOXCORE_SECRET_KEY, (VOXCORE_DOMAIN pour HTTPS auto)
docker compose up -d --build
```

## Ce qui n'est PAS fait (honnêteté)

- **Numéro de téléphone / SIP** : écarté (décision produit) et remplacé par les liens d'appel.
- **Voix temps réel (WebRTC/realtime)** : la passerelle ne propose pas `gpt-realtime` ; la voix passe par les endpoints REST RodiumAi (`/v1/audio/transcriptions` + `/v1/audio/speech`, modèles réglables `VOXCORE_MODEL_STT` / `VOXCORE_MODEL_TTS`) quand une clé est présente, sinon par la Web Speech du navigateur. Testé contre un faux serveur ; à valider contre RodiumAi dès que le portefeuille audio le permet (dernier essai : « solde insuffisant » sur les modèles audio, `/v1/audio/speech` indisponible).
- **Microphone** : le chemin vocal navigateur n'a pas pu être testé en environnement sans audio ; le chemin voix serveur (STT/TTS) est testé contre un faux serveur, pas contre RodiumAi en conditions réelles.
- **Row-Level Security PostgreSQL** : non faite ; l'isolation est appliquée dans le code et testée.
- **OCR** : mesuré sur des documents générés (≈ 95 % de confiance) et non sur de vrais scans d'agences ; l'écriture manuscrite n'est pas prise en charge.
- Latence cible 2 s, coût par appel, accents d'Afrique de l'Ouest : **non mesurés** (pas de clé, pas d'enregistrements réels).
- Pas de limitation de débit sur la connexion, pas de réinitialisation de mot de passe, pas de migrations (`create_all` ; les nouvelles tables sont créées à part, les colonnes existantes ne sont jamais modifiées).
Détails : `docs/01-besoins.md` §5 et §7, `docs/03-architecture.md`.
