/**
 * AgentStatus — stepper horizontal des états de l'agent, porté de rare-ui
 * (`ai-status`) en version compacte : Prêt → Connexion → Écoute → Réflexion → Réponse.
 */
import { Check } from "lucide-react";
import { Fragment } from "react";
import { motion } from "motion/react";
import "./rare.css";

export type AgentPhase = "idle" | "connecting" | "listening" | "thinking" | "speaking" | "done" | "error";

const STEPS: { id: Exclude<AgentPhase, "done" | "error">; label: string }[] = [
  { id: "idle", label: "Prêt" },
  { id: "connecting", label: "Connexion" },
  { id: "listening", label: "Écoute" },
  { id: "thinking", label: "Réflexion" },
  { id: "speaking", label: "Réponse" },
];

export default function AgentStatus({ phase }: { phase: AgentPhase }) {
  const error = phase === "error";
  const done = phase === "done";
  const activeIdx = Math.max(0, STEPS.findIndex((s) => s.id === phase));
  const label = error ? "Erreur" : done ? "Terminé" : STEPS[activeIdx].label;
  return (
    <div className={`as-track${error ? " err" : ""}${done ? " done" : ""}`} role="status" aria-live="polite" aria-label={`État de l'agent : ${label}`}>
      {STEPS.map((s, i) => {
        const st = done ? "past" : error ? "idle" : i < activeIdx ? "past" : i === activeIdx ? "on" : "idle";
        return (
          <Fragment key={s.id}>
            <span className={`as-step ${st}`} title={s.label}>
              <motion.span
                className="as-dot"
                animate={st === "on" ? { scale: [1, 1.3, 1] } : { scale: 1 }}
                transition={st === "on" ? { repeat: Infinity, duration: 1.1, ease: "easeInOut" } : { duration: 0.2 }}
              >
                {st === "past" ? <Check size={10} strokeWidth={4} /> : null}
              </motion.span>
              {st === "on" && (
                <motion.span className="as-lbl" initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.2 }}>
                  {s.label}
                </motion.span>
              )}
            </span>
            {i < STEPS.length - 1 && <span className={`as-link ${i < activeIdx || done ? "fill" : ""}`} aria-hidden />}
          </Fragment>
        );
      })}
      {(done || error) && <span className="as-lbl as-final">{label}</span>}
    </div>
  );
}
