[object Object]

---

## 7. Deuxième passe — points restants + animations

| Réf | Correctif | Fichier |
|---|---|---|
| B5 | Filtres du journal : rangée horizontalement scrollable avec fondu de fin, plus de « Résolus » orphelin | `calls.css` |
| B6 | Palette Ctrl K : fondu bas + scrollbar fine, l'item coupé est annoncé | `shell.css` |
| B7 | Carte « Comment ça marche » resserrée (padding, téléphone et orbe réduits) | `links.css`, `Links.tsx` |
| B9 | Placeholder de la mémoire raccourci (« Ex. tarif d'une campagne ? »), plus tronqué | `Library.tsx` |
| B10 | Titres lisibles dérivés du fichier quand le backend n'a pas extrait de titre (`Procedure sav`, `Affiche promo decembre`) + seed démo sans doublons de noms | `formats.tsx`, `Library.tsx`, `DocView.tsx`, `demo.py` |
| B11 | Badges de l'appel public raccourcis (« Hors horaires couverts », « Conseiller disponible ») | `PublicCall.tsx`, `public.css` |
| B12 | Échelle d'issue unifiée : Lead = violet, Résolu = vert, Transféré = bleu, À rappeler = ambre | `format.ts` |

### Animations / individualisme / étanchéité

- **Transition de page** : fondu 200 ms à chaque changement de route (`.route` + `page-in`).
- **Onglets** : entrée `rise` 260 ms sur les contenus Mémoire/Document.
- **Stagger** : étagère, faits et rappels apparaissent en cascade (35 ms/item, max 8).
- **État pressé** : `.btn:active` (1 px + 0.99) en plus des hovers existants.
- **Orbe par écran** : nouveau tempo `--orb-e` — calme sur l'accueil (1.5), énergique à l'atelier (0.72), lent dans le téléphone des liens (1.8), posé sur l'auth (1.25) et l'appel public (1.1). Même ADN, geste différent.
- **Étanchéité** : corrections de débordement (`.jr-pills`, `.seg`, badges système) et grilles « contenu + colonne » alignées en haut.

Vérifications : `tsc --noEmit` OK, build Vite OK, aucune erreur console, `scrollWidth = 390` sur Journal/Agent/Mémoire/Liens en mobile.

### Livraison

- Frontend : https://voxcore-demo.vercel.app
- Dépôt public : https://github.com/thelabofferdi/voxcore-ai
- L'archive Docker de 800 Mo (`images/voxcore-images.tar.gz`) est exclue du dépôt (limite GitHub de 100 Mo par fichier) ; tout le code, les compose, le backend, le frontend et l'audit sont présents.
