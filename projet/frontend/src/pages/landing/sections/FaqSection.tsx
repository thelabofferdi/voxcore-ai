import { CircleHelp } from "lucide-react";
import Jako from "../../../ui/Jako";
import Faq from "../rare/faq";
import { Reveal } from "./kit";

const ITEMS = [
  { id: "formats", question: "Quels documents Jako peut-il lire ?", answer: "PDF (y compris scannés), les sept formats d'image (PNG, JPEG, WebP, TIFF, BMP, GIF, HEIC), Word, Excel, PowerPoint, les trois formats OpenDocument, pages web, CSV, TSV, JSON, XML, RTF, e-mails, TXT, Markdown et archives ZIP : vingt-quatre formats au total, reconnus à partir du contenu du fichier. Les scans et photos passent par une lecture OCR en français et en anglais ; l'écriture manuscrite n'est pas prise en charge." },
  { id: "inconnu", question: "Que se passe-t-il s'il ne connaît pas la réponse ?", answer: "Il ne l'invente pas. Il le dit au client, note la demande avec ses coordonnées et programme un rappel. Chaque chiffre prononcé est vérifié : s'il n'est pas dans les extraits retrouvés, la réponse est bloquée." },
  { id: "humain", question: "Peut-il passer la main à un humain ?", answer: "Oui. Sur un litige ou une demande explicite, Jako transmet le résumé de l'échange et affiche votre numéro. Le transfert automatique d'un appel téléphonique réel viendra avec les lignes téléphoniques, pas encore dans cette version." },
  { id: "numero", question: "Faut-il un numéro de téléphone ?", answer: "Non. Vous partagez un lien (ou un QR code) : le client parle à Jako dans son navigateur, sur téléphone ou ordinateur. Les lignes téléphoniques classiques ne sont pas encore prises en charge." },
  { id: "accents", question: "Comprend-il les accents de chez nous ?", answer: "Nous ne l'avons pas encore mesuré sur de vrais enregistrements d'Afrique de l'Ouest : c'est notre premier test avec les entreprises pilotes. En attendant, le client peut toujours écrire sa demande, et Jako propose un rappel humain en cas de doute. Le fon et l'éwé ne sont pas encore pris en charge." },
  { id: "donnees", question: "Que devient l'enregistrement de l'appel ?", answer: "Il n'existe pas : aucun audio n'est conservé. Seuls la transcription et le résumé sont gardés, pendant la durée que vous choisissez, puis supprimés. Les données de chaque entreprise sont isolées de celles des autres." },
];

export default function FaqSection() {
  return (
    <section id="faq" className="lp-sec" data-lp-section aria-labelledby="faq-titre">
      <div className="lp-wrap">
        <div className="lp-faq">
          <Reveal className="lp-faq-side">
            <span className="lp-pill"><CircleHelp size={16} />FAQ</span>
            <h2 className="lp-h2" id="faq-titre">Les questions <span className="lp-it">qu'on nous pose.</span></h2>
            <p className="lp-lead">Des réponses franches, y compris sur ce qui n'est pas encore là.</p>
            <div style={{ marginTop: 32 }}><Jako mood="idle" size={160} /></div>
          </Reveal>
          <Reveal className="lp-faq-box" delay={100}>
            <Faq items={ITEMS} accent="#5b3df5" defaultValue="formats" avatar={<span style={{ fontSize: 14, fontWeight: 800, color: "#5b3df5" }}>J</span>} />
          </Reveal>
        </div>
      </div>
    </section>
  );
}
