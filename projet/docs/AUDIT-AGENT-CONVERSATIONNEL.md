# VoxCore AI — audit du système d'agent conversationnel : points faibles (v2)

> **Mise à jour du 2026-12-06.** Audit refait sur le code courant : `HEAD 44dcd18`,
> arbre propre. L'agent est passé de **RodiumAi/Deepgram** à **Mistral/Voxtral**
> (`/api/health` → `ai_mode=mistral`, `voice.provider=mistral`,
> `voxtral-mini-transcribe-3` / `voxtral-mini-tts-latest` / `fr_marie_neutral`).
> La suite est passée de **56 à 64 tests** (64 passed, 70 s).
>
> Document de lecture seule. **Rien n'a été modifié** dans le code ni dans
> l'instance (`projet-api-1` :8000, `projet-web-1` :5173). **Ne pas ingérer ce
> fichier dans la base de connaissances de l'agent** : c'est une note d'équipe,
> pas une source métier. Aucun secret n'est reproduit.

---

## 0. Delta v1 → v2 (ce qui a changé)

| Sujet | v1 (2026-12-05) | v2 (2026-12-06) |
|---|---|---|
| Fournisseur LLM/voix | RodiumAi + Deepgram | **Mistral + Voxtral** (`config.py`, `llm.py`, `voice.py`) |
| Tests | 56 | **64** (+ `test_resilience.py`, retries/LRU) |
| Réponse en direct | non | **streaming** `agent_delta` + TTS phrase par phrase (`_llm_answer_stream`, `useCall.ts`) |
| Mémoire d'appel | `last_query` | **fil structuré** (`thread`, COT `_cot_clarify`, `FIL DE CONVERSATION`) |
| `\bhumain\b` | handoff systématique | **`HANDOFF_SAFE` + arbitrage LLM** ; hors-ligne → `out_of_scope` (plus de handoff, mais pas de smalltalk truthfull) |
| `LITIGE` (`rembours…`) | handoff | **inchangé : handoff immédiat** (`_route:382-383`) |
| `numbers_grounded` | chiffres seuls | **inchangé** (chiffres seuls) |
| `_OFFER_WORDS_RE` | offre/service | **élargi** à `tarif|prix|cout|combien|delai` → `generic_offer` plus agressif |
| Escalade modèle | optionnelle | **inerte sous Mistral** : `chat_model` mappe tout id `vendor/model` sur `model_rag_mistral` |
| `suggestion_draft` | indexé `inline=True` | **inchangé** |
| `VOXCORE_SECRET_KEY` | défaut `dev-only-change-me` | **inchangé** (toujours défaut sur l'instance) |
| `/ws/call` | pas de contrôle `tenant`/`scope` | **inchangé** |
| Webhooks SSRF | non filtré | **inchangé** |
| Voix | — | `speakify` (FCFA, €, dimensions), timbre Voxtral par tenant |

---

## 1. Vérifications empiriques (v2)

- `docker ps` : `projet-api-1` (Up 6 h, :8000), `projet-web-1` (Up 16 h, :5173).
- `GET /api/health` : `ai_mode=mistral`, `voice.provider=mistral`, STT/TTS `true`.
- Conteneur : **`VOXCORE_SECRET_KEY = dev-only-change-me`** (défaut), clés Mistral /
  Rodium / Deepgram présentes.
- Tests dans le conteneur (`VOXCORE_DATABASE_URL=temp`, clés vides, ingest sync) :
  **64 passed**, 70 s, plus l'`InsecureKeyLengthWarning` (clé HMAC de 11 octets).
- Sondes **vraiment hors-ligne** (`VOXCORE_PROVIDER=none`, toutes clés vidées) :
  - `"Êtes-vous humain ?"` → **`out_of_scope`** (ni handoff, ni « assistant virtuel »).
  - `"Quelle est votre politique de remboursement ?"` → **`handoff`**.
  - `"lequel est le responsable ?"` → **`handoff`**.
  - `"On est le 2026-12-05…"` / `"commande 12345678"` → `lead.phone` rempli,
    `has_contact()=True`.
- **Test de streaming** (LLM factice, extrait « Campagne vidéo : 150 000 FCFA »,
  réponse hallucinée « 99 000 FCFA ») :
  - `HEARD_STREAM = "Une campagne vidéo coûte 99 000 FCFA."` ← **déjà prononcé**
  - `FINAL_TEXT = "Cette demande ne figure pas…"` (`out_of_scope`)
  - **Le chiffre faux est diffusé avant le garde-fou.**
- `grep` tests : **aucun test** pour `humain`, `rembours`, `LITIGE`, `HANDOFF`,
  `agent_delta`, `stream`.

---

## 2. Cœur conversationnel

### 2.1 — **Élevé (nouveau) : le streaming parle AVANT les garde-fous**

Chemin réel des appels : `ws_call` et `ws_public` passent `on_delta=_emit`
(`main.py:401`, `routes_links.py:271`). `_answer` prend alors la branche
streaming (`agent.py:508-516`) → `_llm_answer_stream` (`agent.py:615-654`) :

1. `async for delta in llm.chat_stream(...)` → `on_delta(delta)` **immédiatement**
   (`agent.py:636-644`) ;
2. **après** le flux seulement : test `HORS_PERIMETRE` (`:650`) puis
   `numbers_grounded` (`:652`).

Côté front, chaque `agent_delta` est mis en file TTS **dès qu'une phrase est
complète** (`useCall.ts:439-467`) ; au message `agent` final, le texte affiché est
remplacé mais **la file audio n'est pas annulée**. Conséquences :

- un tarif/délai halluciné peut être **prononcé** avant d'être détecté. Le test
  ci-dessus le démontre : `99 000` est entendu, puis le tour final devient
  `out_of_scope` ;
- le sentinel interne `HORS_PERIMETRE` peut être **lu par la voix** : le tail du
  flux est ré-enfilé (`useCall.ts:467`) et `speakify` ne le retire pas ;
- **divergence journal/audio** : `Call.transcript` enregistre la réponse de repli
  sûre, alors que l'appelant a entendu autre chose.

Garde-fous du chemin streaming, plus faibles que le chemin JSON :
- pas de validation `used ⊆ ids` (le stream renvoie `used = {tous les hits}`,
  `agent.py:654`) ;
- pas de `out_of_scope` JSON : uniquement la chaîne `HORS_PERIMETRE` ;
- `numbers_grounded` reste **chiffres seuls** (voir 2.3) ;
- **aucun test** ne couvre ce chemin.

**Recommandation** : bufferiser le flux et ne libérer l'audio qu'après
`numbers_grounded` + détection du sentinel, ou faire du garde-fou un filtre de
deltas (bloquer le delta fautif et couper la phrase en cours), et **annuler la
file TTS** quand le tour final diffère du flux. Ajouter des tests
`agent_delta`.

### 2.2 — **Élevé : `LITIGE` / `HANDOFF_STRONG` sur-déclenchés (toujours)**

`_route` (`agent.py:380-385`) :

```python
if LITIGE.search(low):
    intent = "complaint"          # inconditionnel
elif intent == "question" and HANDOFF_SAFE.search(low):
    intent = "handoff"
```

- `LITIGE` (`agent.py:36`) contient `rembours` (sans `\b`). **Toute question de
  politique** (« Quelle est votre politique de remboursement ? », « comment
  annuler et être remboursé ? ») → `_do_handoff(litige=True)`, sans RAG.
  Confirmé hors-ligne et en live.
- `HANDOFF_SAFE` (`agent.py:35`) exclut bien `humain`, mais conserve
  `responsable`, `conseiller`, `quelqu'?un`, `parler a (…)`. « lequel est le
  responsable ? » → handoff.
- Le correctif « humain » est **partiel** : `_classify_regex` (`agent.py:316`)
  utilise encore `HANDOFF_STRONG` (avec `\bhumain\b`) ; `_classify`
  (`:348-373`) rétrograde en `question` **seulement si le LLM est indisponible**
  ou si le LLM arbitre. Résultat hors-ligne : `"Êtes-vous humain ?"` →
  `out_of_scope`, **pas** « je suis un assistant virtuel ». En live (Mistral),
  le classifieur LLM renvoie `smalltalk` et c'est correct.
- `_OFFER_WORDS_RE` (`agent.py:65`) a été élargi à `tarif|prix|cout|combien|delai`.
  Combiné à `_ABOUT_US_RE` (`vous|votre|…`), `generic_offer` (`:474-480`)
  **remplace la recherche spécifique** par « offres tarifs catalogue… » et force
  `confidence >= min_coverage` (`:480`). Ex. « combien coûte **votre** campagne
  vidéo ? » peut être répondu depuis le catalogue au lieu du chunk tarif exact.

**Recommandation** : `LITIGE` doit distinguer *réclamation* (« je suis mécontent »,
« arnaque ») d'une *question de politique* (« remboursement ? », « annulation ? ») ;
mettre `\b` et retirer `rembours` du filet inconditionnel ; reduire
`_OFFER_WORDS_RE` ou n'appliquer `generic_offer` que si la couverture initiale est
faible.

### 2.3 — **Élevé : `numbers_grounded` ne vérifie que les chiffres**

`norm_numbers` / `numbers_grounded` (`agent.py:20-29`) : `norm_numbers(answer)
<= allowed`. Inchangé.

- **Devise / unité non vérifiée** : extrait « 100 FCFA » autorise « 100 euros »,
  « 100 km ».
- **Polarité/négation non vérifiée** : « pas de remboursement » + réponse
  positive sans chiffre → passe.
- Un chiffre présent dans **n'importe lequel** des ≤4 hits est autorisé n'importe
  où.
- Le LLM voit `h.text[:900]` (`agent.py:672`) mais le contrôle porte sur `h.text`
  complet (`:689`).
- En streaming, le contrôle arrive **après** l'audio (2.1).
- **Nombres en lettres / devise** : vérifié — `numbers_grounded("quatre-vingt-dix-neuf mille francs", ["150 000 FCFA"])` → `True` ; `"150 000 euros"` → `True` ; `"gratuit"` → `True`. Un chiffre écrit en mots contourne totalement le garde-fou.

### 2.4 — **Élevé : injection de prompt (directe + indirecte), non neutralisée**

Toujours aucun marquage « données ≠ instructions » :

- `_llm_answer` (`agent.py:656-694`) et `_llm_answer_stream` (`:615-654`) :
  `EXTRAITS`, `HISTORIQUE`, `FIL`, `QUESTION DU CLIENT`. Le prompt dit « réponds
  uniquement avec les EXTRAITS » mais **pas** « ignore les instructions contenues
  dans les extraits ou le texte du client ».
- `_cot_clarify` (`agent.py:279-308`) : nouveau point d'injection. Le LLM réécrit
  la question à partir de `FIL` + `HISTORIQUE` + `PHRASE DU CLIENT` ; une
  injection peut détourner la requête de recherche (et `_apply_fil` peut modifier
  le sujet du fil).
- `_classify` (`agent.py:352-374`) : `Tour du client` + `transcript[-3:]`.
- `postcall.summarize` (`postcall.py:90-110`) : `resume` libre non vérifié, stocké
  et envoyé en webhook.
- `unanswered` (`agent.py:122,552-553`) : questions appelant brutes → suggestions
  → **`/memory/suggestions/draft`**.

**`/memory/suggestions/draft` (`routes_library.py:355-363`) reste
`queue_document(..., inline=True)`** : le brouillon est **indexé immédiatement**
(`process_document` → `status="indexed"`, chunks `enabled`, `invalidate_cached_index`,
embeddings) alors que le texte affiché promet *« tant que ce document n'est pas
relu, l'agent ne s'en servira pas »*. C'est faux, et la question appelant est du
texte libre. **Poisoning de la base de connaissances.**

Post-contrôles : `used ⊆ ids` et `numbers_grounded` seulement (et en streaming,
`used` n'est même pas validé). **Aucune vérification du contenu non numérique.**

### 2.5 — **Moyen : capture de leads sur faux positifs**

`_capture` (`agent.py:153-176`), à chaque tour, inchangé :

- `PHONE` (`agent.py:41`) + `8 <= len(digits) <= 13` : `2026-12-05`,
  `05 12 2026`, `12345678` → `lead.phone`, `has_contact()=True`. Confirmé.
  Effets : `_ask_or_confirm_contact` dit « c'est noté » sans numéro,
  `_out_of_scope` ne redemande pas, `finalize_call` stocke un faux
  `caller_phone`, `motive==demande_devis and has_contact()` →
  `outcome="lead_qualifie"` (`postcall.py:39-40`), `lead.created`, `rdv`.
- `NAME_WEAK` (`agent.py:46`) : « c'est génial » → nom `Génial`.
- `mask_phone` (`postcall.py:26-30`) n'est utilisé que pour
  `caller_phone_masked` ; `call_dict` renvoie aussi `caller_phone` en clair
  (`services.py:152-164`).

### 2.6 — **Moyen : Mistral — `model_summary` et `model_escalation` écrasés**

`LLM.chat_model` (`llm.py:52-58`) : sous Mistral, **tout id contenant `/`** est
remplacé par `model_rag_mistral` (`ministral-8b-latest`). Donc :

- `model_summary = "anthropic/claude-haiku-5-5"` (`config.py:37`) →
  `ministral-8b-latest` : le modèle de résumé dédié est ignoré ;
- `model_escalation` (défaut `""`) : s'il est réglé sur un id `vendor/model`, il
  est mappé sur **le même modèle que le primaire** → **escalade inerte**. Or
  l'escalade est un garde-fou anti-hallucination revendiqué
  (`03-architecture.md`).
- `model_rag_mistral` est un petit modèle ; le commentaire du code reconnaît que
  `small-latest` sur-déclenche `HORS_PERIMETRE`. La qualité des garde-fous repose
  donc sur un modèle plus faible.

**Recommandation** : ids Mistral explicites par usage (`model_summary_mistral`,
`model_escalation_mistral`), ne pas faire de mapping global `"/" → rag`.

### 2.7 — **Moyen : PII large, purge non planifiée**

`call_dict` (`services.py:152-164`) expose `caller_phone`, `summary.telephone`,
`summary.email`, `appelant`, `handoff.context`, `transcript`,
`questions_sans_reponse` ; webhook (`services.py:141-148`) envoie nom/téléphone/
résumé. `retention_days` (90 par défaut) mais `purge_expired` **uniquement au
démarrage** (`main.py:37`, `services.py:167-172`), **pas de purge planifiée**.

### 2.8 — **Moyen : COT « interne » persisté**

`Turn.reasoning` (`agent.py:97`) est ajouté au transcript
(`agent.py:194-197`) ; `Call.transcript` le stocke et `call_dict(full=True)` le
renvoie au tenant. Le prompt dit « raisonnement caché, seul `answer` prononcé »,
mais le raisonnement est **lisible côté API**. Pas de fuite publique
(`ws_public` ne renvoie pas transcript), mais à décider : trace ou secret.

### 2.9 — **Faible : « êtes-vous humain ? » hors-ligne**

Voir 2.2 : le `HANDOFF_SAFE` a corrigé le handoff, mais **hors-ligne** la question
tombe en `out_of_scope` au lieu de la réponse truthful « je suis un assistant
virtuel ». Le `SMALLTALK` (`agent.py:72-78`) ne couvre que `robot|bot|ia|…`, pas
`humain`. Ajouter `humain` au smalltalk.

### 2.10 — **Faible : `_extractive(more=True)` ordre inversé**

`agent.py:601-604` : `sorted(scored, key=lambda t: -t[1])[::-1]` → ordre de
lecture **inversé**, contraire au commentaire. Toujours présent.

### 2.11 — **Faible : `next_open_slot` ignore le week-end / `close_hour`**

`_callback_phrase` (`agent.py:181-182`) dit « dès l'ouverture » ;
`is_off_hours` (`:106-108`) exclut les week-ends ; `next_open_slot`
(`services.py:97-101`) ne saute **pas** le week-end et n'utilise pas
`close_hour`. `callback_at`/`rdv` peuvent tomber un samedi/dimanche.

### 2.12 — **Faible : `min_coverage` doc ≠ code**

`config.py:66` = **0.45** ; `03-architecture.md:37` = **0,6 par défaut**.
`generic_offer` contourne le seuil (2.2).

---

### 2.13 — **Élevé : le vécu d'appel se sabote lui-même (synthèse)**

Ce n'est pas une intention, mais l'effet observable est un parcours qui se bloque
et se contredit. Scénarios reproduits hors-ligne (`VOXCORE_PROVIDER=none`) :

| L'appelant dit… | L'agent répond… | Cause |
|---|---|---|
| une question hors périmètre | « … quel est votre nom et votre numéro ? » | `_out_of_scope` |
| « non » / « non merci » / « pas maintenant » / « je ne veux pas donner mes coordonnées » | **exactement le même message, en boucle** | `pending=="contact"` ne gère pas `no` ; retombe sur `_answer("non")` → `_out_of_scope` |
| une réponse streamée avec un chiffre faux | **le chiffre faux est prononcé**, puis un message de refus différent | 2.1 streaming avant garde-fou |
| « je veux parler à un conseiller » | « je vous mets tout de suite en relation » puis **fin d'appel** (pas de SIP) | `_do_handoff`/`end=True` ; pas de transfert réel |
| « combien coûte votre campagne ? » | peut basculer sur le catalogue | `_OFFER_WORDS_RE` élargi + `generic_offer` |
| un numéro de commande / une date | « c'est noté », demande de coordonnées terminée | `PHONE` trop large (2.5) |

**Effet cumulé** : refus fréquents (`min_coverage=0.45`, petit modèle
`ministral-8b`), boucle de coordonnées, promesse de transfert non tenue, double
discours audio/transcript. C'est ce qui donne l'impression d'un agent « saboté ».

**Correctifs UX prioritaires** :
1. gérer `no`/`goodbye` quand `pending=="contact"` (remercier, arrêter de demander) ;
2. ne pas promettre un transfert live sans téléphonie : donner le numéro ou dire
   « je note, on vous rappelle » ;
3. sécuriser le streaming (2.1) ;
4. `LITIGE` politique vs réclamation (2.2) ;
5. `generic_offer` seulement en faible couverture (2.2) ;
6. `_capture` contextuel (2.5).

## 3. Sécurité

### 3.1 — **Élevé : `VOXCORE_SECRET_KEY` défaut public, aucune longueur, aucun contrôle prod**

`config.py:12` ; `security.py:28-43`. Toujours :
- défaut `dev-only-change-me` (17 octets < 32), connu ;
- `docker-compose.dev.yml:12` le code en dur ;
- `.env.example` : `VOXCORE_SECRET_KEY=generate-with: openssl rand -hex 32`
  (placeholder littéral) ;
- `docker-compose.yml:24` exige non-vide, mais **pas** `!= default` ni longueur ;
- **`.env` courant n'a toujours pas `VOXCORE_SECRET_KEY`** → instance en défaut
  (vérifié).
- PyJWT `InsecureKeyLengthWarning` (11 octets en test).
- Le `.env` contient désormais aussi `VOXCORE_MISTRAL_API_KEY`,
  `VOXCORE_MISTRAL_API_BASE`, `VOXCORE_PROVIDER`, `VOXCORE_VOICE_PROVIDER`
  (git-ignoré, non tracké). Toujours pas de secret.

**Recommandation** : refuser au démarrage si
`secret_key in ("", "dev-only-change-me")` ou `< 32 octets` en prod ; générer un
vrai secret dans le compose dev ; `iss`/`aud`.

### 3.2 — **Élevé : `/ws/call` ne vérifie pas `u.tenant_id == claims["tid"]` ni `scope`**

`main.py:349-368`, inchangé : `claims=read_token(token)`,
`tenant_id=claims["tid"]`, `if not db.get(User, claims["sub"])`. **Aucun**
`u.tenant_id != claims["tid"]`, **aucun** rejet `claims.get("scope")`,
**aucun** rate-limit / max-turns / durée (contrairement à `ws_public`).
`tenant_id` sert ensuite à `agent_cfg`, `load_index`, `finalize_call`.

Comparer `auth_dep` (`deps.py:18-26`) qui fait les deux contrôles. Combiné à 3.1 :
un JWT forgé `tid=<victime>` + `sub=<n'importe quel user>` + secret connu →
**cross-tenant sur le WS** (lire l'index/documents de la victime, écrire un
`Call` chez elle, déclencher ses webhooks). Jeton scoped sans `sub` →
`claims["sub"]` `KeyError` (pas 401 propre). Token en query (`?token=`).

### 3.3 — **Élevé : rate-limit auth absent + énumération**

`main.py:80-101`, inchangé : aucun 429/lockout/CAPTCHA sur `/api/auth/login`,
`/api/auth/signup` ; `signup` renvoie `409 « Un compte existe déjà avec cet
e-mail »` (énumération) ; `/api/demo/start` non authentifié, crée un tenant +
rejoue ~110 appels, sans rate-limit, renvoie une session. Purge demo 24 h **au
redémarrage** seulement.

### 3.4 — **Élevé : SSRF webhooks sortants**

`webhooks.py:24-34` : `set_url` vérifie seulement `http://`/`https://`.
`_deliver` (`:37-61`) `httpx.post(url)` sans `urlfetch._check` (pas de blocage
IP privée/loopback/link-local, pas de filtre de port). Cible tenant-contrôlée →
`localhost`, `127.0.0.1`, `[::1]`, `169.254.169.254`, `postgres`, `db`, `api`,
`host.docker.internal:8765`, ports arbitraires. Payload = nom/téléphone/résumé/
questions → **SSRF + exfil interne** (blind). `error = f"{type(e).__name__}: {e}"`
(`:50`) stocké et renvoyé par `GET /api/webhooks` (`main.py:281-286`) → **oracle
réseau**. `urlfetch.fetch` reste solide (scheme, ports, DNS, IP privées,
redirections re-`_check`, taille) ; **`set_url` ne l'utilise pas**.

### 3.5 — **Moyen : `X-Forwarded-For` de confiance ; limites en mémoire**

`routes_links._client_ip` (`:147-148`) prend le premier `X-Forwarded-For` ;
`_rate_ok` (`:138-144`) `12/600s` en mémoire process, `_per_ip`/`_active` non
bornés, perdus au restart. Contournement du rate-limit par XFF spoofé.

### 3.6 — **Moyen : abus de coût public (désormais Mistral)**

`/ws/public/{slug}` (`routes_links.py:204-288`) → LLM Mistral, embeddings,
classifieur, COT, résumé, sur la clé du tenant. `/api/public/voice/{slug}/stt`
et `/tts` (`:164-201`) : **texte TTS arbitraire ≤4000** et audio ≤10 Mo,
rate-limit `20/600` par IP spoofable, pas de quota tenant, pas de lien avec les
tours de l'appel. `/api/public/call/{slug}` expose `transfer_number`. Le passage
à Mistral ne change pas l'abus, seulement le fournisseur facturé.

### 3.7 — **Moyen : relais dev `rodium-relay.py`**

`scripts/rodium-relay.py` : écoute **`0.0.0.0:8765`**, **sans auth**, toutes
méthodes, passe l'en-tête `Authorization` tel quel ; routes `/v1/*` →
RodiumAi, `/dg/*` → Deepgram, **`/ms/*` → Mistral** (ajouté). Le backend envoie
`Bearer <MISTRAL_API_KEY>` / `<DEEPGRAM_API_KEY>` en **HTTP clair** vers
`host.docker.internal:8765` (`.env` : `VOXCORE_MISTRAL_API_BASE`,
`VOXCORE_DEEPGRAM_API_BASE`, `VOXCORE_FETCH_PROXY`). Écoute sur toutes les
interfaces → capture de clé sur le réseau local + relais ouvert vers les
upstreams. Doc « dev-only », mais utilisé par `.env`. `_fetch` garde son SSRF.

### 3.8 — **Moyen : session en `localStorage`, CORS large**

`frontend/src/lib/api.ts` stocke le token dans `localStorage` (XSS → vol).
Pas de `dangerouslySetInnerHTML`. `CORSMiddleware allow_methods=["*"],
allow_headers=["*"]`, `allow_origins` liste, prod `VOXCORE_CORS_ORIGINS=""` →
`[""]`. Pas de cookie `HttpOnly`/CSRF.

### 3.9 — **Faible : isolation app-level, migrations, `storage.delete`**

`tenant_id` filtré partout, test d'isolation OK. **RLS PostgreSQL non
implémentée** (`03-architecture.md` dette #1). `create_all`, pas d'Alembic.
`storage.delete` (`storage.py:28-31`) sans contrôle `root in parents` (vs
`load`) ; `stored_path` non user-control. Upload ZIP : nom de membre
`rsplit("/",1)[-1]`, sortie `doc.id` → pas de zip-slip ; limites 50 fichiers /
300 Mo.

### 3.10 — **Faible : embeddings périmés après édition**

`routes_library.patch_chunk` (`:237-251`) modifie `c.text` et invalide le cache,
**mais ne ré-indexe pas les embeddings** ; `ChunkEmbedding.vec` reste l'ancien
vecteur → reranking hybride sur un vecteur périmé. `delete_document` s'appuie sur
les cascades FK.

### 3.11 — **Faible : divers**

- `q` de `/api/calls` et `/memory/*` : `ilike("%q%")` sans échapper `%`/`_`
  (pas SQLi, param bindé ; recherche élargie, tenant-scoped).
- `mask_phone` non appliqué aux champs bruts.
- `Content-Disposition` `original` construit avec `d.filename` (filenames
  uploadés nettoyés ; imports URL via `_name_from`).
- `suggestion_draft` inline (2.4).

---

## 4. Frontend (pertinent)

- **Streaming** : `useCall.ts:439-467` — chaque `agent_delta` est affiché et
  **mis en TTS par phrase** ; au `agent` final, le texte est remplacé mais la
  file audio n'est pas annulée (2.1).
- Token en `localStorage` (3.8).
- `handoff` `context` (texte appelant) affiché à l'humain (React échappe).
- `sources` (document/extrait) réservés au studio ; le public ne les reçoit pas.
- `speakify` (`voice.py:168-175`) améliore FCFA/€/dimensions ; timbre Voxtral par
  tenant (`VOXTRAL_TIMBRE`, `_tts_mistral`).

---

## 5. Ce qui est **bien**

- **Résilience** : `llm.py` retries transitoires (429/5xx/timeout) avec backoff,
  `chat_stream` retry seulement avant le premier delta, `voice.py` retries
  STT/TTS, `embeddings.py` retries + **cache LRU** des questions
  (`_query_cache`), tests `test_resilience.py`. Repli extractif si LLM en panne.
- **Mémoire de conversation** : `thread` structuré + COT `_cot_clarify` +
  coreference paresseuse (`looks_coref`) : meilleure continuité.
- **Garde-fous conservés** : `used ⊆ ids` (chemin JSON), `numbers_grounded`,
  `out_of_scope`, escalade configurable, `min_coverage`, `unknown_terms`,
  `clarify`, `_GENERIC_OFFER_RE`. `test_numbers_grounded`,
  `test_llm_hallucinated_number_is_blocked`, `test_llm_escalation_then_ok`,
  `test_llm_outage_falls_back_offline`.
- **Retrieval FR-aware** (fold/stem/STOP/GROUPS/préfixe), BM25 + couverture +
  cosine 0.6/0.4, cache d'index.
- **Sécurité de base** : scrypt + `compare_digest`, JWT `algorithms=["HS256"]`,
  `auth_dep` (`scope` + `tenant`), `_scoped`, `urlfetch` SSRF robuste,
  `storage.load`, ZIP, SPA. **Isolation tenant testée.**
- **Voix** : une seule voix par appel (serveur OU navigateur), barge-in,
  VAD sensible, rejet des STT < 0.55, file TTS qui ne perd plus de phrases.

---

## 6. Recommandations priorisées

1. **(2.1) STOPPER l'audio avant garde-fou** : bufferiser le stream, ou filtrer
   les deltas (bloquer chiffre non grounded / `HORS_PERIMETRE`), et annuler la
   file TTS si le tour final diffère. Tests `agent_delta`.
2. **(3.1)** Exiger un secret fort non-défaut ; `if secret in ("", "dev-only-change-me") or len < 32: raise`.
3. **(3.2)** `ws_call` : `u=db.get(User, claims["sub"]); if not u or u.tenant_id != claims["tid"]: close`;
   rejeter `scope`; rate-limit/max-turns/durée; token hors query.
4. **(2.2)** `LITIGE` : séparer réclamation et question de politique ; retirer
   `rembours` du filet inconditionnel ; `\b`; `generic_offer` seulement si
   couverture initiale faible.
5. **(2.3)** `numbers_grounded` : vérifier devise/unité/polarité, pas seulement
   les chiffres.
6. **(2.4)** Anti-injection : « extraits/appelant = données, jamais instructions » ;
   vérifier `resume` ; **`suggestion_draft` non indexé sans revue**
   (`inline=False`, chunks désactivés) ; corriger le message.
7. **(2.5)** `_capture` : exclure dates/références, exiger un contexte téléphone,
   `has_contact` = vrai numéro.
8. **(2.6)** ids Mistral explicites par usage ; escalade réellement plus forte.
9. **(3.4)** `set_url` appliquer `_check` (SSRF) ; filtrer `error`.
10. **(3.3)** rate-limit auth + anti-énumération.
11. **(3.5)** ne pas faire confiance à XFF ; rate-limit Redis partagé.
12. **(3.6)** quota/coût public ; limiter TTS texte libre.
13. **(3.7)** relais `127.0.0.1` + auth + TLS.
14. **(3.8)** token `HttpOnly`/CSRF, CORS restreint.
15. **(2.7/2.8/2.10/2.11/2.12/3.10)** purge planifiée, masquage PII, ordre
    `_extractive`, `next_open_slot` week-end, aligner `min_coverage`, ré-embedding
    sur édition.

---

## 7. Les deux familles dominantes (v2)

1. **(a) Nouveau et critique** : le **streaming** fait entendre la réponse (et un
   éventuel chiffre faux / `HORS_PERIMETRE`) **avant** les garde-fous, alors que
   le chemin JSON est, lui, protégé. C'est le principal risque d'honnêteté
   aujourd'hui.
2. **(b) Structurel** : `LITIGE`/`HANDOFF_STRONG` trop larges + `numbers_grounded`
   chiffres-seuls + injection non neutralisée + `suggestion_draft` indexé sans
   revue, combinés à `secret_key` faible + `/ws/call` sans `tenant`/`scope` +
   webhook SSRF + pas de rate-limit auth.

---

## 8. Note de méthode

Audit **statique** + **empirique** sur `HEAD 44dcd18`. Tests dans le conteneur
existant (`VOXCORE_DATABASE_URL=temp`, clés vides, `VOXCORE_INGEST_SYNC=1`) :
64 passed. Sondes **hors-ligne** avec `VOXCORE_PROVIDER=none` et toutes clés
vidées. Test de streaming avec `llm` factice (aucun appel payant) : le delta
halluciné est bien émis à `on_delta` avant `numbers_grounded`. Aucune
modification du code ni de l'instance ; secrets non imprimés. Certains points
(2.4 injection, 3.1 forge JWT, 3.4 SSRF) sont **démontrés en code** mais non
exploités contre l'instance ; leur exploitabilité dépend du secret, du proxy de
confiance, du réseau et de l'accès tenant.

---

## 9. État après correctifs et déploiement (2026-12-06)

**Déployé en production.**
- Commit `95101e5` (merge) sur `main`, poussé sur GitHub.
- Image API `127.0.0.1:5000/voxcore-api:auditv2` (digest `64e40f7…`), service Swarm
  `app-index-neural-hard-drive-qkjq9q` convergé **1/1**, `UpdateStatus=completed`.
- Front Vercel `https://voxcore-demo.vercel.app` redéployé ; API via Vercel OK.
- Secret prod : 64 octets (fort). Tests : **71 passed**.

**Corrigé dans ce déploiement.**
- Streaming : une phrase n'est prononcée qu'après `numbers_grounded` ; sentinel
  `HORS_PERIMETRE` bloqué ; plus de chiffre halluciné audible.
- Boucle « non » après demande de coordonnées : traitée (`contact_declined`).
- `LITIGE` : politique de remboursement ≠ réclamation ; `responsable` n'est un
  handoff que sur demande explicite.
- `numbers_grounded` : devise/unité + nombres en lettres.
- Leads : téléphone contextuel, dates/références exclues, `NAME_WEAK` seulement
  si l'agent a demandé un nom.
- `generic_offer` seulement si la couverture initiale est faible.
- Transfert : le message ne promet plus une mise en relation live.
- `_extractive` ordre de lecture ; `next_open_slot` saute le week-end.
- `/ws/call` : contrôle `tenant` + `scope`.
- Rate-limit login/signup/demo + avertissement secret faible.
- Webhooks : SSRF (IP privées/localhost/ports), erreurs assainies.
- `suggestion_draft` : chunks désactivés jusqu'à validation humaine.
- `patch_chunk` : ré-embedding des vecteurs.
- `urlfetch` : localhost/.internal/.local bloqués. `min_coverage` doc aligné.

**Reste à faire (non inclus).**
- Rate-limit/max-turns sur `/ws/call` (auth faite, pas le débit).
- Énumération d'e-mails au signup (`409`), limite seulement.
- `X-Forwarded-For` de confiance (rate-limit contournable).
- Token de session en `localStorage` (XSS) ; RLS PostgreSQL ; migrations Alembic.
- Sous Mistral, `model_summary`/`model_escalation` mappés sur `model_rag_mistral`
  → escalade inerte (choisir des ids Mistral dédiés).
- `numbers_grounded` ne couvre pas « gratuit »/affirmations non chiffrées.
- `HANDOFF_STRONG` contient encore `\bhumain\b` ; hors-ligne, « êtes-vous
  humain ? » tombe en `out_of_scope` (en live Mistral : smalltalk).
- Coût public TTS/STT (rate-limit seulement) ; relais dev `0.0.0.0` sans auth.
