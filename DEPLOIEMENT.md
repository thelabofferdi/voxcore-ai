# Déploiement VoxCore AI

## URLs

| Élément | URL |
|---|---|
| Frontend (Vercel) | https://voxcore-demo.vercel.app |
| API (Dokploy / Swarm) | https://voxcore-api.158.220.99.241.sslip.io |
| Dépôt GitHub | https://github.com/thelabofferdi/voxcore-ai |

## Câblage

- **REST** : le front appelle `/api/*`. Vercel le réécrit vers
  `https://voxcore-api.158.220.99.241.sslip.io/api/*` (`vercel.json`).
  Même origine côté navigateur → **aucun CORS à configurer**.
- **WebSocket** : Vercel ne relaie pas les upgrades WS. Le front se connecte
  donc directement à l'API via `VITE_WS_BASE` (variable d'environnement Vercel
  de production) :
  `wss://voxcore-api.158.220.99.241.sslip.io`.
- **Liens d'appel partagés** : ils utilisent l'origine du front (Vercel), donc
  les clients ouvrent bien l'écran d'appel public ; seul le WS part vers l'API.

## Comportement attendu

- `GET /api/health` via Vercel : ~1,6 s.
- « Explorer la démo guidée » : ~28–31 s (le backend rejoue 110 appels pour
  créer un espace neuf). C'est le seul point lent ; ne pas rafraîchir pendant
  le chargement.
- Atelier et appel public : WebSocket direct, testés en production
  (« En ligne · 00:04 » et « en direct · 00:02 »).

## Reste à faire (DNS)

Créer dans la zone `enarilab.xyz` :

```
A  voxcore.enarilab.xyz  →  158.220.99.241   (DNS only, nuage gris)
```

Puis ajouter le domaine dans Dokploy (port 8000, HTTPS Let's Encrypt). Le
`CORS` n'est nécessaire que si le front est servi depuis ce domaine **sans**
la réécriture Vercel.

## Domaine retenu

Le front **reste sur le domaine Vercel actuel** :

**https://voxcore-demo.vercel.app**

Aucun domaine personnalisé ne sera attaché au front. Les liens d'appel
partagés, les redirections d'authentification et les WebSockets utilisent donc
cette origine. Le DNS `voxcore.enarilab.xyz` ci-dessous est **purement
optionnel** et ne concerne que l'API (cosmétique) ; l'API fonctionne déjà en
HTTPS sur son domaine `sslip.io`.
