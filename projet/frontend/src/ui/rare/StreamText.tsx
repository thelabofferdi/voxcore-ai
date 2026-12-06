/**
 * StreamText — révélation progressive mot à mot d'un message de l'agent
 * (porté de rare-ui `streaming-response`, version bulle de chat).
 * S'anime quand un NOUVEAU message arrive ; si le texte s'allonge par
 * extension (réception live des deltas), on affiche directement la suite.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import "./rare.css";

export default function StreamText({ text, active }: { text: string; active: boolean }) {
  const words = useMemo(() => text.split(/(\s+)/), [text]);
  const [n, setN] = useState(words.length);
  const prevRef = useRef({ text, n: words.length });

  useEffect(() => {
    if (!active) {
      setN(words.length);
      prevRef.current = { text, n: words.length };
      return;
    }
    const prev = prevRef.current;
    const isExtension = text.length >= prev.text.length && text.startsWith(prev.text);
    const from = isExtension ? Math.min(prev.n, words.length) : 0;
    prevRef.current = { text, n: words.length };
    if (from >= words.length) {
      setN(words.length);
      return;
    }
    const remaining = words.length - from;
    const total = Math.min(1500, 240 + remaining * 26);
    const start = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / total);
      const count = p >= 1 ? words.length : from + Math.max(1, Math.floor(p * remaining));
      setN(count);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, active, words.length]);

  return (
    <span>
      {words.slice(0, n).join("")}
      {active && n < words.length && <span className="stream-caret" aria-hidden />}
    </span>
  );
}
