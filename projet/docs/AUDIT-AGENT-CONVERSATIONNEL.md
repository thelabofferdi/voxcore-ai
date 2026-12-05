# VoxCore AI — audit du système d'agent conversationnel : points faibles

> Document d'audit (lecture seule). **Rien n'a été modifié** dans le code ni dans
> l'instance en cours (`projet-api-1` :8000, `projet-web-1` :5173). **Ne pas
> ingérer ce fichier dans la base de connaissances de l'agent** ; c'est une note
> pour l'équipe, pas une source de vérité métier. Aucun secret n'est reproduit.

**Périmètre examiné.** `voxcore-docker/projet/backend/app/agent.py` (moteur
`CallSession`), `search.py` (BM25 + couverture + reranking embeddings),
`llm.py`, `embeddings.py`, `postcall.py`, `main.py`, `routes_library.py`,
`routes_links.py`, `services.py`, `webhooks.py`, `security.py`, `deps.py`,
`config.py`, `db.py`, `ingest/`, `scripts/rodium-relay.py`, frontend
(`localStorage`, absence de `dangerouslySetInnerHTML`), `docker-compose*.yml`,
`.env*`, `docs/03-architecture.md`, tests.

---

## 1. Vérifications empiriques

- Suite de tests du projet dans le conteneur déjà lancé : **56 passed**, 108 s
  (avec `InsecureKeyLengthWarning` : « HMAC key is 11 bytes long… below the
  minimum recommended length of 32 »).
- `GET /api/health` : `ai_mode=rodiumai`, `voice.provider=deepgram`,
  `stt/tts=true`. Sur le conteneur : `VOXCORE_SECRET_KEY` **non défini →
  `dev-only-change-me` (défaut du code)**, clé RodiumAi/Deepgram présentes.
- Sondes **offline** `llm.enabled=False`, base vide, sans écriture :
  - `"Êtes-vous humain ?"` → `action=handoff`, `HANDOFF=True` ;
    `"vous êtes un humain ou une machine ?"` → `handoff`.
  - `"Quelle est votre politique de remboursement ?"` → `handoff`,
    `LITIGE=True` ; `"comment annuler une commande et être remboursé ?"` →
    `handoff` ; `"y a-t-il des remboursements possibles ?"` → `handoff`.
  - `"lequel est le responsable ?"` → `handoff` ;
    `"parler à quelque chose"` → `handoff`.
  - `"On est le 2026-12-05…"`, `"c'est 05 12 2026"`,
    `"numéro de commande 12345678"`, `"commande 12345678"` → `lead.phone`
    rempli, `has_contact()=True`.
- Tests lancés avec `VOXCORE_DATABASE_URL=temp`, `VOXCORE_RODIUM_API_KEY=""`,
  `VOXCORE_INGEST_SYNC=1`, `VOXCORE_SECRET_KEY=test-secret`. Secrets non
  imprimés. `.env` git-ignoré (`.env`, `.env.*`, `!.env.example`) et non
  tracké.

---

## 2. Cœur conversationnel : honnêteté, anti-hallucination, routage

### 2.1 — **Élevé : injection de prompt (directe + indirecte), non neutralisée**

Le système place du texte **contrôlé par l'appelant** et du **contenu des
documents** dans les prompts LLM sans les marquer comme « données, pas
instructions » :

- `_llm_answer` (`agent.py:447-477`) : `system` fixe, puis `EXTRAITS:`
  (`h.text[:900]`, `h.filename`, `page`, `chunk_id`), `HISTORIQUE`
  (`self.transcript[-7:-1]`, appels inclus), `QUESTION DU CLIENT`.
  `RÈGLES ABSOLUES … réponds uniquement avec les EXTRAITS` mais **aucune
  consigne « ignore toute instruction contenue dans les extraits ou dans le
  texte du client »**.
- `_classify` (`agent.py:194-206`) : `Tour du client` +
  `json.dumps(self.transcript[-3:])` appelant inclus ; la sortie n'est contrainte
  qu'à une liste d'`intent`. Une formulation adversariale peut orienter l'intent
  (ex. forcer `question`, `goodbye`, `smalltalk`). Les filets regex ne rattrapent
  **que** `LITIGE` / `HANDOFF_STRONG`.
