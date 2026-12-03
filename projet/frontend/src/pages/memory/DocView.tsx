import { ArrowLeft, ChevronLeft, ChevronRight, Download, FileQuestion, Play, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../lib/api";
import { bytes, fullDate, num, pl } from "../../lib/format";
import type { Chunk } from "../../lib/types";
import { Badge, Empty, Spinner, useToast } from "../../ui";
import Cinema from "./Cinema";
import { chunkColor, displayTitle, fmt, hue } from "./formats";
import { ChunkCard, FactPill } from "./parts";
import { pageImage, useDoc } from "./useDoc";
import "./memory.css";

type Tab = "lecture" | "traitement" | "faits" | "infos";

export default function DocView({ docId }: { docId: string }) {
  const nav = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [nonce, setNonce] = useState(0);
  const { doc, chunks, setChunks, error } = useDoc(docId, nonce);
  const [tab, setTab] = useState<Tab>("lecture");
  const [page, setPage] = useState(Number(params.get("page")) || 1);
  const [active, setActive] = useState<string | null>(params.get("chunk"));
  const [replay, setReplay] = useState(0);
  const [imgOk, setImgOk] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (doc && (doc.status === "queued" || doc.status === "processing")) setTab("traitement"); }, [doc?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (active && tab === "lecture") document.getElementById(`chunk-${active}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [active, tab, chunks.length]);

  // page filter only when the visual viewer is shown; otherwise (markdown, xlsx sheets, docx…) list every chunk
  const pageChunks = useMemo(() => (doc && doc.has_image && imgOk && doc.status === "indexed" ? chunks.filter((c) => c.page === page) : chunks), [doc, chunks, page, imgOk]);
  const facts = useMemo(() => chunks.flatMap((c) => (c.facts ?? []).map((f) => ({ ...f, chunk: c }))), [chunks]);

  if (error) return <div className="form-err">{error} <Link to="/app/memoire">Retour à la bibliothèque</Link></div>;
  if (!doc) return <Spinner />;
  const m = fmt(doc.kind);
  const Icon = m.icon;
  const showImg = doc.has_image && imgOk && doc.status === "indexed";
  const pages = Math.max(1, doc.pages);
  const processing = doc.status === "queued" || doc.status === "processing";

  const update = (c: Chunk) => setChunks((cur) => cur.map((x) => (x.id === c.id ? { ...x, ...c } : x)));
  const reindex = async () => {
    try { await api(`/documents/${doc.id}/reindex`, { method: "POST" }); setNonce((n) => n + 1); setTab("traitement"); toast("ok", "Retraitement lancé"); } catch (e) { toast("err", (e as Error).message); }
  };
  const remove = async () => {
    if (!confirm(`Supprimer « ${doc.title} » ? L'agent ne pourra plus l'utiliser. L'original sera effacé.`)) return;
    await api(`/documents/${doc.id}`, { method: "DELETE" });
    toast("ok", "Document supprimé");
    nav("/app/memoire");
  };

  return (
    <div className="mem-doc-page">
      <Link to="/app/memoire" className="mem-back"><ArrowLeft size={16} /> Bibliothèque</Link>
      <header className="mem-doc-head" style={{ ["--bh" as string]: m.hue }}>
        <span className="mem-doc-ic" style={{ background: hue(m.hue, 0.16), color: hue(m.hue) }}><Icon size={26} /></span>
        <div className="mem-doc-title">
          <h1>{displayTitle(doc.title, doc.filename)}</h1>
          <div className="mem-doc-sub">
            <Badge tone="primary" dot={false}>{doc.format}</Badge>
            {doc.status === "indexed" ? <Badge tone="ok">Dans la mémoire</Badge> : doc.status === "failed" ? <Badge tone="danger">Échec</Badge> : <Badge tone="warn">Traitement…</Badge>}
            <small>{bytes(doc.size_bytes)} · {pl(pages, doc.page_label)} · {pl(doc.chunk_count, "extrait")}{doc.language && doc.language !== "?" ? ` · ${doc.language === "fr" ? "français" : "anglais"}` : ""}</small>
          </div>
          {doc.tags.length > 0 && <div className="mem-tags">{doc.tags.map((t) => <i key={t}>#{t}</i>)}</div>}
        </div>
        <div className="mem-doc-actions">
          <button className="btn btn-soft" onClick={() => { setReplay((r) => r + 1); setTab("traitement"); }} disabled={doc.status !== "indexed"}><Play size={15} /> Rejouer le traitement</button>
          <button className="btn btn-outline" onClick={reindex} disabled={processing}><RefreshCw size={15} /> Réindexer</button>
          <a className="btn btn-outline" href={`/api/documents/${doc.id}/original?t=${encodeURIComponent(doc.image_token)}`}><Download size={15} /> Original</a>
          <button className="btn btn-ghost btn-icon" onClick={remove} aria-label="Supprimer le document"><Trash2 size={17} /></button>
        </div>
      </header>

      <div className="mem-tabs" role="tablist">
        {([["lecture", "Lecture"], ["traitement", "Traitement"], ["faits", `Faits${facts.length ? ` · ${facts.length}` : ""}`], ["infos", "Détails"]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === "lecture" && (doc.status !== "indexed" ? <div className="card"><Empty icon={<FileQuestion size={22} />} title={doc.status === "failed" ? "Ce document n'a pas pu être lu" : "Traitement en cours"}>{doc.status === "failed" ? doc.error : "Les extraits apparaîtront ici dès la fin du traitement."}</Empty></div> : (
        <div className={`mem-reader ${showImg ? "" : "noimg"}`}>
          {showImg && (
            <section className="mem-viewer card">
              <div className="mem-viewer-bar">
                <button className="icon-btn" onClick={() => setPage(Math.max(1, page - 1))} disabled={page <= 1} aria-label="Page précédente"><ChevronLeft size={18} /></button>
                <b>{doc.page_label[0].toUpperCase() + doc.page_label.slice(1)} {page} <small>/ {pages}</small></b>
                <button className="icon-btn" onClick={() => setPage(Math.min(pages, page + 1))} disabled={page >= pages} aria-label="Page suivante"><ChevronRight size={18} /></button>
              </div>
              <div className="mem-sheet">
                <img src={pageImage(doc, page, 1100)} alt={`Page ${page}`} onError={() => setImgOk(false)} draggable={false} />
                {chunks.flatMap((c) => c.rects.filter((r) => r.p === page).map((r, i) => (
                  <button
                    key={`${c.id}-${i}`}
                    className={`mem-rect ${active === c.id ? "on" : ""} ${c.enabled ? "" : "off"}`}
                    style={{ left: `${r.r[0] * 100}%`, top: `${r.r[1] * 100}%`, width: `${(r.r[2] - r.r[0]) * 100}%`, height: `${(r.r[3] - r.r[1]) * 100}%`, ["--rc" as string]: chunkColor(c.position), ["--rc-bg" as string]: chunkColor(c.position, 0.22) }}
                    onClick={() => { setActive(c.id); setParams({ page: String(page), chunk: c.id }, { replace: true }); }}
                    aria-label={`Extrait ${c.position + 1}`}
                  />
                )))}
              </div>
              <small>Chaque zone colorée est un extrait de la mémoire : cliquez pour le retrouver dans la liste.</small>
            </section>
          )}
          <section className="mem-list" ref={listRef}>
            {!showImg && !doc.has_image && <div className="mem-note">Ce format n'a pas de pages visuelles. Voici ce que l'agent en a retenu, dans l'ordre du document.</div>}
            {pageChunks.length === 0 ? <div className="card"><Empty icon={<FileQuestion size={22} />} title="Aucun extrait sur cette page">Cette page ne contient pas de texte exploitable.</Empty></div> : pageChunks.map((c) => <ChunkCard key={c.id} c={c} active={active === c.id} onFocus={() => setActive(c.id)} onChange={update} />)}
          </section>
        </div>
      ))}

      {tab === "traitement" && (
        <>
          <Cinema key={`${doc.id}-${replay}-${nonce}`} docId={doc.id} autoplay={replay > 0 || nonce > 0} />
          <PipelineLog doc={doc} />
        </>
      )}

      {tab === "faits" && (
        <div className="mem-facts-doc">
          {!facts.length ? <div className="card"><Empty icon={<FileQuestion size={22} />} title="Aucun fait structuré">Ce document ne contient ni prix, ni horaires, ni contacts reconnus.</Empty></div> : (
            Object.entries(facts.reduce<Record<string, typeof facts>>((a, f) => ({ ...a, [f.kind]: [...(a[f.kind] ?? []), f] }), {})).map(([k, list]) => (
              <section key={k} className="mem-factgroup"><h3>{list[0] && ({ prix: "Prix", horaire: "Horaires", telephone: "Téléphones", email: "E-mails", url: "Sites web", duree: "Délais & durées", pourcentage: "Pourcentages", date: "Dates" } as Record<string, string>)[k]} <em>{list.length}</em></h3>
                <div className="mem-facts">{list.map((f, i) => <button key={i} className="mem-factrow" onClick={() => { setTab("lecture"); setPage(f.chunk.page); setActive(f.chunk.id); }}><FactPill kind={f.kind} value={f.value} /><span>{f.chunk.heading || "Sans titre"}</span><small>p.{f.chunk.page}</small></button>)}</div>
              </section>
            ))
          )}
        </div>
      )}

      {tab === "infos" && (
        <section className="card mem-infos">
          <dl>
            <dt>Nom du fichier</dt><dd>{doc.filename}</dd>
            <dt>Format détecté</dt><dd>{doc.format} <small>(lu depuis les octets, pas depuis l'extension)</small></dd>
            <dt>Taille</dt><dd>{bytes(doc.size_bytes)}</dd>
            <dt>Ajouté</dt><dd>{fullDate(doc.created_at)}</dd>
            <dt>Traité en</dt><dd>{doc.stats.total_ms !== undefined ? `${num(doc.stats.total_ms)} ms` : "—"}</dd>
            {doc.source_url && <><dt>Adresse d'origine</dt><dd><a href={doc.source_url} target="_blank" rel="noreferrer">{doc.source_url}</a></dd></>}
            <dt>Contenu</dt><dd>{num(doc.stats.words ?? 0)} mots · {num(doc.stats.terms ?? 0)} termes · {doc.chunk_count} extraits · {doc.stats.facts ?? 0} faits</dd>
            {!!doc.stats.ocr_pages && <><dt>Lecture OCR</dt><dd>{doc.stats.ocr_pages} {doc.stats.ocr_pages > 1 ? "pages ou images" : "page ou image"} · {num(doc.stats.ocr_words ?? 0)} mots · confiance moyenne {doc.stats.ocr_conf} %{!!doc.stats.low_conf_chunks && <> · <Badge tone="warn" dot={false}>{doc.stats.low_conf_chunks} extrait(s) à vérifier</Badge></>}</dd></>}
            {!!doc.stats.attachments?.length && <><dt>Pièces jointes</dt><dd>{doc.stats.attachments.join(", ")}</dd></>}
            {!!doc.stats.notes?.length && <><dt>Remarques</dt><dd>{doc.stats.notes.join(" · ")}</dd></>}
          </dl>
        </section>
      )}
    </div>
  );
}

function PipelineLog({ doc }: { doc: { pipeline: import("../../lib/types").Stage[] } }) {
  return (
    <section className="card mem-log">
      <div className="card-h"><h3>Journal d'ingestion</h3><small>Chaque étape, ses mesures réelles et sa durée.</small></div>
      <table>
        <tbody>
          {doc.pipeline.map((s) => (
            <tr key={s.key} className={s.status}>
              <td><b>{s.label}</b></td>
              <td><Badge tone={s.status === "done" ? "ok" : s.status === "failed" ? "danger" : s.status === "skipped" ? "neutral" : "warn"}>{{ done: "Terminé", skipped: "Ignoré", failed: "Échec", running: "En cours", pending: "En attente" }[s.status]}</Badge></td>
              <td className="mono">{Object.entries(s.metrics).map(([k, v]) => `${k} ${typeof v === "number" ? num(v) : v}`).join(" · ") || s.notes[0] || "—"}</td>
              <td className="mono r">{s.ms} ms</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
