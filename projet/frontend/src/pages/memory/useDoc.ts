import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import type { Chunk, DocDetail, Region } from "../../lib/types";

export const STAGE_FALLBACK = [
  ["reception", "Réception"], ["detection", "Reconnaissance du format"], ["texte", "Texte natif"], ["images", "Images & OCR"], ["tables", "Tableaux & feuilles"], ["nettoyage", "Nettoyage & structure"],
  ["decoupage", "Découpage en extraits"], ["faits", "Faits & mots-clés"], ["indexation", "Indexation"], ["base", "Écriture en base"], ["memoire", "Mémoire de l'agent"],
] as const;

/** Loads a document with its chunks and page layout; polls while the ingestion job is still running. */
export function useDoc(docId: string | null, nonce = 0) {
  const [doc, setDoc] = useState<DocDetail | null>(null);
  const [chunks, setChunks] = useState<Chunk[]>([]);
  const [layout, setLayout] = useState<Region[]>([]);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number>();
  const finished = useRef(false);

  const loadAll = useCallback(async () => {
    if (!docId) return;
    const [d, c, l] = await Promise.all([api<DocDetail>(`/documents/${docId}`), api<Chunk[]>(`/documents/${docId}/chunks`), api<Region[]>(`/documents/${docId}/layout`)]);
    setDoc(d); setChunks(c); setLayout(l);
  }, [docId]);

  useEffect(() => {
    setDoc(null); setChunks([]); setLayout([]); setError(null); finished.current = false;
    if (!docId) return;
    let dead = false;
    const tick = async () => {
      try {
        const d = await api<DocDetail>(`/documents/${docId}`);
        if (dead) return;
        setDoc(d);
        if (d.status === "queued" || d.status === "processing") {
          timer.current = window.setTimeout(tick, 450);
        } else {
          finished.current = true;
          const [c, l] = d.status === "indexed" ? await Promise.all([api<Chunk[]>(`/documents/${docId}/chunks`), api<Region[]>(`/documents/${docId}/layout`)]) : [[], []];
          if (!dead) { setChunks(c as Chunk[]); setLayout(l as Region[]); }
        }
      } catch (e) {
        if (!dead) setError((e as Error).message);
      }
    };
    tick();
    return () => { dead = true; window.clearTimeout(timer.current); };
  }, [docId, nonce]);

  return { doc, chunks, layout, error, reload: loadAll, setChunks };
}

export const pageImage = (doc: DocDetail, n: number, w = 1000) => `/api/documents/${doc.id}/pages/${n}/image?t=${encodeURIComponent(doc.image_token)}&w=${w}`;
