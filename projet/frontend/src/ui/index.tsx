import { CheckCircle2, CircleAlert, Loader2, X } from "lucide-react";
import { motion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { LOCKUP_W, WORD_CORE, WORD_VOX } from "./wordmark";

/** VoxCore mark: a speech-bubble tile (a voice) carrying a two-tone V (Vox · Core). Flat geometry, scales from 16 px up. */
export function LogoMark({ size = 36 }: { size?: number }) {
  const id = useRef(`vc${Math.random().toString(36).slice(2, 7)}`).current;
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="VoxCore" style={{ flex: "none" }}>
      <defs>
        <linearGradient id={id} x1="6" y1="2" x2="42" y2="46" gradientUnits="userSpaceOnUse"><stop stopColor="#7459FF" /><stop offset="1" stopColor="#4529E0" /></linearGradient>
      </defs>
      <path d="M15 2h18c7.2 0 13 5.8 13 13v14c0 7.2-5.8 13-13 13H19.5L9.2 46.4c-.9.5-1.9-.3-1.5-1.3L10.4 42C5.6 40.6 2 36.2 2 31V15C2 7.8 7.8 2 15 2Z" fill={`url(#${id})`} />
      <path d="M11 14.5h7.3L24 27.6V38L11 14.5Z" fill="#fff" />
      <path d="M24 27.6l5.7-13.1H37L24 38V27.6Z" fill="#D2C9FF" />
    </svg>
  );
}
/** Full lockup: mark + "VoxCore" in Bricolage Grotesque (outlined paths, so it never depends on a loaded font). `size` = height in px. */
export function Logo({ size = 36, word = true }: { size?: number; word?: boolean }) {
  if (!word) return <LogoMark size={size} />;
  return (
    <svg className="logo" height={size} width={(size * LOCKUP_W) / 48} viewBox={`0 0 ${LOCKUP_W} 48`} role="img" aria-label="VoxCore" style={{ flex: "none", display: "block" }}>
      <defs>
        <linearGradient id="vc-lock" x1="6" y1="2" x2="42" y2="46" gradientUnits="userSpaceOnUse"><stop stopColor="#7459FF" /><stop offset="1" stopColor="#4529E0" /></linearGradient>
      </defs>
      <path d="M15 2h18c7.2 0 13 5.8 13 13v14c0 7.2-5.8 13-13 13H19.5L9.2 46.4c-.9.5-1.9-.3-1.5-1.3L10.4 42C5.6 40.6 2 36.2 2 31V15C2 7.8 7.8 2 15 2Z" fill="url(#vc-lock)" />
      <path d="M11 14.5h7.3L24 27.6V38L11 14.5Z" fill="#fff" />
      <path d="M24 27.6l5.7-13.1H37L24 38V27.6Z" fill="#D2C9FF" />
      <path d={WORD_VOX} fill="var(--logo-ink, #171C2B)" />
      <path d={WORD_CORE} fill="var(--logo-accent, #5B3DF5)" />
    </svg>
  );
}

export type OrbState = "idle" | "listening" | "speaking" | "thinking" | "off";
/** The living voice orb: the product's signature. `state` changes its energy. */
export function Orb({ size = 160, state = "idle", className = "" }: { size?: number; state?: OrbState; className?: string }) {
  return (
    <div className={`orb ${className}`} data-state={state} style={{ ["--size" as string]: `${size}px` }} aria-hidden>
      <div className="orb-core">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="orb-gloss" />
    </div>
  );
}

export function Badge({ tone = "neutral", children, dot = true }: { tone?: "primary" | "ok" | "warn" | "info" | "danger" | "neutral"; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`badge ${tone === "neutral" ? "" : `badge-${tone}`}`}>
      {dot && <i />}
      {children}
    </span>
  );
}
export const Spinner = ({ label }: { label?: string }) => (
  <div className="spinner" role="status">
    <Loader2 className="spin" size={18} /> {label ?? "Chargement…"}
  </div>
);
export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-ic">{icon}</div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; hint?: string }[]; label: string }) {
  // Pill coulissant (motion layoutId, esprit morphing-tabs) : l'indicateur glisse d'une option à l'autre.
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} className={on ? "on" : ""} onClick={() => onChange(o.value)}>
            {on && <motion.span layoutId={`seg-pill-${label}`} className="seg-pill" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
            <span className="seg-lbl">{o.label}</span>
            {o.hint && <small>{o.hint}</small>}
          </button>
        );
      })}
    </div>
  );
}
export function Switch({ checked, onChange, disabled, children }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <label className="switch" style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="sw" />
      <span>{children}</span>
    </label>
  );
}

type T = { id: number; kind: "ok" | "err"; text: string };
const ToastCtx = createContext<(kind: T["kind"], text: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<T[]>([]);
  const n = useRef(0);
  const push = useCallback((kind: T["kind"], text: string) => {
    const id = ++n.current;
    setItems((x) => [...x, { id, kind, text }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            {t.kind === "ok" ? <CheckCircle2 size={18} /> : <CircleAlert size={18} />}
            <span>{t.text}</span>
            <button aria-label="Fermer" onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))}>
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Data hook: { data, error, loading, reload(silent?) } — re-runs when deps change. */
export function useAsync<D>(fn: () => Promise<D>, deps: unknown[] = []) {
  const [data, setData] = useState<D | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const ref = useRef(fn);
  ref.current = fn;
  const reload = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      setData(await ref.current());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void reload(), deps);
  return { data, error, loading, reload, setData };
}

export function PageHead({ title, sub, actions, kicker }: { title: string; sub?: ReactNode; actions?: ReactNode; kicker?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        {kicker && <div className="page-kicker">{kicker}</div>}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
