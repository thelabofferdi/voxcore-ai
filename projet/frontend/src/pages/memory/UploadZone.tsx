import { ArrowRight, Check, ClipboardType, Eye, Globe, Loader2, Plus, UploadCloud, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import type { Doc, DocDetail, SystemInfo } from "../../lib/types";
import { useToast } from "../../ui";
import Cinema from "./Cinema";
import { fmt, hue } from "./formats";
import "./uploadzone.css";

const SHOWN = ["PDF", "Scans & photos", "Word", "Excel", "PowerPoint", "OpenDocument", "Pages web", "CSV", "JSON", "E-mails", "ZIP", "TXT"];

type Lane = { id: string; name: string; doc?: DocDetail; error?: string };

/** Drag & drop / paste / URL import with a live ingestion lane per document and a full-screen replay ("cinéma"). */
export default function UploadZone({ onChange, compact, autoCinema = true }: { onChange?: () => void; compact?: boolean; autoCinema?: boolean }) {
  const toast = useToast();
  const [drag, setDrag] = useState(false);
  const [lanes, setLanes] = useState<Lane[]>([]);
  const [panel, setPanel] = useState<"text" | "url" | null>(null);
  const [text, setText] = useState({ title: "", body: "" });
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [cinema, setCinema] = useState<string | null>(null);
  const [sys, setSys] = useState<SystemInfo | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const seen = useRef<Set<string>>(new Set());
  const poll = useRef<number>();

  useEffect(() => { api<SystemInfo>("/system").then(setSys).catch(() => {}); }, []);

  // follow every lane that is still processing
  const lanesRef = useRef(lanes);
  lanesRef.current = lanes;
  useEffect(() => {
    const tick = async () => {
      const open = lanesRef.current.filter((l) => !l.doc || l.doc.status === "queued" || l.doc.status === "processing");
      if (open.length) {
        const upd = await Promise.all(open.map((l) => api<DocDetail>(`/documents/${l.id}`).catch(() => null)));
        setLanes((cur) => cur.map((l) => upd.find((d) => d?.id === l.id) ? { ...l, doc: upd.find((d) => d?.id === l.id)! } : l));
        upd.forEach((d) => {
          if (d && (d.status === "indexed" || d.status === "failed") && !seen.current.has(d.id)) {
            seen.current.add(d.id);
            onChange?.();
            if (d.status === "indexed" && autoCinema && seen.current.size === 1 && lanesRef.current.length === 1) setCinema(d.id);
          }
        });
      }
      poll.current = window.setTimeout(tick, 450);
    };
    poll.current = window.setTimeout(tick, 300);
    return () => window.clearTimeout(poll.current);
  }, [onChange, autoCinema]);

  const addDocs = useCallback((docs: Doc[]) => {
    setLanes((cur) => [...docs.map((d) => ({ id: d.id, name: d.filename })), ...cur]);
  }, []);

  async function upload(files: FileList | File[]) {
    const list = Array.from(files);
    if (!list.length) return;
    setBusy(true);
    try {
      const fd = new FormData();
      list.forEach((f) => fd.append("files", f));
      const r = await api<{ documents: Doc[] }>("/documents", { form: fd });
      addDocs(r.documents);
      toast("ok", `${r.documents.length} document${r.documents.length > 1 ? "s" : ""} envoyé${r.documents.length > 1 ? "s" : ""} à l'ingestion`);
    } catch (e) { toast("err", (e as Error).message); } finally { setBusy(false); }
  }
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files); };

  async function submitText() {
    setBusy(true);
    try { addDocs([await api<Doc>("/documents/text", { body: { title: text.title, text: text.body } })]); setText({ title: "", body: "" }); setPanel(null); }
    catch (e) { toast("err", (e as Error).message); } finally { setBusy(false); }
  }
  async function submitUrl() {
    setBusy(true);
    try { addDocs([await api<Doc>("/documents/url", { body: { url } })]); setUrl(""); setPanel(null); }
    catch (e) { toast("err", (e as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className={compact ? "uz-compact" : ""}>
      <div className={`uz-drop ${drag ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
        <div className="uz-ic"><UploadCloud size={compact ? 22 : 28} /></div>
        <h3>Déposez vos documents ici</h3>
        <p>Tarifs, catalogues, FAQ, procédures… en PDF, en photo, en Excel ou n'importe quel autre format. {sys?.ocr.available ? "Les scans et photos sont lus par OCR." : ""}</p>
        <div className="uz-actions">
          <button className="btn btn-aura" onClick={() => input.current?.click()} disabled={busy}>{busy ? <Loader2 className="spin" size={16} /> : <Plus size={16} />} Choisir des fichiers</button>
          <button className="btn btn-outline" onClick={() => setPanel(panel === "text" ? null : "text")}><ClipboardType size={16} /> Coller du texte</button>
          <button className="btn btn-outline" onClick={() => setPanel(panel === "url" ? null : "url")}><Globe size={16} /> Importer une page web</button>
        </div>
        {!compact && (
          <div className="uz-formats" aria-label="Formats pris en charge">
            {SHOWN.map((f) => <span className="uz-fmt" key={f}><i style={{ background: hue(fmt(f === "Scans & photos" ? "png" : f === "Word" ? "docx" : f === "Excel" ? "xlsx" : f === "PowerPoint" ? "pptx" : f === "OpenDocument" ? "odt" : f === "Pages web" ? "html" : f === "E-mails" ? "eml" : f.toLowerCase()).hue) }} />{f}</span>)}
          </div>
        )}
        <input ref={input} type="file" hidden multiple onChange={(e) => { if (e.target.files) upload(e.target.files); e.target.value = ""; }} />
      </div>

      {panel === "text" && (
        <div className="card uz-panel">
          <label className="field">Titre<input value={text.title} maxLength={120} onChange={(e) => setText({ ...text, title: e.target.value })} placeholder="Conditions de livraison" /></label>
          <label className="field">Texte<textarea rows={5} value={text.body} onChange={(e) => setText({ ...text, body: e.target.value })} placeholder={"Livraison\nNous livrons à Cotonou et Porto-Novo sous 48 h."} /></label>
          <div><button className="btn btn-primary" disabled={busy || !text.title.trim() || text.body.trim().length < 10} onClick={submitText}>Ajouter à la mémoire</button></div>
        </div>
      )}
      {panel === "url" && (
        <div className="card uz-panel">
          <label className="field">Adresse de la page (site de l'entreprise, page tarifs, PDF en ligne…)<input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.mon-agence.bj/tarifs" /></label>
          <small>Seules les adresses publiques sont acceptées.</small>
          <div><button className="btn btn-primary" disabled={busy || !/^https?:\/\//i.test(url)} onClick={submitUrl}>Importer</button></div>
        </div>
      )}

      {lanes.length > 0 && (
        <div className="uz-lanes" aria-live="polite">
          {lanes.slice(0, 12).map((l) => {
            const d = l.doc;
            const meta = fmt(d?.kind || l.name.split(".").pop()?.toLowerCase() || "");
            const Icon = meta.icon;
            const failed = d?.status === "failed";
            const done = d?.status === "indexed";
            return (
              <div key={l.id} className={`uz-lane ${failed ? "fail" : ""}`}>
                <span className="uz-lane-ic" style={{ background: hue(meta.hue, 0.16), color: hue(meta.hue) }}><Icon size={20} /></span>
                <div style={{ minWidth: 0 }}>
                  <b>{l.name}</b>
                  <small>
                    {failed ? d!.error : done ? `${d!.format} · ${d!.chunk_count} extraits · ${d!.stats.facts ?? 0} faits${d!.stats.ocr_pages ? ` · OCR ${d!.stats.ocr_pages} page${d!.stats.ocr_pages! > 1 ? "s" : ""}` : ""}` : d?.pipeline.find((s) => s.status === "running")?.label ?? "En file d'attente…"}
                  </small>
                  <div className="uz-dots" aria-hidden>
                    {(d?.pipeline.length ? d.pipeline : Array.from({ length: 11 }, () => null)).map((s, i) => <i key={i} className={s ? (s.status === "done" ? "done" : s.status === "running" ? "run" : s.status === "skipped" ? "skip" : s.status === "failed" ? "fail" : "") : ""} />)}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  {done && <button className="btn btn-soft btn-sm" onClick={() => setCinema(l.id)}><Eye size={14} /> Voir le traitement</button>}
                  {done && <Link className="btn btn-ghost btn-sm" to={`/app/memoire/${l.id}`} aria-label="Ouvrir dans la bibliothèque"><ArrowRight size={15} /></Link>}
                  {!done && !failed && <Loader2 className="spin" size={18} />}
                  {done && <Check size={18} color="var(--aqua-text)" />}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Portail vers document.body : sinon la sidebar (.rail, z-index 5) peint par-dessus
          la modale car celle-ci reste dans le contexte d'empilement de .stage (z-index 1). */}
      {cinema && createPortal(
        <>
          <div className="scrim" onClick={() => setCinema(null)} />
          <div className="uz-modal" role="dialog" aria-label="Traitement du document">
            <div className="uz-modal-h"><b>Ce qui s'est passé, étape par étape</b><button className="icon-btn" onClick={() => setCinema(null)} aria-label="Fermer"><X size={18} /></button></div>
            <Cinema docId={cinema} autoplay />
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}
