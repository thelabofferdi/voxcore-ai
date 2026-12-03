import { PhoneForwarded, ShieldCheck, UserRoundX } from "lucide-react";
import WebSearch, { WebSearchAnswer, WebSearchCitation } from "../rare/web-search";
import { Guide, Reveal, Section } from "./kit";

const SOURCES = [
  { id: "1", title: "Tarifs 2026 · p. 1", url: "https://tarifs.pdf", snippet: "Les campagnes vidéo démarrent à 150 000 FCFA avec la formule Essentiel." },
  { id: "2", title: "FAQ clients · p. 1", url: "https://faq.txt", snippet: "Une campagne vidéo est livrée entre 5 et 10 jours ouvrés après validation du brief." },
];

export default function Trust() {
  return (
    <Section
      id="confiance" pill="Confiance" icon={<ShieldCheck size={16} />}
      title={<>Un perroquet fidèle : <span className="lp-it">il ne dit que ce qu'il a appris.</span></>}
      lead="Jako répète vos tarifs et vos règles, pas ce qu'il imagine. Quand il ne sait pas, il le dit et met la demande dans la liste « à rappeler ». Quand le client veut un humain, votre numéro s'affiche et le résumé de l'échange part avec la demande."
      guide={<Guide mood="thinking" say="Si ce n'est pas dans vos documents, je ne l'invente pas." />}
    >
      <div className="lp-trust">
        <Reveal className="lp-card lp-trust-main">
          <p className="lp-quote">« Quel est le tarif d'une campagne vidéo, et en combien de temps ? »</p>
          <div className="lp-ws">
            <WebSearch sources={SOURCES} status="done" query="tarif campagne vidéo délai" label="2 extraits consultés" linked={false} />
            <WebSearchAnswer play className="lp-ans">
              Une campagne vidéo démarre à 150 000 FCFA avec la formule Essentiel<WebSearchCitation source={SOURCES[0]} index={1} linked={false} />. Elle est livrée entre 5 et 10 jours ouvrés après la validation du brief<WebSearchCitation source={SOURCES[1]} index={2} linked={false} />.
            </WebSearchAnswer>
          </div>
          <div className="lp-refuse">
            <p className="lp-quote" style={{ fontSize: 24, lineHeight: "30px" }}>« Vous faites de la photo produit ? »</p>
            <p>Cette demande ne figure pas dans nos prestations documentées. Je note votre demande, un conseiller vous rappelle.</p>
            <p style={{ marginTop: 12 }}><span className="lp-sbadge">Hors périmètre · à rappeler</span></p>
          </div>
        </Reveal>
        <div className="lp-trust-side">
          <Reveal className="lp-card lp-mini" delay={60}>
            <span className="ic" style={{ background: "var(--sun-soft)", color: "#8a5300" }}><UserRoundX size={26} /></span>
            <span><h3>Il sait dire « je ne sais pas »</h3><p>Hors de vos documents, pas de réponse inventée : la demande est notée dans la liste « à rappeler ».</p></span>
          </Reveal>
          <Reveal className="lp-card lp-mini" delay={140}>
            <span className="ic" style={{ background: "var(--violet-soft)", color: "var(--violet)" }}><PhoneForwarded size={26} /></span>
            <span><h3>Il passe la main</h3><p>Litige ou demande d'un humain : votre numéro s'affiche pour l'appelant, et le résumé de l'échange part avec la demande. Le transfert d'un vrai appel téléphonique viendra avec les lignes.</p></span>
          </Reveal>
          <Reveal className="lp-card lp-mini" delay={220}>
            <span className="ic" style={{ background: "var(--teal-soft)", color: "var(--teal)" }}><ShieldCheck size={26} /></span>
            <span><h3>Aucun audio conservé</h3><p>Seuls la transcription et le résumé restent, pendant la durée que vous choisissez. Chaque entreprise est isolée.</p></span>
          </Reveal>
        </div>
      </div>
    </Section>
  );
}
