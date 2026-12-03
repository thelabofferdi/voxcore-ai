import { BookOpen, FlaskConical, Link2, Sparkles } from "lucide-react";
import { useState } from "react";
import StepPlayer from "../rare/step-player";
import { Guide, Reveal, Section } from "./kit";

const FORMATS = [["PDF", "#5b3df5"], ["Excel", "#0e9c86"], ["Photo", "#e83a22"], ["Word", "#2a5bd7"], ["Page web", "#d98a00"]];
const TONES = ["Accueil", "Prospection", "SAV"];

export default function Steps() {
  const [on, setOn] = useState(0);
  const cls = (i: number) => `lp-card lp-step ${on === i ? "on" : ""}`;
  return (
    <Section
      id="fonctionnement" pill="Fonctionnement" icon={<Sparkles size={16} />}
      title={<>En ligne en <span className="lp-it">quatre étapes.</span></>}
      lead="Pas de ligne téléphonique, pas de carte SIM, pas d'installation : les mêmes quatre étapes que la prise en main de votre espace."
      guide={<Guide mood="idle" say="Je répète seulement ce que j'ai appris chez vous." />}
    >
      <div className="lp-steps-player">
        <StepPlayer steps={[{ label: "Agent", duration: 3600 }, { label: "Mémoire", duration: 3600 }, { label: "Lien", duration: 3600 }, { label: "Essai", duration: 3600 }]} defaultPlaying loop value={on} onValueChange={setOn} showControl={false} seekable />
      </div>
      <div className="lp-steps">
        <Reveal className={cls(0)}>
          <span className="num">1</span>
          <h3>Nommez votre agent</h3>
          <p>Un prénom, un ton et le message qu'il dit en décrochant. Tout se règle ensuite dans l'onglet Agent.</p>
          <div className="vis">{TONES.map((t) => <span key={t} className="lp-fchip">{t}</span>)}</div>
        </Reveal>
        <Reveal className={cls(1)} delay={90}>
          <span className="num">2</span>
          <h3>Donnez-lui sa mémoire</h3>
          <p>Déposez vos tarifs, votre FAQ, vos procédures : en PDF, en photo, en Excel, en page web. Jako lit tout, y compris les scans.</p>
          <div className="vis">{FORMATS.map(([f, c]) => <span key={f} className="lp-fchip"><i style={{ background: c }} />{f}</span>)}</div>
        </Reveal>
        <Reveal className={cls(2)} delay={180}>
          <span className="num">3</span>
          <h3>Générez votre lien d'appel</h3>
          <p>Un lien par canal : votre site, un statut WhatsApp, une carte de visite. Qui l'ouvre parle à Jako, dans le navigateur.</p>
          <div className="vis"><div className="lp-linkbar"><Link2 size={18} /><span>voxcore.ai/appel/etoile</span><b>Copier</b></div></div>
        </Reveal>
        <Reveal className={cls(3)} delay={270}>
          <span className="num">4</span>
          <h3>Partagez et testez</h3>
          <p>Un appel d'essai dans l'atelier valide toute la chaîne : sources citées, garde-fous, résumé. Puis le journal se remplit.</p>
          <div className="vis">
            <span className="lp-fchip" style={{ background: "var(--violet-soft)", color: "var(--violet)" }}><FlaskConical size={15} />Atelier d'essai</span>
            <span className="lp-fchip" style={{ background: "var(--teal-soft)", color: "var(--teal-ink)" }}><BookOpen size={16} />Journal</span>
          </div>
        </Reveal>
      </div>
    </Section>
  );
}
