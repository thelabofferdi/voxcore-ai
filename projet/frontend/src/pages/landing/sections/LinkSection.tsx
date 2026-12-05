import { Check, Globe, IdCard, Link2, MessageCircle, PhoneOff } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Jako from "../../../ui/Jako";
import { Guide, Reveal, Section } from "./kit";

export default function LinkSection() {
  const [qr, setQr] = useState("");
  useEffect(() => { QRCode.toDataURL(`${location.origin}/appel/demo`, { margin: 0, width: 360, color: { dark: "#171c2b", light: "#ffffff" } }).then(setQr).catch(() => {}); }, []);
  return (
    <Section
      id="lien" alt pill="Lien d'appel" icon={<Link2 size={16} />}
      title={<>Un lien à partager. <span className="lp-it">Pas de numéro à installer.</span></>}
      lead="Chaque canal a son lien, avec ses statistiques, son QR code, sa pause et sa date d'expiration. Celui qui l'ouvre « appelle » Jako depuis son navigateur : sonnerie, voix, sous-titres, transfert."
      guide={<Guide mood="speaking" say="Allô ? Agence Étoile, Jako à l'appareil." />}
    >
      <div className="lp-link-grid">
        <Reveal className="lp-card lp-phone-card">
          <div className="lp-phone" aria-label="Aperçu de la page d'appel">
            <div className="lp-phone-screen">
              <span className="who">Agence Étoile · Cotonou</span>
              <div className="lp-phone-name">Jako</div>
              <span className="time">En ligne · 00:21</span>
              <div className="lp-phone-jako"><Jako mood="speaking" size={196} /></div>
              <div className="lp-phone-vn"><div className="lp-wave lp-wave-sm" aria-hidden>{Array.from({ length: 26 }, (_, i) => <i key={i} style={{ height: `${24 + 72 * Math.abs(Math.sin(i * 1.9))}%`, background: "linear-gradient(180deg, #b7a8ff, #5b3df5)" }} />)}</div></div>
              <button className="lp-hang" aria-label="Raccrocher" tabIndex={-1}><PhoneOff size={26} /></button>
            </div>
          </div>
        </Reveal>
        <Reveal className="lp-card lp-share" delay={120}>
          <h3>Partagez-le où vos clients sont déjà</h3>
          <p>Scannez ce code avec votre téléphone : c'est l'appel de démonstration, il fonctionne vraiment.</p>
          <div className="lp-qr">
            {qr ? <img src={qr} alt="QR code de l'appel de démonstration" /> : <div style={{ width: 180, height: 180 }} />}
            <div>
              <p style={{ fontSize: 15, lineHeight: "24px" }}>Ou tapez l'adresse :</p>
              <div className="lp-linkbar" style={{ marginTop: 8 }}><Link2 size={18} /><span>{location.host}/appel/demo</span></div>
              <Link to="/appel/demo" className="lp-btn lp-btn-violet lp-btn-sm" style={{ marginTop: 16 }}>Appeler Jako maintenant</Link>
            </div>
          </div>
          <ul className="lp-perks" aria-label="Ce que vous contrôlez sur chaque lien">
            {["Pause en un clic", "Date d'expiration", "Statistiques par lien", "QR code à imprimer"].map((t) => <li key={t}><Check size={16} />{t}</li>)}
          </ul>
          <div className="lp-chans">
            <div className="lp-chan"><span className="ic" style={{ background: "#16a34a" }}><MessageCircle size={20} /></span>Statut WhatsApp<small>Collez le lien dans votre statut</small></div>
            <div className="lp-chan"><span className="ic" style={{ background: "var(--violet)" }}><Globe size={20} /></span>Votre site<small>Un bouton « Appeler »</small></div>
            <div className="lp-chan"><span className="ic" style={{ background: "var(--red)" }}><IdCard size={20} /></span>Carte de visite<small>Le QR code imprimé</small></div>
          </div>
        </Reveal>
      </div>
    </Section>
  );
}
