import { MoonStar, PhoneMissed, PhoneIncoming } from "lucide-react";
import { useEffect, useState } from "react";
import { AnimatedCounter } from "../rare/animated-counter";
import { Guide, Reveal, Section, useReveal } from "./kit";

function Counter({ to, ...rest }: { to: number; suffix?: string; prefix?: string }) {
  const [ref, seen] = useReveal<HTMLSpanElement>();
  const [v, setV] = useState(0);
  useEffect(() => { if (seen) setV(to); }, [seen, to]);
  return <span ref={ref}><AnimatedCounter value={v} separator={"\u202f"} duration={1.1} {...rest} /></span>;
}

export default function Problem() {
  return (
    <Section
      id="probleme" night pill="Le problème" icon={<MoonStar size={16} />}
      title={<>Vendredi, 20 h 40. <span className="lp-it">Personne ne décroche.</span></>}
      lead="Un prospect appelle pour un devis. La boîte vocale prend le message, personne ne l'écoute avant lundi. Lundi, il a signé ailleurs. Et vous ne saurez jamais combien d'appels se sont perdus ainsi."
      guide={<Guide mood="sleeping" say="Moi, je ne dors jamais. Votre boîte vocale, si." />}
    >
      <div className="lp-stats">
        <Reveal className="lp-stat">
          <div className="big"><Counter to={7} /><span className="x" aria-hidden>×</span><span className="lp-sr"> fois</span></div>
          <p>plus de chances de qualifier un prospect quand on lui répond dans l'heure plutôt que plus tard.</p>
          <cite>Harvard Business Review, « The Short Life of Online Sales Leads », 2011</cite>
        </Reveal>
        <Reveal className="lp-stat" delay={90}>
          <div className="big"><Counter to={450} /><span className="dash" aria-hidden>–</span><Counter to={900} /></div>
          <p>mille FCFA par mois pour une permanence humaine 24 h/24 : trop pour une PME de 15 à 50 personnes.</p>
          <cite>Nos entretiens et la grille salariale Bénin-Togo</cite>
        </Reveal>
        <Reveal className="lp-stat" delay={180}>
          <div className="big"><Counter to={35} /><span className="dash" aria-hidden>–</span><Counter to={45} /><span className="x">%</span></div>
          <p>des appels arrivent hors horaires de bureau : le soir, le week-end, ou en pleine pause.</p>
          <cite className="tagnote">D'après nos entretiens avec 5 structures. À confirmer sur vos journaux d'appels.</cite>
        </Reveal>
      </div>

      <div className="lp-versus">
        <Reveal className="lp-card bad">
          <h3>Sans Jako <span>boîte vocale</span></h3>
          <ul className="lp-tl bad">
            <li><b>Vendredi 20 h 40</b>Un prospect appelle pour un devis de 300 000 FCFA.</li>
            <li><b>20 h 50</b>Il retombe sur la boîte vocale, laisse un message.</li>
            <li><b>Lundi 9 h</b>Vous rappelez : il a signé ailleurs.</li>
          </ul>
        </Reveal>
        <Reveal className="lp-card good" delay={100}>
          <h3>Avec Jako <span>décroché</span></h3>
          <ul className="lp-tl good">
            <li><b>Vendredi 20 h 40</b>Jako décroche, donne le tarif de votre grille, cite sa source.</li>
            <li><b>20 h 43</b>Il note le nom et le numéro du prospect, résume l'appel.</li>
            <li><b>Lundi 8 h</b>Vous rappelez un prospect chaud, avec toute la conversation sous les yeux.</li>
          </ul>
        </Reveal>
      </div>
      <p style={{ display: "none" }}><PhoneMissed /><PhoneIncoming /></p>
    </Section>
  );
}
