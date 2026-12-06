/**
 * Small pieces shared by the five in-app pages (dashboard, agent, links, studio, journal):
 * error state, source chips, guard-rail flags, JSON viewer. Page CSS lives in _shared.css.
 */
import { FileText, RotateCcw, ShieldAlert } from "lucide-react";
import type { Source } from "../../lib/types";
import "./_shared.css";

/** Error state with a retry — every page shows one when a request fails. */
export function ErrState({ msg, onRetry, what = "les données" }: { msg: string; onRetry?: () => void; what?: string }) {
  return (
    <div className="err" role="alert">
      <div className="err-ic"><ShieldAlert size={20} /></div>
      <div className="err-t">
        <b>Impossible de charger {what}.</b>
        <span>{msg}</span>
      </div>
      {onRetry && (
        <button className="btn btn-outline btn-sm" onClick={onRetry}>
          <RotateCcw size={15} /> Réessayer
        </button>
      )}
    </div>
  );
}

/** Plain-French labels for the engine's guard-rail flags. */
export const FLAGS: Record<string, { label: string; tone: "ok" | "warn" | "info" | "neutral"; help: string }> = {
  hors_perimetre: { label: "Hors périmètre", tone: "warn", help: "La réponse n'était pas dans vos documents : l'agent a refusé et proposé un rappel." },
  transfert: { label: "Passage à un humain", tone: "info", help: "L'appel a été passé à un conseiller, avec le contexte de la conversation." },
  garde_fou_chiffre: { label: "Chiffre vérifié", tone: "ok", help: "Le chiffre prononcé a été retrouvé tel quel dans vos documents." },
  repli_extractif: { label: "Réponse recopiée", tone: "neutral", help: "Sans modèle actif, l'agent recopie la phrase du document au lieu de la reformuler." },
};

export function FlagChip({ flag }: { flag: string }) {
  const f = FLAGS[flag];
  if (!f) return null;
  return (
    <span className={`badge badge-${f.tone}`} title={f.help}>
      <i />
      {f.label}
    </span>
  );
}

/** "document · p. 3" chip; the excerpt of the source appears on hover or keyboard focus. */
export function SourceChips({ sources }: { sources?: Source[] }) {
  if (!sources || !sources.length) return null;
  return (
    <div className="src-row">
      <FileText size={13} aria-hidden className="src-ic" />
      {sources.map((s, i) => (
        <span className="src-chip" key={`${s.chunk_id}-${i}`} tabIndex={0}>
          <span className="src-name">{s.document}</span>
          {s.page > 0 && <span className="src-page">p.&nbsp;{s.page}</span>}
          <span className="src-pop" role="tooltip">
            <b>{s.heading || s.document}</b>
            <em>{s.excerpt}</em>
          </span>
        </span>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ misc */
export const pct = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

/** Copy to the clipboard, falling back to a hidden textarea when the Clipboard API is blocked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* blocked: try the legacy path below */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export const hourLabel = (h: number) => `${String(h).padStart(2, "0")}\u00a0h`;

/** "08 h – 18 h" with non-breaking spaces, so it never breaks across lines. */
export const hoursRange = (open: number, close: number) => `${hourLabel(open)}\u00a0–\u00a0${hourLabel(close)}`;

export const isOffHour = (h: number, open: number, close: number) => h < open || h >= close;
