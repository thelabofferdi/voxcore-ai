# Architecture (MVP)

```
Appelant (aucun compte)                Entreprise (compte)
  /appel/<lien>  ──ws /ws/public──►      /app/*  ──REST /api + ws /ws/call──►
                                   Caddy (TLS, build statique, proxy)
                                          │
                                       FastAPI (1 conteneur, uvicorn)
   ┌── agent.py        moteur de conversation (intentions, RAG, garde-fous, lead, transfert)
   ├── search.py       recherche par entreprise : BM25 + couverture des termes (seuil de refus)
   ├── ingest/         pipeline d'ingestion en 11 étapes : sniff → extracteurs (PDF, images+OCR, Office, ODF, web, CSV, JSON, e-mail…)
   │                   → nettoyage → découpage → faits/mots-clés → index → base → mémoire     (jobs.py : 2 workers, reprise au démarrage)
   ├── routes_library  bibliothèque : documents, pages (images signées), extraits, faits, recherche
   ├── routes_links    liens d'appel + WebSocket public (limites : appels simultanés, débit par IP, durée, nombre de tours)
   ├── postcall.py     résumé JSON + décision lead/rappel/transfert
   └── llm.py          client OpenAI-compatible RodiumAi (désactivé sans clé)
                                   PostgreSQL 16 (SQLite en dev) · fichiers originaux sur volume (S3 en production)
                                   Tesseract OCR dans le conteneur
```

## Décisions et pourquoi

| Décision | Raison |
|---|---|
| **Mode hors-ligne par défaut** (pas de clé → pas de modèle) | Le produit doit être démontrable et testable sans coût ; l'agent « extractif » ne peut pas inventer un tarif puisqu'il recopie une phrase du document |
| **Seuil de couverture** plutôt que score BM25 seul | Un score BM25 n'a pas de « je ne sais pas » naturel. La couverture pondérée (part des termes importants de la question retrouvés dans l'extrait, un terme inconnu du corpus comptant plein tarif) fait refuser « photo produit » sur un corpus vidéo |
| **Vérification des nombres** après toute réponse | Critère du canevas : « aucun chiffre absent des extraits ». S'applique au modèle comme au mode extractif |
| **Escalade** : réponse invalide / chiffre non sourcé → modèle plus fort (`VOXCORE_MODEL_ESCALATION`) → repli extractif | Le canevas décrit « seuls les appels incertains paient le prix fort » ; la panne du fournisseur n'interrompt jamais l'appel |
| **Moteur indépendant du transport** (`CallSession`) | Le lien d'appel public et l'atelier interne partagent le même moteur ; la SIP sera un adaptateur de plus. Le flux public est volontairement appauvri : ni noms de documents, ni extraits, ni résumé |
| **Traitement des documents observable** (étapes, mesures, régions de page enregistrées) | Montrer au client que ses fichiers ne sont pas « juste pris » ; rejouable depuis la base, donc honnête |
| **Un seul fil OpenMP par OCR** (`OMP_THREAD_LIMIT=1`) | Mesuré : une photo passait de ~2 s à ~50 s quand plusieurs lectures tournaient en parallèle |
| **Images de pages servies via jeton à durée courte** | `<img>` ne peut pas envoyer d'en-tête d'authentification ; le jeton est limité à un document et expire en 15 min |
| **Isolation par `tenant_id` dans chaque requête** + tests | RLS PostgreSQL demandée par le canevas : *non implémentée* (voir ci-dessous) |
| **Index construit à chaque appel** depuis les extraits du tenant | Simple et correct pour des corpus de PME (dizaines de pages) ; à remplacer par un index persistant (tsvector) au-delà de quelques milliers d'extraits |

## Variables d'environnement
`VOXCORE_DATABASE_URL`, `VOXCORE_SECRET_KEY`, `VOXCORE_RODIUM_API_KEY` / `_API_BASE`, `VOXCORE_MODEL_RAG|VOICE|SUMMARY|ESCALATION`, `VOXCORE_MIN_COVERAGE` (0,45 par défaut), `VOXCORE_MAX_UPLOAD_MB`.

## Dette technique connue
1. RLS PostgreSQL par tenant (défense en profondeur) — non faite.
2. SIP entrant (remplacé par les liens d'appel) + synthèse/écoute GPT Audio Mini en streaming — non faits (pas de clé ni de doc d'API audio).
3. Pas de limitation de débit sur `/api/auth/*` ni de verrouillage de compte.
4. Jetons de session dans `localStorage` (simple, mais exposé à une XSS) ; passer à un cookie `HttpOnly` avant la production.
5. Pas de réinitialisation de mot de passe, pas de multi-utilisateurs par entreprise.
6. Pas de migrations (Alembic) : `create_all` au démarrage.
7. Les espaces de démonstration sont supprimés après 24 h au redémarrage du serveur.
