# VoxCore AI — Identité visuelle (v2, « Aura »)

La première version reprenait les maquettes du canevas (bleu nuit + orange, tableau de bord plat). Elle a été jugée datée.
Cette version repart d'une page blanche. Le détail technique (jetons, composants, règles) est dans `04-design-system.md`.

## Idée directrice
**Une voix qui prend forme.** Le produit est une voix : on la rend visible par une sphère vivante, l'**orbe**, qui change d'énergie
quand l'agent écoute, réfléchit ou parle. L'orbe est le héros de la page d'accueil, le visage de l'agent pendant un appel et le motif de la marque.

## Logo (v2, décembre 2026)
**Symbole** : une bulle de parole (la voix) portant un **V** coupé en deux teintes (blanc à gauche = *Vox*, lavande à droite = *Core*), sur un dégradé violet. Tracé sur une grille de 48 unités ; lisible dès 16 px.
**Logotype** : « VoxCore » en **Bricolage Grotesque** (la police des titres de MemoPli, pour une même famille visuelle), graisse 780, approche resserrée de 4 %, **converti en tracés** : aucune police à installer. *Vox* en encre, *Core* en violet (en lavande sur fond sombre).
**Fichiers** : `frontend/public/brand/` (SVG et PNG : fond clair, fond sombre, monochrome, symbole), `favicon.svg`. Généré par `backend/scripts/make_logo.py` (modifier le script, pas les fichiers). Composants : `Logo` et `LogoMark` (`frontend/src/ui/index.tsx`). **Charte** : page `/marque` (construction, zone de protection, tailles minimales, couleurs, interdits, téléchargements).

## Palette (jetons dans `frontend/src/design/tokens.css`, thème clair et sombre)

| Rôle | Valeur claire | Usage |
|---|---|---|
| Violet | `#5B3DF5` (hover `#4A2EE0`) | actions, sélection, texte d'accent `#4B2FE0` |
| Aura | `#5B3DF5 → #2F8CFF → #14D9B5` | orbe, logo, accents ponctuels |
| Menthe | `#14D9B5` / texte `#0B7F6F` | en ligne, résolu, lecture OCR |
| Soleil | `#F5A524` / texte `#8A5300` | hors horaires, avertissements, tableaux |
| Danger | `#E5384F` / texte `#C42540` | échec, suppression, raccrocher |
| Fonds | `#F3F4FB`, surfaces `#FFFFFF`, verre `rgba(255,255,255,.7)` | pages, cartes, barre latérale flottante |

Le thème sombre (`#0A0B18` / surfaces `#13152B`) est un thème à part entière, pas une inversion. Pourquoi cette palette : l'orbe a besoin de couleurs qui se mélangent en lumière (violet/bleu/menthe) ; le soleil rappelle le climat et sert de contrepoint chaud pour tout ce qui est « hors horaires ».

## Typographie
**Bricolage Grotesque** pour les titres et les grands chiffres (même famille que le logotype et que MemoPli), **Geist** pour l'interface, **Geist Mono** pour les mesures et le JSON. Embarquées via `@fontsource` : aucun appel à un CDN.

## Formes et mouvement
Rayons généreux (14 / 20 / 28 px), boutons en pilule, cartes de verre sur un fond maillé, barre latérale flottante repliable, palette de commandes (Ctrl K).
Le mouvement a un sens : apparition douce, états de l'orbe, **lecture du traitement des documents** (voir ci-dessous). `prefers-reduced-motion` est respecté.

## Ce qui est volontairement montré
1. **Le traitement des documents** : chaque document déposé se déroule en 11 étapes visibles (réception → format → texte → OCR → tableaux → nettoyage → découpage → faits → indexation → base → mémoire de l'agent) sur la vraie page, avec les vraies mesures ; rejouable à tout moment.
2. **La mémoire comme une bibliothèque** : rayons (un livre par document), extraits (corrigeables, désactivables), faits (prix, horaires, contacts), et une question-test qui dit pourquoi l'agent répondrait ou refuserait.
3. **Le lien d'appel** : la page que voit l'appelant est une vraie « conversation téléphonique » (sonnerie, orbe, sous-titres, transfert humain).
