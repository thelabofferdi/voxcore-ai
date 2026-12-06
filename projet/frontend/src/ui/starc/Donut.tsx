/**
 * Donut — camembert animé au chargement (porté de starc007/ui-components
 * `components/charts/donut-chart`), version compacte SVG + légende.
 */
import { motion } from "motion/react";
import { useMemo } from "react";
import { hue } from "../../pages/memory/formats";
import "./starc.css";

const HUES = [255, 28, 190, 152, 330, 172, 95, 45];

export default function Donut({ data, size = 128, thickness = 16, centerValue, centerLabel }: { data: { label: string; value: number }[]; size?: number; thickness?: number; centerValue?: string; centerLabel?: string }) {
  const total = data.reduce((a, d) => a + d.value, 0);
  const r = (size - thickness) / 2;
  const circ = 2 * Math.PI * r;

  const segs = useMemo(() => {
    let acc = 0;
    return data.map((d, i) => {
      const frac = total > 0 ? d.value / total : 0;
      const seg = { ...d, frac, offset: acc, color: hue(HUES[i % HUES.length]) };
      acc += frac;
      return seg;
    });
  }, [data, total]);

  return (
    <div className="donut-wrap">
      <svg className="donut" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={centerLabel ?? `Total ${total}`}>
        <circle className="donut-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={thickness} />
        {segs.map((s, i) => (
          <motion.circle
            key={`${s.label}-${i}`}
            cx={size / 2}
            cy={size / 2}
            r={r}
            strokeWidth={thickness}
            stroke={s.color}
            strokeDasharray={`${Math.max(0, s.frac * circ - 2)} ${circ}`}
            strokeDashoffset={-s.offset * circ}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            initial={{ strokeDasharray: `0 ${circ}` }}
            animate={{ strokeDasharray: `${Math.max(0, s.frac * circ - 2)} ${circ}` }}
            transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1], delay: 0.08 * i }}
          />
        ))}
        <text className="donut-c donut-v" x="50%" y="47%">{centerValue ?? total}</text>
        <text className="donut-c donut-l" x="50%" y="62%">{centerLabel ?? "appels"}</text>
      </svg>
      <div className="donut-legend">
        {segs.map((s, i) => (
          <div className="donut-leg" key={`${s.label}-l-${i}`}>
            <i style={{ background: s.color }} />
            <span>{s.label}</span>
            <b>{s.value}</b>
          </div>
        ))}
      </div>
    </div>
  );
}
