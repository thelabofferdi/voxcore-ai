import { ArrowRight, CheckCircle2, FileText, Mic, Pause, Play, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../../lib/auth";
import Jako, { type JakoMood } from "../../../ui/Jako";
import AiStatus from "../rare/ai-status";
import FluidOrb from "../rare/fluid-orb";
import StreamingResponse from "../rare/streaming-response";
import { Reveal } from "./kit";

type Phase = "listen" | "think" | "speak" | "done";
const SEQ: [Phase, number][] = [["listen", 3000], ["think", 2600], ["speak", 5200], ["done", 3200]];
const MOOD: Record<Phase, JakoMood> = { listen: "listening", think: "thinking", speak: "speaking", done: "happy" };
const STATES = {
  thinking: { label: "Jako réfléchit", active: true },
  researching: { label: "Jako consulte vos documents", active: true },
  writing: { label: "Jako répond", active: true },
  done: { label: () => "Réponse envoyée avec sa source", active: false },
};

/** Hero: the sentence, the promise, and Jako running one real-looking exchange on a loop. */
export default function Hero() {
  const { session } = useAuth();
  const [i, setI] = useState(0);
  const [round, setRound] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setI(3);
    if (paused) return;
    const t = setTimeout(() => { if (i === SEQ.length - 1) setRound((r) => r + 1); setI((x) => (x + 1) % SEQ.length); }, SEQ[i][1]);
    return () => clearTimeout(t);
  }, [i, paused]);
  const phase = SEQ[i][0];
  const status = phase === "think" ? "researching" : phase === "speak" ? "writing" : phase === "done" ? "done" : "thinking";
  return (
    <section className="lp-hero" id="top" data-lp-section>
      <div className="lp-wrap">
        <div className="lp-grid lp-hero-grid">
          <div className="lp-hero-copy">
            <Reveal><span className="lp-live"><i />Bénin · Togo · français · FCFA</span></Reveal>
            <Reveal delay={60}><h1>Jako garde votre standard, <span className="lp-it" style={{ whiteSpace: "nowrap" }}>même la nuit.</span></h1></Reveal>
            <Reveal delay={120}><p className="lp-sub">Jako est l'agent vocal de VoxCore AI. Il décroche à toute heure, répond avec <b>vos</b> tarifs et <b>vos</b> documents, et vous laisse à chaque appel un résumé et un prospect prêt à rappeler.</p></Reveal>
            <Reveal delay={180}>
              <div className="lp-hero-cta">
                <Link to="/appel/demo" className="lp-btn lp-btn-primary"><Mic size={20} /> Parler à Jako</Link>
                <Link to={session ? "/app" : "/inscription"} className="lp-btn lp-btn-ghost">{session ? "Ouvrir mon espace" : "Créer mon espace"} <ArrowRight size={18} /></Link>
              </div>
              <p className="lp-hero-note"><ShieldCheck size={18} />L'appel démo se passe dans votre navigateur, sans compte ni numéro de téléphone.</p>
            </Reveal>
          </div>

          <div className="lp-hero-stage" aria-label="Jako répond à un appel">
            <div className="lp-orbwrap" aria-hidden><FluidOrb size={460} color="#7b5fff" /></div>
            <div className="lp-jako-hero"><Jako mood={MOOD[phase]} size={400} /></div>
            <div className="lp-chip lp-chip-q" style={{ opacity: phase === "done" ? 0.55 : 1, transition: "opacity .4s" }}>
              <b>Client · vendredi 20 h 40</b>
              « Quel est le tarif d'une campagne vidéo ? »
            </div>
            <div className="lp-chip lp-chip-st" style={{ opacity: phase === "listen" ? 0 : 1, transition: "opacity .4s" }}>
              <AiStatus state={status} states={STATES} timer={false} />
            </div>
            <div className="lp-chip lp-chip-a" style={{ opacity: phase === "speak" || phase === "done" ? 1 : 0, transform: phase === "speak" || phase === "done" ? "none" : "translateY(8px)", transition: "opacity .4s, transform .4s" }}>
              <b>Jako</b>
              {(phase === "speak" || phase === "done") && <StreamingResponse key={round} text="Une campagne vidéo démarre à 150 000 FCFA avec la formule Essentiel." status={phase === "speak" ? "streaming" : "done"} actions={false} />}
              <span className="lp-src"><FileText size={14} />tarifs_campagnes_2026.pdf · p.1</span>
            </div>
            <div className="lp-chip lp-chip-lead" style={{ opacity: phase === "done" ? 1 : 0, transform: phase === "done" ? "none" : "translateY(10px)", transition: "opacity .5s, transform .5s" }}>
              <span className="ok"><CheckCircle2 size={20} /></span>
              <span><b style={{ marginBottom: 0 }}>Lead enregistré</b>À rappeler dès l'ouverture</span>
            </div>
            <button type="button" className="lp-pause" onClick={() => setPaused((p) => !p)} aria-pressed={paused} aria-label={paused ? "Reprendre l'animation" : "Mettre l'animation en pause"}>{paused ? <Play size={16} /> : <Pause size={16} />}</button>
          </div>
        </div>
      </div>
    </section>
  );
}
