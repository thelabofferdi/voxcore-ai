[object Object]

---

## 6. Correctifs appliqués (vérifiés)

Captures avant/après : `audit-ui/shots/` vs `audit-ui/fixed/`.

| Réf | Correctif | Fichier | Vérification |
|---|---|---|---|
| M1 | Liste « À rappeler » plafonnée à 440 px (scroll interne) + `align-self:start` sur le graphe | `dash.css` | page 1900 → **1414 px**, plus de carte blanche de 900 px |
| M2 | `align-items:start` sur `.mem-ov` + suggestions limitées à 3 | `memory.css`, `Library.tsx` | onglets 898 → **765 px**, visibles au-dessus de la ligne de flottaison |
| M3 | Faits sur 2 lignes : pastille / libellé, source en dessous | `memory.css` | libellé 0–63 px → **187 px**, lisible |
| M4 | `.seg` : retour à la ligne + typo réduite < 560 px | `components.css` | overflow agent mobile 581 → **390 px** |
| M5 | Logo blanc sur le panneau auth | `auth.css` | wordmark lisible (clair) |
| M6 | Scroll auto de l'Atelier seulement si l'appel est lancé | `Atelier.tsx` | scrollY au chargement 236 → **0** |
| B1 | Suppression du texte dupliqué du wizard | `Wizard.tsx` | une seule occurrence par étape |
| B2 | Panneau wizard en colonne scrollable, footer fixe non chevauchant | `wizard.css` | compteur / liens plus masqués |
| B3 | Tableau journal : scroll horizontal + colonne Canal masquée entre 721 et 1200 | `calls.css` | lignes régulières, Issue visible à 1024 |
| B4 | Topbar mobile : nom tronqué, pilule démo sur une ligne | `shell.css` | une seule ligne à 390 px |
| B8 | Espace insécable dans `hourLabel` | `_shared.tsx` | « 08 h – 18 h » ne se coupe plus |
| — | Badge « Embeddings… » qui débordait la carte système | `agent.css` | overflow 415 → **390 px** |

**Reste à traiter après la démo** : B5 (filtres journal mobile), B6 (palette coupée),
B7 (vide de la carte « Comment ça marche »), B9 (placeholder « Interroger la mémoire »),
B10 (données démo dupliquées), B11 (badges de l'appel public), B12 (sémantique des couleurs),
plus tout le volet animations/étanchéité de la section 4.
