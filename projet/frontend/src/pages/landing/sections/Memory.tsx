import { Database, FileSearch, Scan } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import FolderComponent from "../rare/folder-component";
import GravityLetters from "../rare/gravity-letters";
import { Guide, Reveal, Section, useReveal } from "./kit";

const STAGES = ["Réception", "Reconnaissance du format", "Texte natif", "Images & OCR", "Tableaux & feuilles", "Nettoyage & structure", "Découpage en extraits", "Faits & mots-clés", "Indexation", "Écriture en base", "Mémoire de l'agent"];
const TILES = ["PDF", "XLSX", "PNG", "DOCX", "CSV", "JPG", "HTML", "ZIP", "PPTX", "JSON"];

export default function Memory() {
  const [ref, seen] = useReveal<HTMLDivElement>();
  const [step, setStep] = useState(-1);
  const glRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(() => typeof innerWidth !== "undefined" && innerWidth < 560);
  useEffect(() => {
    const f = () => setNarrow(innerWidth < 560);
    addEventListener("resize", f);
    return () => removeEventListener("resize", f);
  }, []);
  useEffect(() => {
    if (!seen) return;
    const t = setInterval(() => setStep((s) => (s + 1) % (STAGES.length + 3)), 700);
    return () => clearInterval(t);
  }, [seen]);
  // Gravity Letters only pours on pointer input: seed it with a few synthetic taps so the card is never empty.
  useEffect(() => {
    if (!seen) return;
    const el = glRef.current?.firstElementChild as HTMLElement | null;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const timers = Array.from({ length: 9 }, (_, k) => window.setTimeout(() => {
      const x = r.left + r.width * (0.2 + 0.6 * ((k * 37) % 100) / 100), y = r.top + 40;
      for (const type of ["pointerdown", "pointerup"]) el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", button: 0, buttons: type === "pointerdown" ? 1 : 0 }));
    }, 500 + k * 260));
    return () => timers.forEach(clearTimeout);
  }, [seen]);
  return (
    <Section
      id="memoire" alt pill="Mémoire & données" icon={<Database size={16} />}
      title={<>Pas un chargeur de PDF. <span className="lp-it">Une vraie bibliothèque.</span></>}
      lead="Vingt-quatre formats lus à partir de leurs octets, des scans et des photos lus par OCR, des tableaux transformés en phrases. Chaque document traverse onze étapes que vous pouvez revoir, extrait par extrait."
      guide={<Guide mood="alert" say="Je lis même la photo de votre carte, si elle est nette." />}
    >
      <div className="lp-bento" ref={ref}>
        <Reveal className="lp-card a">
          <h3>Dossier mémoire</h3>
          <p>Chaque document devient un rayon que Jako sait consulter. Dans votre espace, vous voyez chaque étape de son entrée en mémoire.</p>
          <div className="lp-folder-stage"><FolderComponent color="violet" size={narrow ? "sm" : "md"} /></div>
          <p className="lp-hint">Survolez ou touchez le dossier.</p>
        </Reveal>
        <Reveal className="lp-card b" delay={90}>
          <h3>Onze étapes, visibles</h3>
          <p>Du fichier brut à la mémoire de l'agent, avec les mesures réelles de chaque étape, rejouées sur la page d'origine.</p>
          <ol className="lp-pipe">
            {STAGES.map((s, i) => <li key={s} className={step === i ? "on" : step > i ? "done" : ""}>{s}</li>)}
          </ol>
        </Reveal>
        <Reveal className="lp-card c" delay={90}>
          <div className="lp-gl">
            <div ref={glRef}><GravityLetters className="absolute inset-x-0 top-0 bottom-3" items={TILES.map((t) => <span key={t} className="lp-tile">{t}</span>)} maxGlyphs={24} gravity={900} size={38} /></div>
            <div className="lp-gl-cap"><h3>Tous les formats</h3><p>Maintenez le clic pour verser des fichiers.</p></div>
          </div>
        </Reveal>
        <Reveal className="lp-card d" delay={180}>
          <h3>Une mémoire qu'on peut ouvrir</h3>
          <p>Lisez chaque extrait, corrigez une faute d'OCR, faites oublier un passage à Jako. Il ne dit que ce que la bibliothèque contient.</p>
          <div className="lp-lib">
            <div><span className="ic" style={{ background: "var(--violet)" }}><FileSearch size={20} /></span><span><b>tarifs_campagnes_2026.pdf</b><small>p.1 · « Campagnes vidéo à partir de 150 000 FCFA »</small></span><span className="lp-tag">Texte</span></div>
            <div><span className="ic" style={{ background: "var(--teal)" }}><Database size={20} /></span><span><b>catalogue_impression.xlsx</b><small>Feuille « Impression » · chaque ligne devient une phrase</small></span><span className="lp-tag s">Tableau</span></div>
            <div><span className="ic" style={{ background: "var(--red)" }}><Scan size={20} /></span><span><b>affiche_promo_decembre.png</b><small>Lue par OCR · confiance mesurée par extrait</small></span><span className="lp-tag v">OCR</span></div>
          </div>
          <p style={{ fontSize: 14, lineHeight: "20px", color: "var(--ink-3)", marginTop: 12 }}>Exemple illustratif.</p>
        </Reveal>
      </div>
    </Section>
  );
}
