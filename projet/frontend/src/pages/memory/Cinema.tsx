import { Brain, Check, Database, Eraser, FileSearch, Fingerprint, LayoutList, Loader2, Pause, Play, RotateCcw, ScanText, Scissors, Table2, Tags, Type, TriangleAlert, Minus, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import Jako from "../../ui/Jako";
import type { Chunk, DocDetail, Region, Stage } from "../../lib/types";
import { chunkColor, FACT_ICON_COLOR, hue } from "./formats";
import { pageImage, STAGE_FALLBACK, useDoc } from "./useDoc";
import "./cinema.css";

const ICONS: Record<string, LucideIcon> = { reception: Fingerprint, detection: FileSearch, texte: Type, images: ScanText, tables: Table2, nettoyage: Eraser, decoupage: Scissors, faits: Tags, indexation: LayoutList, base: Database, memoire: Brain };
const BASE = 1500;
const SKIP = 450;
const nf = (v: string | number | boolean) => (typeof v === "number" ? new Intl.NumberFormat("fr-FR").format(v) : typeof v === "boolean" ? (v ? "oui" : "non") : String(v));

function blankStages(): Stage[] {
  return STAGE_FALLBACK.map(([key, label]) => ({ key, label, hint: "", status: "pending", ms: 0, metrics: {}, notes: [] }));
}

/** Synthetic page layout for formats without geometry (Word, Excel, HTML...): chunks stacked as paragraph blocks. */
function synth(chunks: Chunk[], page: number): Region[] {
  const here = chunks.filter((c) => c.page === page);
  const total = here.reduce((a, c) => a + Math.max(6, c.words), 0) || 1;
  let y = 0.06;
  return here.map((c) => {
    const h = Math.max(0.05, (0.86 * Math.max(6, c.words)) / total);
    const r: Region = { p: page, r: [0.08, y, 0.92, Math.min(0.96, y + h - 0.014)], k: c.kind === "ocr" ? "ocr" : c.kind === "table" ? "table" : "text", c: c.position };
    y += h;
    return r;
  });
}

export default function Cinema({ docId, autoplay = false, onDone, compact = false }: { docId: string; autoplay?: boolean; onDone?: () => void; compact?: boolean }) {
  const { doc, chunks, layout, error } = useDoc(docId);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [page, setPage] = useState(1);
  const [imgOk, setImgOk] = useState(true);
  const started = useRef(false);
  const doneCalled = useRef(false);

  const live = !doc || doc.status === "queued" || doc.status === "processing";
  const stages = doc && doc.pipeline.length ? doc.pipeline : blankStages();
  const durs = stages.map((s) => (s.status === "skipped" ? SKIP : BASE));
  const offs: number[] = [];
  let total = 0;
  for (const d of durs) { offs.push(total); total += d; }

  // first time the finished document is available: replay from the top when asked to, else show the final state
  useEffect(() => {
    if (!doc || live || started.current) return;
    started.current = true;
    if (autoplay && doc.status === "indexed") { setT(0); setPlaying(true); } else setT(total);
  }, [doc, live, autoplay, total]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      const dt = now - last; last = now;
      setT((x) => {
        const n = x + dt * speed;
        if (n >= total) { setPlaying(false); return total; }
        return n;
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, total]);

  useEffect(() => {
    if (!live && t >= total && total > 0 && started.current && autoplay && !doneCalled.current) { doneCalled.current = true; onDone?.(); }
  }, [t, total, live, autoplay, onDone]);

  // live: follow the real job
  const liveIdx = Math.max(0, stages.findIndex((s) => s.status === "running" || s.status === "pending"));
  const complete = !live && t >= total;
  let idx = live ? liveIdx : Math.max(0, offs.findIndex((o, i) => t < o + durs[i]));
  if (complete || idx < 0) idx = stages.length - 1;
  const prog = live ? 0.6 : complete ? 1 : Math.min(1, Math.max(0, (t - offs[idx]) / durs[idx]));
  const stageState = (i: number): "done" | "run" | "pend" | "skip" | "fail" => {
    const real = stages[i].status;
    if (live) return real === "running" ? "run" : real === "done" ? "done" : real === "skipped" ? "skip" : real === "failed" ? "fail" : "pend";
    if (i < idx || complete) return real === "skipped" ? "skip" : real === "failed" ? "fail" : "done";
    if (i === idx) return real === "failed" ? "fail" : "run";
    return "pend";
  };
  const reached = (key: string, frac = 0) => {
    const i = stages.findIndex((s) => s.key === key);
    return complete || idx > i || (idx === i && prog >= frac);
  };
  const at = (key: string) => stages.findIndex((s) => s.key === key) === idx && !complete;

  // page selection
  const pages = doc?.page_index ?? [];
  const busiest = useMemo(() => {
    const m = new Map<number, number>();
    layout.forEach((r) => m.set(r.p, (m.get(r.p) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? pages[0]?.page ?? 1;
  }, [layout, pages]);
  useEffect(() => setPage(busiest), [busiest, docId]);
  const hasImg = !!doc?.has_image && imgOk;
  const regions = useMemo(() => {
    const real = layout.filter((r) => r.p === page);
    return hasImg && real.length ? real : synth(chunks, page);
  }, [layout, chunks, page, hasImg]);
  const kindOrder = (k: Region["k"]) => regions.filter((r) => r.k === k);
  const regionOn = (r: Region): boolean => {
    const key = r.k === "text" ? "texte" : r.k === "ocr" ? "images" : "tables";
    const list = kindOrder(r.k);
    const i = list.indexOf(r);
    const si = stages.findIndex((s) => s.key === key);
    if (complete || idx > si) return true;
    if (idx < si) return false;
    return i < Math.ceil(prog * list.length * 1.15);
  };
  const lineKind = at("texte") ? "text" : at("images") ? "ocr" : at("tables") ? "table" : null;
  const lineColor = lineKind === "ocr" ? "#14d9b5" : lineKind === "table" ? "#f5a524" : "#7a5cff";

  const shownChunks = chunks.slice(0, 9);
  const vaultCount = reached("decoupage") ? (at("decoupage") ? Math.ceil(prog * shownChunks.length) : shownChunks.length) : 0;
  const st = (k: string) => stages.find((s) => s.key === k);
  const ocrStage = st("images");

  if (error) return <div className="cin-fail"><TriangleAlert size={18} />{error}</div>;
  if (!doc) return <div className="spinner"><Loader2 className="spin" size={18} /> Chargement du traitement…</div>;

  const restart = () => { setT(0); setPlaying(true); doneCalled.current = true; };
  const ratio = hasImg ? undefined : "1 / 1.414";

  return (
    <div className="cin">
      {doc.status === "failed" && <div className="cin-fail"><TriangleAlert size={18} /><span><b>Ce document n'a pas pu être intégré.</b><br />{doc.error}</span></div>}
      <div className="cin-grid">
        {/* ---------- SOURCE */}
        <section className="cin-col" aria-label="Document source">
          <h4>① Source <em>{doc.format}</em></h4>
          <div className="cin-page-wrap">
            <div className={`cin-page ${reached("decoupage") ? "" : "dim"}`}>
              {hasImg ? (
                <img src={pageImage(doc, page, 900)} alt={`Page ${page} de ${doc.title}`} onError={() => setImgOk(false)} draggable={false} />
              ) : (
                <div className="cin-paper" style={{ aspectRatio: ratio }}><div className="cin-synth"><div className="stripe" /></div></div>
              )}
              {regions.map((r, i) => {
                const chunked = reached("decoupage");
                const firstOfChunk = regions.findIndex((x) => x.c === r.c) === i;
                return (
                  <div
                    key={i}
                    className={`cin-reg k-${r.k} ${regionOn(r) ? "on" : ""} ${chunked ? "chunked" : ""} ${at("nettoyage") ? "clean" : ""}`}
                    style={{ left: `${r.r[0] * 100}%`, top: `${r.r[1] * 100}%`, width: `${(r.r[2] - r.r[0]) * 100}%`, height: `${(r.r[3] - r.r[1]) * 100}%`, ["--rc" as string]: chunkColor(r.c), ["--rc-bg" as string]: chunkColor(r.c, 0.2) }}
                  >
                    {chunked && firstOfChunk && <span className="tag">{r.c + 1}</span>}
                  </div>
                );
              })}
              <div className={`cin-line ${lineKind ? "on" : ""}`} style={{ top: `${prog * 100}%`, ["--lc" as string]: lineColor }} />
              {at("images") && ocrStage && <div className="cin-ocrtags">
                {ocrStage.metrics["mots reconnus"] !== undefined && <span>{Math.round(Number(ocrStage.metrics["mots reconnus"]) * prog)} mots lus</span>}
                {ocrStage.metrics["confiance moyenne"] !== undefined && prog > 0.5 && <span>confiance {String(ocrStage.metrics["confiance moyenne"])}</span>}
              </div>}
              {at("nettoyage") && <div className="cin-dust">{(st("nettoyage")!.notes.length ? st("nettoyage")!.notes : ["Rien à nettoyer"]).map((n) => <span key={n}>{n}</span>)}</div>}
            </div>
          </div>
          {pages.length > 1 && (
            <div className="cin-pager" role="group" aria-label={`Choisir ${doc.page_label}`}>
              {pages.slice(0, 14).map((p) => <button key={p.page} className={page === p.page ? "on" : ""} onClick={() => setPage(p.page)}>{p.page}</button>)}
              {pages.length > 14 && <small>+{pages.length - 14}</small>}
            </div>
          )}
          {!compact && <small>{hasImg ? "Les zones colorées sont celles que le système a réellement lues sur cette page." : "Ce format n'a pas de page visuelle : les blocs représentent les paragraphes lus, dans l'ordre."}</small>}
        </section>

        {/* ---------- PIPELINE */}
        <section className="cin-col" aria-label="Étapes du traitement">
          <h4>② Traitement <em>{doc.stats.total_ms !== undefined ? `${nf(doc.stats.total_ms)} ms réels` : "en cours…"}</em></h4>
          <ol className="cin-stages">
            {stages.map((s, i) => {
              const state = stageState(i);
              const Icon = ICONS[s.key] ?? Check;
              const fill = state === "done" || state === "skip" ? 1 : state === "run" ? prog : 0;
              const entries = Object.entries(s.metrics);
              const show = state === "run" ? entries : [];
              const brief = state === "done" ? entries.slice(0, 2) : [];
              return (
                <li key={s.key} className={`cin-stage ${state}`} style={{ ["--fill" as string]: fill }}>
                  <span className="cin-ico">{state === "done" ? <Check size={16} /> : state === "run" ? (live ? <Loader2 size={16} className="spin" /> : <Icon size={16} />) : state === "skip" ? <Minus size={16} /> : state === "fail" ? <TriangleAlert size={16} /> : <Icon size={16} />}</span>
                  <div className="cin-sname">
                    {s.label}
                    {state === "run" && s.hint && <small>{s.hint}</small>}
                    {state === "skip" && <small>{s.notes[0] ?? "Non applicable"}</small>}
                    {state === "fail" && <small style={{ color: "var(--danger-text)" }}>{s.notes[0]}</small>}
                    {brief.length > 0 && <div className="cin-line1">{brief.map(([k, v]) => `${k} ${nf(v)}`).join(" · ")}</div>}
                    {show.length > 0 && <div className="cin-metrics">{show.map(([k, v]) => <span key={k}>{k} <b>{nf(v)}</b></span>)}</div>}
                    {state === "run" && s.notes.filter((n) => !!n).slice(0, 2).map((n) => <div key={n} className="cin-note">{n}</div>)}
                  </div>
                  <span className="cin-sms">{state === "done" || state === "run" ? `${s.ms} ms` : ""}</span>
                </li>
              );
            })}
          </ol>
        </section>

        {/* ---------- MEMORY */}
        <section className="cin-col vault" aria-label="Mémoire de l'agent">
          <h4>③ Mémoire de l'agent <em>{reached("base") ? `${doc.chunk_count} extraits` : "…"}</em></h4>
          <div className="cin-vault">
            <div className="cin-cards">
              {shownChunks.slice(0, vaultCount).map((c, i) => {
                const factsOn = reached("faits", 0.2 + (i / shownChunks.length) * 0.7) || (at("faits") && prog > i / shownChunks.length);
                const mem = reached("memoire", 0.3);
                return (
                  <article key={c.id} className={`cin-card ${mem ? "mem" : ""}`} style={{ ["--rc" as string]: chunkColor(c.position) }}>
                    <b><i>{c.position + 1}</i>{c.heading || `${doc.page_label} ${c.page}`}</b>
                    <p>{c.text}</p>
                    {(factsOn || reached("indexation", 0.3)) && (
                      <div className="row">
                        {factsOn && (c.facts ?? []).slice(0, 3).map((f, k) => <span key={k} className="cin-fact" style={{ ["--fc" as string]: hue(FACT_ICON_COLOR[f.kind] ?? 240), ["--fc-bg" as string]: hue(FACT_ICON_COLOR[f.kind] ?? 240, 0.16) }}>{f.value}</span>)}
                        {reached("indexation", 0.3) && c.keywords.slice(0, 3).map((k) => <span key={k} className="cin-kw">#{k}</span>)}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
            {chunks.length > shownChunks.length && reached("decoupage", 1) && <small>+ {chunks.length - shownChunks.length} autres extraits</small>}
            {reached("indexation", 0.1) && <div className="cin-indexbar" title="Indexation"><i style={{ ["--w" as string]: `${at("indexation") ? prog * 100 : 100}%` }} /></div>}
            {reached("base", 0.1) && <div className="cin-db"><Database size={14} /> {at("base") ? Math.round(prog * doc.chunk_count) : doc.chunk_count} extraits · {at("base") ? Math.round(prog * (doc.stats.facts ?? 0)) : (doc.stats.facts ?? 0)} faits écrits</div>}
            <div className={`cin-brain ${reached("memoire", 0.4) ? "lit" : ""}`}>
              <Jako mood={reached("memoire", 0.4) ? (complete ? "listening" : "speaking") : "idle"} size={58} />
              <div>
                <b>{reached("memoire", 0.6) ? "L'agent connaît ce document" : "L'agent apprend…"}</b>
                <small>{reached("memoire", 0.6) ? `${nf(doc.stats.words ?? 0)} mots · ${nf(doc.stats.terms ?? 0)} termes recherchables` : "Chaque extrait rejoint sa mémoire."}</small>
              </div>
            </div>
          </div>
        </section>
      </div>

      <div className="cin-ctl">
        <button className="btn btn-primary btn-icon" onClick={() => (complete ? restart() : setPlaying((p) => !p))} disabled={live} aria-label={playing ? "Pause" : complete ? "Rejouer" : "Lecture"}>
          {playing ? <Pause size={16} /> : complete ? <RotateCcw size={16} /> : <Play size={16} />}
        </button>
        <input type="range" min={0} max={total} step={10} value={live ? offs[liveIdx] ?? 0 : t} disabled={live} onChange={(e) => { setPlaying(false); setT(+e.target.value); }} aria-label="Avancement du traitement" />
        <div className="cin-speed" role="group" aria-label="Vitesse">
          {[1, 2, 4].map((s) => <button key={s} className={speed === s ? "on" : ""} onClick={() => setSpeed(s)}>{s}×</button>)}
        </div>
        <span className="cin-real" title="Durée réelle du traitement">{live ? "traitement en cours…" : `lecture ralentie · réel ${nf(doc.stats.total_ms ?? 0)} ms`}</span>
      </div>
    </div>
  );
}

export type { DocDetail };
