import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";

type Item = { label: string; hint?: string; run: () => void };

export function CommandPalette({ onClose, onToggleTheme }: { onClose: () => void; onToggleTheme: () => void }) {
  const nav = useNavigate();
  const { logout } = useAuth();
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const go = (p: string) => () => nav(p);
  const items: Item[] = useMemo(
    () => [
      { label: "Accueil", hint: "Vue d'ensemble", run: go("/app") },
      { label: "Prise en main", hint: "Mettre l'agent en ligne en 4 étapes", run: go("/app/demarrage") },
      { label: "Importer un document", hint: "PDF, images, Word, Excel… — première étape, rien sans documents", run: go("/app/memoire?import=1") },
      { label: "Mémoire de l'agent", hint: "Bibliothèque de documents", run: go("/app/memoire") },
      { label: "Agent vocal", hint: "Nom, ton, accueil, transfert", run: go("/app/agent") },
      { label: "Liens", hint: "Générer et partager", run: go("/app/liens") },
      { label: "Créer un lien d'appel", run: go("/app/liens?new=1") },
      { label: "Atelier", hint: "Tester l'agent en direct", run: go("/app/atelier") },
      { label: "Appels", hint: "Transcriptions et leads", run: go("/app/appels") },
      { label: "Changer de thème", run: onToggleTheme },
      { label: "Se déconnecter", run: logout },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const shown = items.filter((x) => (x.label + (x.hint ?? "")).toLowerCase().includes(q.toLowerCase()));
  const pick = (it?: Item) => { if (it) { onClose(); it.run(); } };
  return (
    <div className="cmdk-scrim" onMouseDown={onClose}>
      <div className="cmdk" role="dialog" aria-label="Aller à" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={ref} value={q} placeholder="Aller à… ou lancer une action" onChange={(e) => { setQ(e.target.value); setI(0); }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(shown.length - 1, x + 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
            if (e.key === "Enter") pick(shown[i]);
          }}
        />
        <ul>
          {shown.map((it, n) => (
            <li key={it.label}><button className={n === i ? "on" : ""} onMouseEnter={() => setI(n)} onClick={() => pick(it)}>{it.label}{it.hint && <small>{it.hint}</small>}</button></li>
          ))}
          {!shown.length && <li><small style={{ padding: 12, display: "block" }}>Aucun résultat</small></li>}
        </ul>
      </div>
    </div>
  );
}
