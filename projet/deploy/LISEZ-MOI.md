# VoxCore AI — pack Docker « prêt à travailler »

Tout est déjà construit : Python 3.12, Tesseract (OCR français/anglais), toutes les bibliothèques Python,
Node 22 et `node_modules` (React, Vite, Tailwind 4), PostgreSQL 16, Caddy. **Il n'y a rien à installer à part Docker.**

## 1. Prérequis
Docker Desktop (Windows/Mac) ou Docker Engine + plugin compose (Linux). Rien d'autre.

## 2. Charger les images (une seule fois, hors-ligne)
- Linux / Mac : `./charger-images.sh`
- Windows : double-clic sur `charger-images.bat`
(équivaut à `docker load -i images/voxcore-images.tar.gz`)

## 3. Travailler (mode développement, rechargement à chaud)
```
cd projet
docker compose -f docker-compose.dev.yml up
```
- Application : http://localhost:5173  (le code de `projet/frontend/src` se recharge à chaque sauvegarde)
- API + documentation : http://localhost:8000/docs  (le code de `projet/backend/app` se recharge aussi)
- Tests backend : `docker compose -f docker-compose.dev.yml run --rm api pytest -q`
- Vérification TypeScript : `docker compose -f docker-compose.dev.yml run --rm web npx tsc --noEmit`
- Build du front : `docker compose -f docker-compose.dev.yml run --rm web npm run build`
- Clé RodiumAI (facultative) : copiez `.env.example` en `.env` et remplissez `VOXCORE_RODIUM_API_KEY`.
  Sans clé, l'agent fonctionne en mode « extractif » (réponses tirées des documents, sans modèle génératif).
  **Ne partagez jamais votre `.env`.**

Le code est **sur votre disque** (dossier `projet/`) : vous l'ouvrez avec votre éditeur, les conteneurs ne contiennent que les outils.

## 4. Lancer la version « production » (Caddy + FastAPI + PostgreSQL)
```
cd projet
cp .env.example .env      # puis renseigner POSTGRES_PASSWORD et VOXCORE_SECRET_KEY
VOXCORE_HTTP_PORT=8080 docker compose up -d
```
→ http://localhost:8080 . Pour un vrai serveur avec HTTPS automatique : `VOXCORE_DOMAIN=votre-domaine.com`.

## Contenu
- `images/voxcore-images.tar.gz` : les 5 images (dev API, dev web, prod API, prod web, postgres).
- `projet/` : tout le code, la documentation (`docs/`) et les fichiers compose.

## Ce qui n'est pas inclus (volontairement)
`.env` et la clé API, les bases de données locales, `node_modules` et `.venv` locaux (déjà dans les images).
