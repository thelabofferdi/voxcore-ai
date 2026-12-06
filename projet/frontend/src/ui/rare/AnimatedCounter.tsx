/**
 * AnimatedCounter — compte animé vers la valeur finale (porté de rare-ui
 * `animated-counter`, allégé : rAF + ease-out cubique, sans dépendance externe).
 */
import { useEffect, useRef, useState } from "react";
import "./rare.css";

export default function AnimatedCounter({ value, format }: { value: number; format?: (n: number) => string }) {
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);

  useEffect(() => {
    const from = fromRef.current;
    const to = value;
    fromRef.current = value;
    if (from === to) {
      setDisplay(to);
      return;
    }
    const duration = 900;
    const start = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(Math.round(from + (to - from) * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return <span className="ac">{format ? format(display) : display}</span>;
}