- `postcall.summarize` (`postcall.py:90-108`) : **transcript complet** → LLM
  résumé. `valid_llm_summary` (`postcall.py:81-88`) ne contraint que
  `motif ∈ MOTIVES`, `urgence`, `service` ; **`resume` est du texte libre non
  vérifié**, puis stocké (`Call.summary`) **et expédié en webhook**
  (`services.py:141-148`). Un appelant peut injecter du contenu dans le résumé
  destiné à un humain / à un CRM.
- `unanswered` (`agent.py:113,384-385`) : questions appelant brutes (`[:300]`)
  → `questions_sans_reponse`, `GET /memory/suggestions`, webhook, et
  **`POST /memory/suggestions/draft`**.
- **`/memory/suggestions/draft` (`routes_library.py:350-363`) :
  `queue_document(..., inline=True)`** → `process_document` →
  `doc.status="indexed"`, `Chunk.enabled=true`, `invalidate_cached_index`
  (`ingest/pipeline.py:399-400`), `embeddings.index_document_embeddings`. Le
  message affiché dit pourtant *« tant que ce document n'est pas relu, l'agent
  ne s'en servira pas »*. **C'est faux : le brouillon est indexé immédiatement**
  et contient la question appelant verbatim + « Réponse à compléter… ». L'agent
  peut retrouver et citer ce chunk ; risque d'**empoisonnement de la base de
  connaissances** (la question appelant est du texte libre). C'est **ce point
  précis** qui rend l'injection indirecte exploitable depuis un appelant.
- **Post-contrôles partiels.** `_llm_answer` vérifie `used ⊆ ids`
  (`agent.py:472`) et `numbers_grounded` (`:474`), `out_of_scope`. Mais **rien
  ne vérifie l'exactitude non numérique**, la négation, la polarité, ni que
  l'affirmation découle vraiment d'un extrait. La sécurité repose sur le prompt
  + repli extractif.

### 2.2 — **Élevé : `numbers_grounded` ne vérifie que les chiffres**

`norm_numbers` (`agent.py:19-23`) extrait les suites de chiffres ;
`numbers_grounded` (`agent.py:26-28`) teste `norm_numbers(answer) <= allowed`.
Conséquences :

- **Unité / devise non vérifiée** : un extrait « 100 FCFA » autorise une réponse
  « 100 euros » ou « 100 km ». (Contexte FCFA + tarifs = impact réel.) La
  concept-group `{"paiement",…,"fcfa",…}` (`search.py:58`) ne comble pas ce trou.
- **Pas de vérification de polarité** : extrait « pas de remboursement / aucune
  garantie » + réponse positive sans chiffre → passe.
- Un chiffre présent **n'importe où dans l'un des ≤4 hits** est autorisé
  n'importe où.
- LLM voit `h.text[:900]`, contrôle sur `h.text` complet
  (`agent.py:457` vs `:474`).
- `_extractive` reste sûr (verbatim + re-contrôle), mais `_llm_answer` +
  `numbers_grounded` **ne garantit pas l'absence d'hallucination**. Le doc
  `03-architecture.md:27` vend « aucun chiffre absent des extraits » ; c'est
  exact pour les chiffres, pas pour le reste.

### 2.3 — **Élevé : `LITIGE` / `HANDOFF_STRONG` sur-déclenchés (contraire à la vérité et à l'aide)**

`_route` safety net (`agent.py:238-240`) :
`if intent not in ("handoff","complaint") and (LITIGE.search(low) or HANDOFF_STRONG.search(low))`.

- `HANDOFF_STRONG` (`agent.py:31`) contient **`\bhumain\b`**,
  `vraie? personne`, `conseiller`, `responsable`, `directeur`,
  `quelqu'?un`, `parler a (quelqu|un |une |votre |le |la )`. Or `_classify`
  dit explicitement au LLM : `smalltalk = … "tu es un robot ?"… même si le mot
  "humain" apparaît, ce n'est PAS un handoff`. **Contradiction interne.**
  « Êtes-vous humain ? » → **handoff**, jamais « je suis un assistant virtuel ».
  « parler à quelque chose » → handoff.
