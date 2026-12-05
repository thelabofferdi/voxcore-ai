import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Jako, { type JakoMood } from "../../../ui/Jako";

/** Fades a block in once, the first time it enters the viewport. */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || typeof IntersectionObserver === "undefined") return setSeen(true);
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold: 0.18, rootMargin: "0px 0px -8% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, seen] as const;
}

export function Reveal({ children, delay = 0, className = "", style }: { children: ReactNode; delay?: number; className?: string; style?: CSSProperties }) {
  const [ref, seen] = useReveal<HTMLDivElement>();
  return <div ref={ref} className={`lp-rv ${seen ? "in" : ""} ${className}`} style={{ transitionDelay: `${delay}ms`, ...style }}>{children}</div>;
}

/** Jako + speech bubble: the same anchor (right column, bottom-aligned with the lead) in every section. */
export function Guide({ mood, say, size = 220 }: { mood: JakoMood; say: string; size?: number }) {
  return (
    <div className="lp-sec-guide">
      <div className="lp-bubble" role="note">{say}</div>
      <Jako mood={mood} size={size} />
    </div>
  );
}

/** The section frame: pill → H2 → lead (left, 8 cols) · guide (right, 4 cols) → 64 px → content. */
export function Section({ id, night, alt, pill, icon, title, lead, guide, children }: { id: string; night?: boolean; alt?: boolean; pill: string; icon?: ReactNode; title: ReactNode; lead?: ReactNode; guide?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className={`lp-sec ${night ? "lp-night" : ""} ${alt ? "lp-alt" : ""}`} data-lp-section aria-labelledby={`${id}-titre`}>
      <div className="lp-wrap">
        <div className="lp-grid lp-sec-head" data-lp-head>
          <Reveal className="lp-sec-text">
            <span className="lp-pill">{icon ?? <i />}{pill}</span>
            <h2 className="lp-h2" id={`${id}-titre`}>{title}</h2>
            {lead && <p className="lp-lead">{lead}</p>}
          </Reveal>
          {guide}
        </div>
        {children}
      </div>
    </section>
  );
}
