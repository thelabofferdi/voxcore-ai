import { AlertTriangle, BookOpen, Brain, CheckCircle2, ChevronRight, EyeOff, FileSearch, Lightbulb, Loader2, Plus, ScanText, Search, Tags } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import DocumentUpload from "reicon-react/icons/DocumentUpload";
import { api, createSuggestionDraft, getSuggestions } from "../../lib/api";
import { bytes, num, pl } from "../../lib/format";
import type { Chunk, Doc, Fact, MemoryOverview, MemorySearch } from "../../lib/types";
import { Badge, Empty, PageHead, Spinner, useAsync, useToast } from "../../ui";
import Jako from "../../ui/Jako";
import { displayTitle, fmt, hue } from "./formats";
import { ChunkCard, FactPill, Highlight } from "./parts";
import UploadZone from "./UploadZone";
import "./memory.css";

type DocsRes = { documents: Doc[]; totals: { documents: number; pages: number; chunks: number; processing: number } };
type Tab = "rayons" | "extraits" | "faits";

export default function Library() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>("rayons");
  const [importing, setImporting] = useState(params.get("import") === "1");
  const docs = useAsync(() => api<DocsRes>("/documents"), []);
  const ov = useAsync(() => api<MemoryOverview>("/memory/overview"), []);
  const refresh = useCallback(() => { docs.reload(true); ov.reload(true); }, [docs, ov]);

  // keep shelves fresh while something is processing
  const busy = (docs.data?.totals.processing ?? 0) > 0;
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(refresh, 1200);
    return () => clearInterval(t);
  }, [busy, refresh]);
  useEffect(() => { if (docs.data && docs.data.documents.length === 0 && !params.get("import")) setImporting(true); }, [docs.data, params]);

  const o = ov.data;
  return (
    <>
      <PageHead
        kicker="Mémoire"
        title="Ce que votre agent sait"
        sub="Une bibliothèque vivante : chaque document est lu, découpé, indexé, puis rangé dans la mémoire de l'agent. Rien d'autre n'y entre."
      />
      {importing && <div className="mem-import"><UploadZone onChange={refresh} /></div>}

      {o && <Overview o={o} onFilter={(t) => setTab(t)} onCreated={refresh} onAdd={() => { setImporting((v) => !v); setParams({}, { replace: true }); }} />}

      <div className="mem-tabs" role="tablist">
        {([["rayons", "Rayons", BookOpen], ["extraits", "Extraits", FileSearch], ["faits", "Faits", Tags]] as const).map(([k, l, I]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}><I size={16} /> {l}{k === "rayons" && o ? <em>{o.documents}</em> : k === "extraits" && o ? <em>{num(o.chunks)}</em> : k === "faits" && o ? <em>{o.facts}</em> : null}</button>
        ))}
      </div>

      {tab === "rayons" && (
        <div className="mem-split">
          <div>
            {docs.loading && !docs.data ? <Spinner /> : docs.error ? <div className="form-err">{docs.error} <button className="btn btn-sm btn-outline" onClick={() => docs.reload()}>Réessayer</button></div> : !docs.data!.documents.length ? (
              <div className="card"><Empty icon={<BookOpen size={22} />} title="La bibliothèque est vide">Déposez votre grille tarifaire, votre FAQ ou la photo de votre carte : l'agent pourra répondre dès le prochain appel.</Empty></div>
            ) : (
              <div className="mem-shelf">{docs.data!.documents.map((d) => <Book key={d.id} d={d} />)}</div>
            )}
          </div>
          <Ask />
        </div>
      )}
      {tab === "extraits" && <Chunks docs={docs.data?.documents ?? []} onChange={refresh} />}
      {tab === "faits" && <Facts overview={o} />}
    </>
  );
}