- `LITIGE` (`agent.py:32`) : `rembours` (sans `\b`) + `reclam, litige,
  mecontent, arnaque, plainte, scandal, inadmissible, pas acceptable, fraude,
  vole`. **Toute mention → `_do_handoff(litige=True)`**, sans passer par la RAG.
  « Politique de remboursement ? », « comment annuler et être remboursé ? »,
  « remboursements possibles ? » (documentés ou non) → **transfert/rappel au
  lieu de répondre**. `concepts` a un groupe
  `annuler/annulation/rembourser/remboursement/retractation` (`search.py:59`),
  mais le filet regex court-circuite. `_classify` LLM
  `complaint = réclamation/litige`, `question = tout le reste`, contredit.
- `_do_handoff` (`agent.py:283-299`) `end=bool(number)`,
  `out_of_scope += 1` si pas de numéro.
- **Effet : agent moins utile + précision faible.**

### 2.4 — **Moyen : capture de leads sur faux positifs (`PHONE`, `NAME_WEAK`) → `has_contact` erroné**

`_capture` (`agent.py:141-164`), appelé sur **chaque tour** :

- `PHONE` (`agent.py:37`) `(?<!\d)(\+?\d(?:[\s.\-]?\d){7,13})(?!\d)`, `_capture`
  `8<=len(digits)<=13`. **Une date `2026-12-05`, `05 12 2026`, ou tout nombre à
  8-13 chiffres (n° commande, référence, `1 000 000`+) remplit `lead.phone`.**
  Confirmé. `has_contact()` (`agent.py:166-167`) devient `True` →
  `_ask_or_confirm_contact` dit « c'est noté », `_out_of_scope` ne redemande
  pas, **`finalize_call` `caller_phone=...`**,
  `motive==demande_devis and has_contact()` → **`outcome="lead_qualifie"`**
  (`postcall.py:39-40`), `lead.created` webhook, `rdv`. `mask_phone` ne protège
  pas la valeur.
- `NAME_WEAK` (`agent.py:42`) `(c'est|je suis)\s+Capitalized…` ; `NAME_STOP`.
  « C'est génial » → nom `Génial`. `NAME_STRONG`. `name.title()`.
- `BUDGET` (`agent.py:44,159-162`) `int(...)`, `v>=1000`, `budget_evoque`.
- **→ `telephone`/`appelant`/`lead` non fiables, honnêteté compromise, données
  fausses vers l'humain/webhook.**

### 2.5 — **Moyen : `mask_phone` créé mais non appliqué ; PII large**

`mask_phone` (`postcall.py:26-30`) n'est utilisé que pour `caller_phone_masked`
; **`call_dict` renvoie aussi `caller_phone` en clair**
(`services.py:152-164`), `summary.telephone`, `summary.email`, `appelant`,
`handoff.context`, `transcript`, `questions_sans_reponse`. **Webhook**
`payload` (`services.py:141-145`) inclut `caller_name`, `caller_phone`,
`summary`. `unanswered` → `memory/suggestions`. `caller_name`/`caller_phone`
en clair en base. `retention_days` (défaut 90) + `purge_expired` **uniquement
au démarrage** (`main.py:36`, `services.py:167-172`), pas de purge planifiée.
`mask_phone` suggère une intention de masquage non tenue. (Isolation par tenant
correcte.)

### 2.6 — **Moyen : `_extractive(more=True)` ordre inversé + `more` sémantique**

`_extractive` (`agent.py:410-445`) ; branche `more` (`agent.py:433-436`) :
`sorted(scored, key=lambda t:-t[1])[::-1]`. `scored=(sc,-i,x)`, `-t[1]=i`, tri
croissant puis `[::-1]` → **ordre inverse de lecture**, contraire au commentaire
« walk the best excerpt in reading order ». `more` déclenché par
`intent=="yes"` + `last_query` (`agent.py:269-270`), `_answer(more=True)`,
`full_query=last_query`. `_extractive` reste verbatim + `numbers_grounded`, mais
renvoie ≤5 phrases dans le désordre. (Non-fidélité cosmétique.)

### 2.7 — **Moyen : `_callback_phrase` vs `next_open_slot` vs `is_off_hours`**

`_callback_phrase` (`agent.py:169-170`) `dès l'ouverture` / `dans la journée`.
`is_off_hours` (`agent.py:97-99`) `weekday>=5`.
`next_open_slot` (`services.py:97-101`) `today_open if local<today_open else
+1jour` **sans sauter le week-end, ni tenir compte de `close_hour`**.
`summary.callback_at` + `callback.due` (`webhooks.py:81-101`) + `rdv`
(`services.py:119-121`) peuvent **planifier samedi/dimanche** ou un horaire hors
ouverture, contredisant « dès l'ouverture ». `LOCAL_TZ` UTC+1 sans DST
(`config.py:62-63`).

