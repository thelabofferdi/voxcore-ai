import { Check, ChevronDown, ChevronUp, EyeOff, Loader2, Pencil, ScanText, Table2, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import type { Chunk } from "../../lib/types";
import { Badge, useToast } from "../../ui";
import { FACT_ICON_COLOR, chunkColor, hue } from "./formats";

export const FactPill = ({ kind, value }: { kind: string; value: string }) => (
  <span className="mem-fact" style={{ ["--fc" as string]: hue(FACT_ICON_COLOR[kind] ?? 240), ["--fc-bg" as string]: hue(FACT_ICON_COLOR[kind] ?? 240, 0.14) }}>{value}</span>
);

export function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length) return <>{text}</>;
  const esc = terms.filter((t) => t.length > 1).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!esc.length) return <>{text}</>;
  const re = new RegExp(`(${esc.join("|")})`, "gi");
  return <>{text.split(re).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</>;
}

export function ConfBadge({ c }: { c: number | null }) {
  if (c === null) return null;
  return <Badge tone={c >= 85 ? "ok" : c >= 70 ? "warn" : "danger"} dot={false}><ScanText size={12} /> OCR {Math.round(c)} %</Badge>;
}

/** One memory excerpt, editable (fix an OCR mistake) and switchable (the agent forgets it when disabled). */
export function ChunkCard({ c, active, onFocus, onChange, showDoc, terms = [] }: { c: Chunk; active?: boolean; onFocus?: () => void; onChange?: (c: Chunk) => void; showDoc?: boolean; terms?: string[] }) {
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(c.text);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const patch = async (body: { enabled?: boolean; text?: string }) => {
    setBusy(true);
    try { const n = await api<Chunk>(`/chunks/${c.id}`, { method: "PATCH", body }); onChange?.({ ...c, ...n, facts: c.facts }); return true; }
    catch (e) { toast("err", (e as Error).message); return false; } finally { setBusy(false); }
  };
  const long = c.text.length > 260;
  return (
    <article className={`mem-chunk ${active ? "active" : ""} ${c.enabled ? "" : "off"}`} style={{ ["--rc" as string]: chunkColor(c.position) }} onMouseEnter={onFocus} onClick={onFocus} id={`chunk-${c.id}`}>
      <header>
        <span className="mem-chunk-n">{c.position + 1}</span>
        <b>{c.heading || "Sans titre"}</b>
        <span className="mem-chunk-meta">
          {c.kind === "table" && <Badge tone="warn" dot={false}><Table2 size={12} /> Tableau</Badge>}
          <ConfBadge c={c.confidence} />
          {c.edited && <Badge tone="info" dot={false}>Corrigé</Badge>}
          {!c.enabled && <Badge tone="danger" dot={false}><EyeOff size={12} /> Oublié</Badge>}
        </span>
      </header>
      {edit ? (
        <div className="mem-edit">
          <textarea value={val} rows={5} onChange={(e) => setVal(e.target.value)} aria-label="Texte de l'extrait" />
          <div className="mem-edit-actions">
            <button className="btn btn-primary btn-sm" disabled={busy || val.trim().length < 3} onClick={async () => { if (await patch({ text: val })) { setEdit(false); toast("ok", "Extrait corrigé : l'agent utilise le nouveau texte"); } }}>{busy ? <Loader2 className="spin" size={14} /> : <Check size={14} />} Enregistrer</button>
            <button className="btn btn-ghost btn-sm" onClick={() => { setEdit(false); setVal(c.text); }}><X size={14} /> Annuler</button>
          </div>
        </div>
      ) : (
        <p className={`mem-chunk-text ${open || !long ? "" : "clamp"}`}><Highlight text={c.text} terms={terms} /></p>
      )}
      {long && !edit && <button className="mem-more" onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{open ? <>Réduire <ChevronUp size={13} /></> : <>Lire la suite <ChevronDown size={13} /></>}</button>}
      <footer>
        <span className="mem-chips">
          {(c.facts ?? []).slice(0, 4).map((f, i) => <FactPill key={i} kind={f.kind} value={f.value} />)}
          {c.keywords.slice(0, 4).map((k) => <span className="mem-kw" key={k}>#{k}</span>)}
        </span>
        <span className="mem-chunk-actions">
          {showDoc && <Link className="mem-doc" to={`/app/memoire/${c.document_id}?page=${c.page}&chunk=${c.id}`}>{c.document} · p.{c.page}</Link>}
          {!edit && <button className="icon-btn" aria-label="Corriger le texte" title="Corriger le texte" onClick={(e) => { e.stopPropagation(); setEdit(true); }}><Pencil size={15} /></button>}
          <label className="switch mem-sw" title={c.enabled ? "L'agent utilise cet extrait" : "L'agent ignore cet extrait"} onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={c.enabled} onChange={(e) => patch({ enabled: e.target.checked })} aria-label="Utilisé par l'agent" /><span className="sw" />
          </label>
        </span>
      </footer>
    </article>
  );
}
