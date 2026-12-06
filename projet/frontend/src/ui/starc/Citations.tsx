/**
 * Citations — sources numérotées [1] [2]… avec panneau « Sources » dépliable
 * (porté de starc007/ui-components `components/agents/citations.tsx`).
 * Remplace les chips simples : chaque source a son numéro et son extrait.
 */
import { BookOpenText } from "lucide-react";
import { useState } from "react";
import type { Source } from "../../lib/types";
import "./starc.css";

export default function Citations({ sources }: { sources?: Source[] }) {
  const [open, setOpen] = useState(false);
  if (!sources || !sources.length) return null;
  return (
    <div className="src-row">
      <div className="cites">
        <BookOpenText size={13} aria-hidden className="src-ic" />
        {sources.map((s, i) => (
          <span key={`${s.chunk_id}-${i}`} className="cite-doc" title={`${s.heading || s.document}${s.page > 0 ? ` · p. ${s.page}` : ""}`}>
            <button type="button" className={`cite-n${open ? " on" : ""}`} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={`Source ${i + 1} : ${s.document}`}>
              {i + 1}
            </button>
            <span>{s.document}</span>
            {s.page > 0 && <em>p.&nbsp;{s.page}</em>}
          </span>
        ))}
      </div>
      {open && (
        <div className="cite-panel">
          <span className="cite-panel-h">
            <BookOpenText size={12} /> Sources citées
          </span>
          {sources.map((s, i) => (
            <div key={`${s.chunk_id}-p-${i}`} className="cite-item">
              <b>[{i + 1}]</b>
              <div>
                <b>{s.heading || s.document}{s.page > 0 ? ` · p. ${s.page}` : ""}</b>
                <em>{s.excerpt}</em>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