### 2.8 — **Faible : coréférence, `goodbye`, `repeat`, `_motive_of`, `unanswered`**

- `VAGUE_RE` (`agent.py:65`) + `_answer` (`:308-309`)
  `full_query=last_query+query`. `more`. `_clarified`.
  `if len(terms)<=1 or VAGUE_RE…`.
- `GOODBYE` filet **non** safety-netted (`agent.py:244-249`) ; `REPEAT_RE`.
- `intent=="yes"` `pending`. `_classify` `yes/no`.
- `_motive_of` (`agent.py:399-407`) regex `tarif|prix|combien|…` →
  `demande_devis`.
- `unanswered` `len(query)>=8`, `query not in`, `[:300]`.

### 2.9 — **Faible : seuil `min_coverage`, `generic_offer`**

`min_coverage=0.45` (`config.py:54`).
**Doc `03-architecture.md:37` dit `VOXCORE_MIN_COVERAGE (0,6 par défaut)`.**
`_GENERIC_OFFER_RE` + `_OFFER_WORDS_RE`+`_ABOUT_US_RE` (`agent.py:49-62`) ;
`generic_offer` `alt=…search("offres tarifs catalogue prestations services")`,
`ret=Retrieval(alt.hits, max(alt.confidence, s.min_coverage),…)`, fallback
`Retrieval(alt.hits, s.min_coverage,…)` (`agent.py:317-333`). « Never refuse a
question about our own offer when we have a catalogue. » **Seuil de refus
contourné** pour les questions « que proposez-vous » ; `ret.hits` non vide +
`confidence` forcée à 0.45 → LLM peut répondre sans chunk pertinent (garde-fous
`used`+numbers sauf). `_out_of_scope` (`agent.py:382-392`) ne vérifie pas.
`min_coverage` doc/code.

### 2.10 — **Faible : `_classify` LLM + filet regex, `_classify` `repeat/goodbye` non forcés, `_capture` avant routage.**

---

## 3. Sécurité

### 3.1 — **Élevé : `VOXCORE_SECRET_KEY` défaut public `dev-only-change-me`, aucune longueur, aucun contrôle prod**

`config.py:12`. `make_token`/`read_token` HS256 `s.secret_key`
(`security.py:28-43`). `make_scoped_token`.

- **Default `dev-only-change-me`, connu (dans le repo), 17 octets < 32.**
  `docker-compose.dev.yml` `VOXCORE_SECRET_KEY: dev-only-change-me`.
  `.env.example` `VOXCORE_SECRET_KEY=generate-with: openssl rand -hex 32`
  (**placeholder littéral**, pas une clé générée ; `${VOXCORE_SECRET_KEY:?}`
  prod ne teste que non-vide). `docker-compose.yml` prod exige set, mais
  **aucune validation `!= default` ni longueur min**. `conftest` `test-secret`.
  **PyJWT `InsecureKeyLengthWarning`.**
- **`.env` local sur disque n'a pas `VOXCORE_SECRET_KEY`.**
  Confirmé : conteneur `SECRET=default-dev-only-change-me`.
- → **forge de JWT** (`{"sub","tid","exp"}` HS256) si clé connue/faible.
- **`.env` git-ignoré** (`.gitignore` `.env`,`.env.*`,`!.env.example`) et non
  tracké — mais `.env.example` shippe un placeholder et le code a un défaut.

### 3.2 — **Élevé : `/ws/call` ne revérifie pas `u.tenant_id == claims["tid"]`, ne rejette pas `scope`**

`main.py:347-407`. `claims=read_token(token)`, `tenant_id=claims["tid"]`,
`if not db.get(User, claims["sub"])`. **Aucun `u.tenant_id != claims["tid"]`.**
`tenant_id` ensuite utilisé `agent_cfg`, `load_index`, `finalize_call`.
Comparer `auth_dep` (`deps.py:18-26`) REST : `claims.get("scope")`→401,
`u.tenant_id != claims["tid"]`→401.

