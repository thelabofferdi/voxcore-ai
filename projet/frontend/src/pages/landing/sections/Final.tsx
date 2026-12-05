import { ArrowRight, Mic } from "lucide-react";
import { Link } from "react-router-dom";
import { Logo } from "../../../ui";
import Jako from "../../../ui/Jako";
import { Reveal } from "./kit";

export function FinalCta() {
  return (
    <section className="lp-sec" style={{ paddingBlock: "0 var(--sec)" }} data-lp-section aria-labelledby="final-titre">
      <div className="lp-wrap">
        <Reveal className="lp-final lp-night">
          <div style={{ position: "relative", alignSelf: "center" }}>
            <h2 id="final-titre"><span className="blk">Allô ?</span> <span className="lp-it">Votre standard est ouvert.</span></h2>
            <p>Parlez à Jako maintenant, dans votre navigateur. Puis donnez-lui vos documents et partagez votre lien : vous êtes en ligne avant la fin de la journée.</p>
            <div className="lp-hero-cta" style={{ marginTop: 40 }}>
              <Link to="/appel/demo" className="lp-btn lp-btn-light"><Mic size={20} />Parler à Jako</Link>
              <Link to="/inscription" className="lp-btn lp-btn-ghost">Créer mon espace <ArrowRight size={18} /></Link>
            </div>
          </div>
          <div className="lp-final-jako"><Jako mood="happy" size={400} /></div>
        </Reveal>
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="lp-foot">
      <div className="lp-wrap">
        <nav className="lp-foot-grid" aria-label="Pied de page">
          <div>
            <Logo size={44} />
            <p className="about">Le standard qui ne dort jamais, pour les PME et agences du Bénin et du Togo. Jako répond avec vos documents, et seulement avec eux.</p>
          </div>
          <div><p className="h">Produit</p><ul><li><a href="#fonctionnement">Fonctionnement</a></li><li><a href="#memoire">Mémoire</a></li><li><a href="#lien">Liens d'appel</a></li></ul></div>
          <div><p className="h">Confiance</p><ul><li><a href="#confiance">Garanties</a></li><li><a href="#faq">FAQ</a></li><li><Link to="/appel/demo">Appel de démonstration</Link></li></ul></div>
          <div><p className="h">Espace client</p><ul><li><Link to="/connexion">Connexion</Link></li><li><Link to="/inscription">Créer mon espace</Link></li></ul></div>
        </nav>
        <div className="lp-foot-bot">
          <span>© 2026 VoxCore AI · Équipe 4, RodiumAi Bootcamp · Cotonou & Lomé</span>
          <span>Animations : <a href="https://rareui.com" target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>Rare UI</a> · Polices : Bricolage Grotesque, Geist</span>
        </div>
      </div>
    </footer>
  );
}
