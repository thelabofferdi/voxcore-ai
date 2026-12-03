import { Bot, Clock, FileText, PhoneCall, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Reveal } from "./kit";

/** The product in one glance (illustrative screen: the calls and names below are examples). */
export default function Console() {
  const [bars, setBars] = useState(() => (typeof innerWidth !== "undefined" && innerWidth < 560 ? 18 : innerWidth < 1100 ? 60 : 44));
  useEffect(() => {
    const f = () => setBars(innerWidth < 560 ? 18 : innerWidth < 1100 ? 60 : 44);
    addEventListener("resize", f);
    return () => removeEventListener("resize", f);
  }, []);
  return (
    <section className="lp-wrap lp-console-sec" aria-labelledby="console-titre">
      <h2 id="console-titre" className="lp-sr">Ce que Jako a fait ce week-end, vu depuis votre tableau de bord</h2>
      <Reveal>
        <div className="lp-console">
          <div>
            <h3>Appels reçus ce week-end</h3>
            <div className="lp-callrow on"><span className="av">KA</span><span style={{ flex: 1 }}>Koffi A.<small>Demande de devis · ven. 20 h 40</small></span><span className="lp-badge">Lead</span></div>
            <div className="lp-callrow"><span className="av" style={{ background: "#2a5bd7" }}>AD</span><span style={{ flex: 1 }}>Awa D.<small>Hors périmètre · sam. 09 h 12</small></span><span className="lp-badge warn">À rappeler</span></div>
            <div className="lp-callrow"><span className="av" style={{ background: "#0a7a68" }}>SM</span><span style={{ flex: 1 }}>Serge M.<small>Réclamation · dim. 17 h 03</small></span><span className="lp-badge info">Transféré</span></div>
          </div>
          <div>
            <h3>Vendredi 20 h 40 · transcription</h3>
            <div className="lp-wave" aria-hidden>
              {Array.from({ length: bars }, (_, i) => <i key={i} style={{ height: `${22 + 74 * Math.abs(Math.sin(i * 1.7))}%` }} />)}
            </div>
            <p style={{ color: "#dfe1ee", fontSize: 15, lineHeight: "24px", marginTop: 14 }}><b style={{ color: "#a3a7c4", fontWeight: 600 }}>Koffi :</b> Je voudrais un devis pour une campagne vidéo.<br /><b style={{ color: "#a3a7c4", fontWeight: 600 }}>Jako :</b> Bien sûr. Elle démarre à 150 000 FCFA. Puis-je noter vos coordonnées ?</p>
          </div>
          <div>
            <h3>Jako a fait</h3>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 12, fontSize: 15, lineHeight: "22px", color: "#dfe1ee" }}>
              <li style={{ display: "flex", gap: 10 }}><PhoneCall size={18} color="#4fe9cb" />Appel pris, sans attente</li>
              <li style={{ display: "flex", gap: 10 }}><FileText size={18} color="#b7a8ff" />Prix cité depuis la grille tarifaire</li>
              <li style={{ display: "flex", gap: 10 }}><UserRound size={18} color="#ffd569" />Nom et numéro recueillis</li>
              <li style={{ display: "flex", gap: 10 }}><Clock size={18} color="#ff9a82" />À rappeler dès l'ouverture</li>
              <li style={{ display: "flex", gap: 10 }}><Bot size={18} color="#4fe9cb" />Résumé écrit dans le journal</li>
            </ul>
          </div>
        </div>
        <p style={{ textAlign: "center", fontSize: 14, lineHeight: "20px", color: "var(--ink-3)", marginTop: 16 }}>Exemple d'écran : les noms et les appels sont fictifs. Aucun audio n'est enregistré ni conservé : seule la transcription reste.</p>
      </Reveal>
    </section>
  );
}