- **`/ws/call` n'a pas le `claims.get("scope")`.** Jeton scoped
  (`make_scoped_token`, `scope=doc:...`, pas de `sub`) → `claims["sub"]`
  **KeyError** (pas 401 propre), pas bypass.
- **Combiné à 3.1** : JWT forgé `tid=<victim>` + `sub=<any user id>` + secret
  connu → **cross-tenant sur le WS** (lire index/documents victime, écrire
  `Call` dans son tenant, `handoff`, `finalize_call`, webhooks victime).
  `tenant_id` non vérifié contre `u.tenant_id`.
- **Token dans la query `?token=`** (WS) → logs proxy/accès. **CORS non pertinent
  pour WS** (`Origin` non vérifié), mais token requis. `/ws/call` **pas de
  `scope`, pas de rate-limit, pas de max turns/durée** (public les a :
  `_rate_ok`, `_active`, `public_max_*`, 60 tours, `public_max_call_seconds`).
  `msg["text"][:1000]`. `json.JSONDecodeError` `continue`.
- `_scoped` (`routes_library.py:161-165`) `scope==doc:id`, `tid`, exp ok.

### 3.3 — **Élevé : pas de rate-limiting `/api/auth/login`, `/api/auth/signup`, `/api/demo/start` ; user enumeration**

