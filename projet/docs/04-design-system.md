# VoxCore AI — Design system (v2, 2026 redesign)

The first version copied the mockups of the original canvas (navy + orange, flat dashboard). **It was rejected as dated.**
This version is a clean-sheet redesign. Do not look at the old screenshots; do not reuse navy/orange.

## Product in one breath
VoxCore AI answers a company's phone calls 24 h/24, using only the company's own documents, and turns each call into a
qualified lead. Customers (PME / agences, Cotonou & Lomé; the user "Kévin", 34, smartphone + Excel + WhatsApp) set it up in minutes.
**There is no phone number in the MVP.** The company generates a **call link**, shares it (WhatsApp, site, card), and whoever
opens it speaks to the agent in the browser — a simulated phone call. Under the hood: robust document ingestion
(24 formats, OCR on scans/photos), a visible ingestion pipeline, a browsable "memory library", human handoff, call journal.

## Look & feel — "Aura"
- **Signature element: the voice orb** (`<Orb state=... size=... />`): a living, glassy sphere (violet → blue → mint, a warm sun speck). It is the hero of the landing page, the face of the agent on every call screen, and the brand mark's cousin. It reacts to state (`idle | listening | speaking | thinking | off`). Use it big and confidently, not as a decoration everywhere.
- **Palette** (tokens in `src/design/tokens.css`, light default, `[data-theme="dark"]` supported — *both themes must look intentional*):
  violet `--primary` (#5b3df5) · blue/mint aura gradient `--aura` · mint `--aqua*` = live/ok · sun `--sun*` = off-hours/warm highlights/warnings · danger `--danger*`.
  Backgrounds `--bg`, `--surface`, `--glass`; text `--text`, `--text-2`, `--text-3`; borders `--line`.
- **Type**: Bricolage Grotesque (`--font-display`) for headings and big numbers, Geist (`--font-body`) for UI, Geist Mono (`--font-mono`) for code/JSON/metrics.
- **Shapes**: generous radii (`--r-md 14`, `--r-lg 20`, `--r-xl 28`), pill buttons, soft layered shadows, glass cards over a subtle mesh. A bento-style grid for dashboards. Motion is purposeful (rise-in, orb states); never decorative loops on text. Respect `prefers-reduced-motion`.
- **Not allowed**: emoji as icons, all-caps tracked labels above every heading, a coloured left border on cards, identical card kit repeated 9 times, stock gradients on text everywhere (use `.aura-text` once or twice per page max), lorem ipsum, invented statistics or testimonials.
- Icons: `lucide-react`.

## Shared code you can use (do NOT edit these files — ask in your final report if you need a change)
- `src/design/tokens.css, base.css, components.css` — tokens and primitives: `.btn .btn-primary|aura|soft|outline|ghost|danger .btn-lg|sm|icon`, `.card`, `.card-glass`, `.card-h`, `.badge .badge-primary|ok|warn|danger|info`, `.field` (label + input/select/textarea), `.row2/.row3`, `.seg` (segmented), `.switch`, `.empty`, `.toast`, `.scrim` + `.drawer`, `.msg .bubble .typing` (conversation bubbles), `.orb`, `.logo`, `.aura-text`.
- `src/ui/index.tsx` — `Logo, LogoMark, Orb, Badge, Spinner, Empty, Segmented, Switch, ToastProvider/useToast, useAsync, PageHead`.
- `src/lib/api.ts` (`api<T>(path, {method, body, form, auth})`, `linkUrl`), `lib/auth.tsx` (`useAuth()` → session, login, logout, updateTenant), `lib/types.ts` (all API shapes), `lib/format.ts` (fcfa, dur, hhmm, dayLabel, MOTIVES, OUTCOMES, csv…), `lib/theme.ts` (`useTheme()`), **`lib/useCall.ts`** (the live-call hook for both the in-app studio and the public link page).
- Shell (`src/shell/*`): floating glass sidebar, command palette, top bar, `.page-head` styles (`<PageHead title sub actions kicker/>`). Pages render inside `<main class="stage">`; do not add your own outer padding/max-width.
- Page-specific CSS: create your own file next to your page (e.g. `pages/app/links.css`) and import it from the page. Prefix your class names with the page name to avoid collisions (`.lk-card`, `.dash-kpi`…).

## UX/content rules
- **French**, vouvoiement, short sentences, verbs of action. Say what it does; do not praise "AI". Errors say what to do next.
- Dates/times in Africa/Porto-Novo via `lib/format`. Currency `FCFA` with non-breaking spaces.
- Every list has an **empty state**, a **loading state**, and an **error state** with a retry.
- Destructive actions confirm. Copy actions toast.
- Accessibility: text contrast ≥ 4.5:1 in both themes (use tokens; `--text-3` is the lightest allowed for body text), no text under 13 px, visible focus (`:focus-visible` is global), buttons with icons only need `aria-label`, `aria-live` for live regions, no information by colour alone.
- Responsive: verify at **1440, 900 and 390 px wide**. Nothing scrolls sideways (except inside a wide table's own box). The sidebar becomes a bottom bar under 900 px.

## Backend contract
- OpenAPI: `http://localhost:8000/openapi.json`; shapes mirrored in `src/lib/types.ts`.
- A demo session for development: `curl -s -X POST localhost:8000/api/demo/start` → `{token, tenant, email}`; in the browser console:
  `localStorage.setItem("voxcore.session", JSON.stringify(<that JSON>)); location.href="/app"`.
  The public demo link is `/appel/demo` (always available).
- `/api/documents*`, `/api/memory/*`, `/api/chunks/*` = ingestion + library (owned by the memory screens). `/api/links*` = call links. `/api/public/call/{slug}` and `ws /ws/public/{slug}` = caller side (no auth). `/api/calls*`, `/api/stats`, `/api/agent`, `/api/settings`, `/api/onboarding`, `/api/system`.

## How to work and verify
- Own your files only (listed in your brief). The Vite dev server (`npm run dev -- --port <yours> --strictPort` from `frontend/`) proxies `/api` and `/ws` to the API on :8000; use it for hot reload. Do **not** run `npm run build` (it rewrites `dist/` which the API serves and other people are using) — type-check with `npx tsc --noEmit` and ignore errors in files you do not own.
- Look at your work in a real browser: `lor browser start`, then `agent-browser --session <id> set viewport 1440 900`, `open http://localhost:<port>/...`, `screenshot <path>`; **read the screenshots** (light and dark, desktop and 390 px) and fix what looks wrong before reporting. Stop your browser when done (`lor browser stop <id>`).
- Install no new npm packages without need (`qrcode` is already installed). Never touch `backend/`.