function Overview({ o, onFilter, onCreated, onAdd }: { o: MemoryOverview; onFilter: (t: Tab) => void; onCreated: () => void; onAdd: () => void }) {
  const total = o.formats.reduce((a, f) => a + f.count, 0) || 1;
  const warn = o.failed + o.low_confidence_chunks + o.disabled_chunks;
  return (
    <section className="mem-ov">
      <div className="mem-ov-left">
        <div className="mem-ov-main card-glass">
          <Jako mood={o.processing ? "thinking" : "idle"} size={96} />
          <div className="mem-ov-text">
            <div className="mem-big">
              <span><b>{num(o.documents)}</b> documents</span><span><b>{num(o.pages)}</b> pages</span><span><b>{num(o.chunks)}</b> extraits</span><span><b>{num(o.facts)}</b> faits</span>
            </div>
            <small>{num(o.words)} mots · {num(o.terms)} termes recherchables · {bytes(o.bytes)} d'originaux conservés</small>
            <div className="mem-bar" role="img" aria-label="Répartition par format">
              {o.formats.map((f) => <i key={f.kind} title={`${f.label} : ${f.count}`} style={{ flex: f.count / total, background: hue(fmt(f.kind).hue) }} />)}
            </div>
            <div className="mem-legend">{o.formats.map((f) => <span key={f.kind}><i style={{ background: hue(fmt(f.kind).hue) }} />{f.label} <b>{f.count}</b></span>)}</div>
          </div>
        </div>
        <button className="mem-cta" onClick={onAdd}>
          <span className="mem-cta-ic"><DocumentUpload size={28} /></span>
          <span className="mem-cta-t">
            <b>Ajouter des documents</b>
            <small>PDF, scans, Word, Excel, pages web… c'est ici que l'agent apprend votre entreprise.</small>
          </span>
          <ChevronRight size={20} className="mem-cta-go" />
        </button>
      </div>
      <div className="mem-ov-side">
        <div className="card mem-mini">
          <ScanText size={18} />
          <div><b>{o.ocr_documents}</b> document{o.ocr_documents > 1 ? "s" : ""} lu{o.ocr_documents > 1 ? "s" : ""} par OCR<small>{o.ocr_pages} page{o.ocr_pages > 1 ? "s" : ""} de scans et de photos</small></div>
        </div>
        <Suggestions onCreated={onCreated} />
        <div className={`card mem-mini ${warn ? "warn" : "okk"}`}>
          {warn ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
          <div>
            <b>{warn ? "À surveiller" : "Mémoire saine"}</b>
            <small>
              {warn ? <>
                {o.failed > 0 && <>{o.failed} document{o.failed > 1 ? "s" : ""} en échec · </>}
                {o.low_confidence_chunks > 0 && <button className="mem-link" onClick={() => onFilter("extraits")}>{o.low_confidence_chunks} extrait{o.low_confidence_chunks > 1 ? "s" : ""} OCR peu sûr{o.low_confidence_chunks > 1 ? "s" : ""}</button>}
                {o.disabled_chunks > 0 && <> {o.disabled_chunks} oublié{o.disabled_chunks > 1 ? "s" : ""}</>}
              </> : "Aucun échec, aucune lecture douteuse."}
            </small>
          </div>
        </div>
      </div>
    </section>
  );
}

function Book({ d }: { d: Doc }) {
  const m = fmt(d.kind);
  const Icon = m.icon;
  const nav = useNavigate();
  const processing = d.status === "queued" || d.status === "processing";
  return (
    <button className={`mem-book ${d.status}`} onClick={() => nav(`/app/memoire/${d.id}`)} style={{ ["--bh" as string]: m.hue }}>
      <span className="mem-spine"><Icon size={20} /><small>{m.family}</small></span>
      <span className="mem-book-body">
        <b>{displayTitle(d.title, d.filename)}</b>
        <span className="mem-book-meta">
          {processing ? <><Loader2 className="spin" size={13} /> {d.progress.done}/{d.progress.total} étapes</> : d.status === "failed" ? <Badge tone="danger">Échec</Badge> : <>{pl(d.pages, d.page_label)} · {pl(d.chunk_count, "extrait")}{d.stats.facts ? ` · ${pl(d.stats.facts, "fait")}` : ""}</>}
        </span>
        {d.status === "failed" ? <small className="mem-err">{d.error}</small> : <span className="mem-tags">{d.tags.slice(0, 4).map((t) => <i key={t}>#{t}</i>)}</span>}
        <span className="mem-badges">
          {d.stats.ocr_pages ? <Badge tone="ok" dot={false}><ScanText size={12} /> OCR {d.stats.ocr_conf ? `${Math.round(d.stats.ocr_conf)} %` : ""}</Badge> : null}
          {d.stats.tables ? <Badge tone="warn" dot={false}>Tableaux</Badge> : null}
          {d.source_url ? <Badge tone="info" dot={false}>Web</Badge> : null}
        </span>
      </span>
      <ChevronRight size={18} className="mem-go" />
    </button>
  );
}

function Ask() {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<MemorySearch | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = async (text = q) => {
    if (text.trim().length < 2) return;
    setBusy(true);
    try { setRes(await api<MemorySearch>(`/memory/search?q=${encodeURIComponent(text)}`)); } finally { setBusy(false); }
  };
  return (
    <aside className="card mem-ask">
      <h3><Brain size={17} /> Interroger la mémoire</h3>
      <p className="muted small">Voyez ce que l'agent retrouverait, sans passer d'appel.</p>
      <form onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ex. tarif d'une campagne ?" maxLength={300} aria-label="Question" />
        <button className="btn btn-primary btn-sm" disabled={busy}>{busy ? <Loader2 className="spin" size={14} /> : <Search size={14} />} Tester</button>
      </form>
      <div className="mem-try">{["Quel est le tarif d'une campagne vidéo ?", "Vous faites de la photo produit ?", "Combien coûtent les flyers ?"].map((s) => <button key={s} onClick={() => { setQ(s); ask(s); }}>{s}</button>)}</div>
      {res && (
        <div className={`mem-verdict ${res.answerable ? "ok" : "no"}`}>
          <div className="mem-verdict-h">
            {res.answerable ? <CheckCircle2 size={17} /> : <AlertTriangle size={17} />}
            <b>{res.answerable ? "L'agent saurait répondre" : "L'agent refuserait de répondre"}</b>
          </div>
          <div className="mem-meter" title="Couverture des termes de la question"><i style={{ width: `${Math.min(100, res.confidence * 100)}%` }} /><s style={{ left: `${res.threshold * 100}%` }} /></div>
          <small>Confiance {Math.round(res.confidence * 100)} % · seuil {Math.round(res.threshold * 100)} %</small>
          {!res.answerable && res.unknown_terms.length > 0 && <p>Absent de la mémoire : <b>{res.unknown_terms.join(", ")}</b>. Ajoutez un document qui en parle.</p>}
          {res.hits.slice(0, res.answerable ? 2 : 1).map((h) => (
            <blockquote key={h.chunk_id}>
              <Link to={`/app/memoire/${h.document_id}?chunk=${h.chunk_id}&page=${h.page}`}>{h.document} · p.{h.page}{h.heading ? ` · ${h.heading}` : ""}</Link>
              <Highlight text={h.excerpt} terms={res.terms} />
            </blockquote>
          ))}
        </div>
      )}
    </aside>
  );
}

function Chunks({ docs, onChange }: { docs: Doc[]; onChange: () => void }) {
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [doc, setDoc] = useState("");
  const [kind, setKind] = useState("");
  const [low, setLow] = useState(false);
  const [off, setOff] = useState(false);
  useEffect(() => { const t = setTimeout(() => setDq(q), 250); return () => clearTimeout(t); }, [q]);
  const list = useAsync(() => api<{ total: number; items: Chunk[] }>(`/memory/chunks?limit=60${dq ? `&q=${encodeURIComponent(dq)}` : ""}${doc ? `&doc=${doc}` : ""}${kind ? `&kind=${kind}` : ""}${low ? "&low_conf=true" : ""}${off ? "&disabled=true" : ""}`), [dq, doc, kind, low, off]);
  const items = list.data?.items ?? [];
  const terms = useMemo(() => dq.split(/\s+/).filter(Boolean), [dq]);
  return (
    <div>
      <div className="mem-filters">
        <label className="mem-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher dans tous les extraits" aria-label="Chercher" /></label>
        <select value={doc} onChange={(e) => setDoc(e.target.value)} aria-label="Document"><option value="">Tous les documents</option>{docs.filter((d) => d.status === "indexed").map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select>
        <div className="seg">{[["", "Tous"], ["text", "Texte"], ["ocr", "OCR"], ["table", "Tableaux"]].map(([v, l]) => <button key={v} className={kind === v ? "on" : ""} onClick={() => setKind(v)}>{l}</button>)}</div>
        <button className={`mem-pill ${low ? "on" : ""}`} onClick={() => setLow(!low)}><ScanText size={14} /> OCR peu sûr</button>
        <button className={`mem-pill ${off ? "on" : ""}`} onClick={() => setOff(!off)}><EyeOff size={14} /> Oubliés</button>
      </div>
      {list.loading && !list.data ? <Spinner /> : !items.length ? <div className="card"><Empty icon={<FileSearch size={22} />} title="Aucun extrait">Aucun extrait ne correspond à ces filtres.</Empty></div> : (
        <div className="mem-chunks">{items.map((c) => <ChunkCard key={c.id} c={c} showDoc terms={terms} onChange={() => { list.reload(true); onChange(); }} />)}</div>
      )}
      {list.data && <small className="muted">{list.data.total} extrait{list.data.total > 1 ? "s" : ""}</small>}
    </div>
  );
}

function Facts({ overview }: { overview: MemoryOverview | null }) {
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  useEffect(() => { const t = setTimeout(() => setDq(q), 250); return () => clearTimeout(t); }, [q]);
  const facts = useAsync(() => api<Fact[]>(`/memory/facts?limit=300${kind ? `&kind=${kind}` : ""}${dq ? `&q=${encodeURIComponent(dq)}` : ""}`), [kind, dq]);
  const grouped = useMemo(() => {
    const m = new Map<string, Fact[]>();
    (facts.data ?? []).forEach((f) => m.set(f.kind_label, [...(m.get(f.kind_label) ?? []), f]));
    return [...m.entries()];
  }, [facts.data]);
  return (
    <div>
      <div className="mem-filters">
        <label className="mem-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un prix, un numéro, un horaire…" aria-label="Chercher un fait" /></label>
        <div className="mem-pillrow">
          <button className={`mem-pill ${kind === "" ? "on" : ""}`} onClick={() => setKind("")}>Tous</button>
          {overview?.facts_by_kind.map((k) => <button key={k.kind} className={`mem-pill ${kind === k.kind ? "on" : ""}`} onClick={() => setKind(k.kind)}>{k.label} <em>{k.count}</em></button>)}
        </div>
      </div>
      {facts.loading && !facts.data ? <Spinner /> : !grouped.length ? <div className="card"><Empty icon={<Tags size={22} />} title="Aucun fait">Les prix, horaires, numéros et délais trouvés dans vos documents apparaîtront ici.</Empty></div> : grouped.map(([label, list]) => (
        <section key={label} className="mem-factgroup">
          <h3>{label} <em>{list.length}</em></h3>
          <div className="mem-facts">
            {list.map((f) => (
              <Link key={f.id} className="mem-factrow" to={`/app/memoire/${f.document_id}?page=${f.page}&chunk=${f.chunk_id}`}>
                <FactPill kind={f.kind} value={f.value} />
                <span>{f.label}</span>
                <small>{f.document} · p.{f.page}</small>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Questions the agent could not answer (out of scope) → one click creates a draft document to complete. */
function Suggestions({ onCreated }: { onCreated: () => void }) {
  const data = useAsync(() => getSuggestions(), []);
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const list = data.data?.suggestions ?? [];
  return (
    <div className="card mem-mini" style={{ alignItems: "flex-start" }}>
      <Lightbulb size={18} />
      <div style={{ flex: 1 }}>
        <b>Contenus suggérés</b>
        <small>Demandes entendues en appel, hors de vos documents.</small>
        {list.length === 0 ? (
          <small style={{ display: "block", marginTop: 6 }}>Aucune pour l'instant.</small>
        ) : (
          <ul style={{ margin: "8px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
            {list.slice(0, 3).map((s) => (
              <li key={s.question} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ flex: 1, fontSize: 13 }}>« {s.question} » <em style={{ color: "var(--text-3)" }}>×{s.count}</em></span>
                <button
                  className="btn btn-soft btn-sm"
                  disabled={busy !== null}
                  onClick={async () => {
                    setBusy(s.question);
                    try {
                      const r = await createSuggestionDraft(s.question);
                      toast("ok", `Brouillon créé : ${r.document.filename}`);
                      onCreated();
                      data.reload(true);
                    } catch (e) {
                      toast("err", (e as Error).message);
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {busy === s.question ? <Loader2 size={13} className="spin" /> : <Plus size={13} />} Brouillon
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