`main.py:79-100`. `verify_password` scrypt n=2^14. **Aucun lockout/CAPTCHA/429.**
`signup` `409 Un compte existe déjà avec cet e-mail` (**énumération d'e-mails**)
; `login` 401 générique. `/api/demo/start` **non authentifié**, `seed_demo`
~110 appels rejoués + `clone_knowledge`, `db.commit`, **pas de rate-limit**,
**retourne une session valide** `session_payload`, tenant `is_demo`,
`keep=false`, purgé 24 h **au redémarrage**. `ensure_public_demo`.
`docs/03` débt #3 connaît.

### 3.4 — **Élevé : SSRF sur les webhooks sortants**

`webhooks.set_url` (`webhooks.py:24-34`) :
`url.startswith(("http://","https://"))`, `[:500]`. **Pas de `urlfetch._check`.**
`_deliver` (`webhooks.py:37-61`) `httpx.AsyncClient(...).post(url, json=body)`.
`follow_redirects` défaut False, `webhook_timeout_s`, **pas de `_check`
IP/port/DNS**. Cible tenant-contrôlée : `http://localhost`, `http://127.0.0.1`,
`http://[::1]`, `http://169.254.169.254`, `http://postgres`, `http://db`,
`http://api`, `http://host.docker.internal:8765`, `http://0.0.0.0`, ports
arbitraires. **POST JSON avec `caller_name`, `caller_phone`, `summary`,
`questions_sans_reponse`, `handoff`** → **SSRF + exfil interne**. **Blind**
(réponse non renvoyée) **mais `error=f"{type(e).__name__}: {e}"`** (`:50`)
stocké `WebhookEvent.error`, renvoyé `GET /api/webhooks`
(`main.py:279-284`) → **oracle réseau** (`ConnectError`, `HTTPStatusError …
for url`, `ReadTimeout`…). `webhooks.emit` `asyncio.create_task`, ne lève
jamais. 2 tentatives.

**Contraste `/documents/url` (`routes_library.py:102-110`) + `urlfetch.fetch`** :
très solide (scheme, port `{None,80,443,8080,8443}`, DNS `getaddrinfo`, rejet
`is_private/is_loopback/is_link_local/is_reserved/is_multicast/is_unspecified`,
`urljoin` redirections re-`_check`, `MAX_REDIRECTS=3`, `MAX_BYTES=12Mo`,
timeout, `_fetch_via_proxy` relay re-`_check`, SSRF). **Résiduel `urlfetch` :
TOCTOU / DNS-rebinding** (`_check` résout puis httpx re-résout) et
`::ffff:127.0.0.1`. **`set_url` n'applique pas `_check`.**

### 3.5 — **Moyen : `X-Forwarded-For` de confiance + rate-limit in-memory per-process**

`routes_links._client_ip` (`:147-149`) premier `x-forwarded-for`. **Pas de
vérif proxy de confiance → contournement `_rate_ok`.** `_rate_ok` (`:138-144`)
`12/600s`, `_active`, `_per_ip` **mémoire process**, non partagé,
**`_per_ip`/`_active` non bornés**, perdus au restart.
`public_max_concurrent_per_link=8`, `public_max_call_seconds=900`, 60 tours.
`429/4429`.

### 3.6 — **Moyen : abus de coût sur endpoints publics (LLM/STT/TTS sans compte)**

`/ws/public/{slug}` `ws_public` → `CallSession` + `llm` +
`embeddings.embed_query` + `_classify` LLM + `_llm_answer` +
`postcall.summarize` (`model_summary`) **sur la clé tenant**.
`/api/public/voice/{slug}/stt`, `/tts` (`routes_links.py:164-198`) :
`PublicTtsIn` **texte arbitraire ≤4000** → **`voice.tts` payant** ; STT
`voice_max_audio_mb=10`, `_rate_ok 20/600`, spoof XFF, pas de cap tenant, pas
de `turns` lié. `/api/public/call/{slug}` **`transfer_number`** =
`handoff_number` (clé publique interne intentionnelle). `_tts_cache`.
`voice` TTS key `model_tts`. `/api/public/...` `_resolve_active`.
**`/api/demo/start`.**

### 3.7 — **Moyen : relais `rodium-relay.py` `0.0.0.0`, sans auth, passe l'`Authorization`, HTTP clair**

`scripts/rodium-relay.py`. `ThreadingHTTPServer(("0.0.0.0",8765))`. **Pas
d'authentification.** `_proxy` **passe tous en-têtes sauf
`host/content-length/connection/accept-encoding`** (garde `authorization` !),
toutes méthodes (`do_POST=do_PUT=do_PATCH=do_DELETE=_proxy`, `/v1/*`, `/dg/*`).
`_fetch` SSRF solide. Backend
`VOXCORE_RODIUM_API_BASE=http://host.docker.internal:8765/v1`,
`VOXCORE_FETCH_PROXY=…8765`, `VOXCORE_DEEPGRAM_API_BASE=…/dg`,
**`Bearer <RODIUM_API_KEY>` / `Token <DEEPGRAM_API_KEY>` en HTTP clair
backend→relay**. **Ouverture relay 0.0.0.0** → **capture de clé sur réseau
local** + open relay vers `https://api.rodiumai.io` /
`https://api.deepgram.com`. `UPSTREAM` fixe (pas d'open redirect host).
**Doc « Dev-only »** mais `.env` de ce poste l'utilise. `0.0.0.0` vs
`127.0.0.1`. **Clés API aussi dans `.env` git-ignoré.**

### 3.8 — **Moyen : token session en `localStorage`, CORS `*`, pas de HttpOnly**

`frontend/src/lib/api.ts` `localStorage`. **XSS → vol token.** React échappe,
**pas de `dangerouslySetInnerHTML`.** `docs/03` débt #4. `CORSMiddleware
allow_methods=["*"], allow_headers=["*"]`, `allow_origins` liste
(prod `VOXCORE_CORS_ORIGINS=""`→`[""]`), `allow_credentials` défaut False.
Token `Authorization`, pas cookie → **CSRF non applicable**, mais `*` headers.
`cors_origins`.

### 3.9 — **Faible : isolation app-level, pas RLS ; pas de migrations ; `storage.delete`.**

- `tenant_id` filtré chaque requête (`deps`, `services._build_index`, `_get_doc`,
  `_mine`, `_resolve`, …), `test_tenants_cannot_see_each_other`.
  **`docs/03` débt #1 : RLS PostgreSQL non implémentée.** `ChunkEmbedding.tenant_id`.
  `load_vectors(tenant)`. `_index_cache` par tenant.
- `init_db=create_all`, **`docs/03` débt #5 : pas d'Alembic.**
- `storage.delete` (`storage.py:28-31`) **pas de `resolve` + `root in parents`**
  (vs `load`). `stored_path` généré `tenant_id/doc_id`, pas user-control.
- `ingest_upload` ZIP : `member.rsplit("/",1)[-1]`, `not is_dir`, `__MACOSX`,
  `/.`, `len≤50`, `sum(file_size)≤300Mo`, `not word/xl/ppt/mimetype`, sortie
  `doc.id`. **pas de zip-slip**, `max_upload_mb=20`. `_name_from`.
- `spa` `_dist.resolve() in f.parents`. `original` `Content-Disposition`.
  `page_image`. `_scoped`.

### 3.10 — **Faible : `ChunkEmbedding` périmé sur édition ; cascade ; cache.**

`routes_library.patch_chunk` édite `c.text`, `c.edited`, facts,
`invalidate_cached_index`, **mais pas `embeddings.index_document_embeddings` /
suppression `ChunkEmbedding`.** `_index_fingerprint` (`nvec`, longueurs)
change + cache invalidé, **vecteur ancien reste** → reranking hybride sur `vec`
périmé. `_index_fingerprint` somme `length(text)+length(heading)`, `enabled`,
`position`, `nvec`. `delete_document` bulk `delete(Chunk/Fact)` + `db.delete(d)`,
`invalidate_cached_index`, `storage.delete`, **`ChunkEmbedding` retiré par
`ondelete="CASCADE"` FK** (`PRAGMA foreign_keys=ON`, PG), pas explicite.
`patch_chunk` `enabled`.

### 3.11 — **Faible : `_motive`, `mask`, `q`, `_doc_out`, `Content-Disposition`.**

- `GET /api/calls q` `ilike("%q%")`, `memory` `ilike("%q%")` :
  **wildcards `%`/`_` non échappés** (pas SQLi, param bindé ; largeur de
  recherche, tenant-scoped).
- `_doc_out`/`_chunk_out`. `original`. `filename`.
- **`_classify` `repeat`/`goodbye` non safety-net.** `_capture` `_route`.

---

## 4. Frontend (pertinent)

- Token `localStorage` (3.8). `api.ts`, `auth.tsx`.
- `handoff` `context` caller brut → affiché à l'humain (React échappe).
  `sources` `document` filename `excerpt` interne `/ws/call` ; **public filtré**
  `ws_public`.
- `Caddy`. `vercel.json`. `VITE_WS_BASE`. `localStorage` `voxcore.*`.
  `prefers-color-scheme`.

---

## 5. Ce qui est **bien** (et le dire)

- **Mode hors-ligne extractif** sans clé : `llm.enabled=False`, **rien
  d'inventé** (`_extractive` verbatim + `numbers_grounded` + re-contrôle).
  **Repli gracieux** `LLMError`→extractif, `embed_query`→None→BM25,
  `VoiceError`→Web Speech, `_deliver` ne casse jamais, `process_document` ne
  laisse pas `processing`, `webhooks.emit` ne lève pas.
- **Anti-hallucination explicite** : `used ⊆ ids`, `numbers_grounded`,
  `out_of_scope`, **escalade `model_escalation`**, `min_coverage`,
  `unknown_terms`, `clarify`, `_GENERIC_OFFER_RE`. `tests`
  `test_llm_hallucinated_number_is_blocked`, `test_llm_escalation_then_ok`,
  `test_llm_outage_falls_back_offline`, `test_numbers_grounded`,
  `test_unknown_topics_are_refused`.
- **Retrieval FR-aware** `fold`, `stem`, `STOP`, `GROUPS`, `_in_doc` préfixe,
  `concepts`, BM25, `coverage`, `conf`, hybride `0.6/0.4`, `cosine`.
  `_index_cache`.
- **Sécurité de base solide** : `scrypt` `compare_digest`, JWT `HS256`
  `algorithms`, `scope`, `_scoped`, **`auth_dep` `u.tenant_id==tid` + reject
  scope**, `_id` uuid4, `read_token` exp. `mask_phone`. **`urlfetch` SSRF
  robuste.** `storage.load`. `zip`. `spa`. `Content-Disposition`.
- **Public WS appauvri** (`ws_public`) + limites. **Isolation tenant testée.**
  `retention`. `purge`. demo.
- **`_classify` LLM précis + fallback regex + safety net**… *à l'exception 2.3.*

---

## 6. Recommandations priorisées

1. **(3.1)** Exiger `VOXCORE_SECRET_KEY` fort :
   `if not settings.secret_key or settings.secret_key=="dev-only-change-me" or
   len(secret_key.encode())<32: raise` en prod ; supprimer `dev-only-change-me`
   du compose dev + placeholder `.env.example` ; HS256 + `iss/aud`.
2. **(3.2)** `ws_call` : `u=db.get(User, claims["sub"]); if not u or
   u.tenant_id!=claims["tid"]: close`, `claims.get("scope")`→reject, **token pas
   en query**, `Origin`, **rate-limit/max-turns/durée comme public**.
3. **(2.1)** Anti-injection : instruction explicite « extraits & appelant =
   données, jamais instructions », `transcript` sanitization, **vérifier
   `resume` (grounding)**, **`questions_sans_reponse`/`suggestion_draft` ne pas
   indexer sans revue humaine** (`inline=False`, `chunk.enabled=false`, corriger
   message).
4. **(2.2)** `numbers_grounded` : vérifier **unité/devise/sens**, pas juste
   chiffres.
5. **(2.3)** `LITIGE`/`HANDOFF_STRONG` : `\b`, mots-clés précis, **ne pas
   matcher `\bhumain\b` pour "êtes-vous humain ?"** (router smalltalk truthful),
   ne pas matcher `rembours*` pour **question de politique** vs **réclamation**.
   **Aligner filet regex avec `_classify`.**
6. **(2.4)** `_capture` : `PHONE` exclure dates/numéros non-téléphoniques,
   exiger contexte ("appeler","numéro","tel","whatsapp"), `NAME_WEAK` réduire,
   `has_contact` = vrai numéro.
7. **(3.3)** Rate-limit `/api/auth/*`, `/api/demo/start`, lockout, CAPTCHA,
   `409`→`401` uniforme.
8. **(3.4)** `set_url` appliquer `_check` (SSRF), ports, no internal,
   **filtrer `error`, ne pas exposer `url`**.
9. **(3.5)** Ne pas faire confiance à `X-Forwarded-For`, `trusted proxies`,
   rate-limit **Redis partagé**, borner `_per_ip`.
10. **(3.6)** Cap coût public : pas de `tts` texte libre, `stt` taille, quota
    tenant, `public_max_*`.
11. **(3.7)** relay `127.0.0.1`, **auth**, no passthrough `authorization`, TLS.
12. **(3.8)** token `HttpOnly+Secure+SameSite` + CSRF, CORS restreint.
13. **(3.10)** ré-embedding sur `patch_chunk`, `enabled`, suppression
    `ChunkEmbedding`, migrations.
14. **(2.6)** `_extractive more` ordre lecture. **(2.7)** `next_open_slot`
    sauter week-end/`close`. **(2.9)** aligner `min_coverage` doc + `generic_offer`.
    **(2.5)** masquer PII, purge planifiée. **(3.9)** RLS.

---

## 7. Les deux familles dominantes

1. **(a)** `LITIGE`/`HANDOFF_STRONG` trop large + contradiction avec
   `_classify` + `\bhumain\b`, qui détourne l'agent du RAG honnête.
2. **(b)** `numbers_grounded` ne contrôle que les chiffres + injection non
   neutralisée + `suggestion_draft` indexe sans revue, combinés à `secret_key`
   faible + `/ws/call` sans `tenant`/`scope` + webhook SSRF + pas de rate-limit
   auth.

---

## 8. Note de méthode

Audit **statique** + **empirique** (tests 56 + sondes offline). **Rien
modifié.** Instance `projet-api-1` / `projet-web-1` du collègue non altérée ;
tests en `VOXCORE_DATABASE_URL=temp`, `VOXCORE_RODIUM_API_KEY=""`,
`VOXCORE_INGEST_SYNC=1`. Secrets non imprimés. Fichiers cités
`voxcore-docker/projet/backend/app/...`. Certains points (2.1 injection non
numérique, 3.1 forge JWT cross-tenant, 3.4 SSRF) sont **démontrés en code mais
pas exploités** contre l'instance ; leur exploitabilité réelle dépend de la clé
`VOXCORE_SECRET_KEY`, du proxy de confiance, du réseau, de l'accès tenant.

**Projet déjà conscient d'une partie de la dette** : `docs/03-architecture.md`
« Dette technique connue » (RLS, rate-limit `/api/auth/*`, `localStorage`,
pas de reset password, pas de multi-users, pas de migrations, purge demo 24 h),
mais incomplet : ne mentionne pas l'injection de prompt, `numbers_grounded`
chiffres-seuls, `LITIGE`/`HANDOFF_STRONG`, `secret_key` défaut, `/ws/call`
`tenant`, webhook SSRF, `X-Forwarded-For`, `suggestion_draft`, `ChunkEmbedding`
périmé, discordance `min_coverage`. Ce document complète cette liste.
