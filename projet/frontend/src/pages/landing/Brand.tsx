import "@fontsource-variable/bricolage-grotesque";
import "./fonts.css";
import "./brand.css";
import { Logo, LogoMark } from "../../ui";

const FILES = [
  ["Logo (fond clair)", "voxcore-logo.svg", "voxcore-logo.png"],
  ["Logo (fond sombre)", "voxcore-logo-dark.svg", "voxcore-logo-dark.png"],
  ["Logo monochrome", "voxcore-logo-mono.svg", null],
  ["Symbole seul", "voxcore-mark.svg", "voxcore-mark.png"],
];
const COLORS = [["Violet VoxCore", "#5B3DF5"], ["Violet profond", "#4529E0"], ["Lavande (bras du V)", "#D2C9FF"], ["Encre", "#171C2B"], ["Papier", "#FAF6EE"], ["Nuit", "#12142A"]];

/** Brand sheet (route /marque): the logo, its construction and its rules. */
export default function Brand() {
  return (
    <div className="bd">
      <header className="bd-head"><Logo size={44} /><span>Charte du logo · v2</span></header>
      <section className="bd-hero">
        <p className="bd-k">Logo principal</p>
        <div className="bd-stage light"><Logo size={112} /></div>
        <div className="bd-stage dark"><div style={{ ["--logo-ink" as string]: "#fff", ["--logo-accent" as string]: "#b7a8ff" }}><Logo size={112} /></div></div>
      </section>

      <section className="bd-grid">
        <div className="bd-card">
          <p className="bd-k">Construction</p>
          <div className="bd-construct">
            <LogoMark size={200} />
            <svg viewBox="0 0 48 48" width="200" height="200" aria-hidden className="bd-over">
              <g fill="none" stroke="#e83a22" strokeWidth=".25"><path d="M2 2h44v44H2z" /><path d="M24 2v44M2 24h44" /><path d="M11 14.5h26M24 14.5v23.5" /></g>
              <g fill="#e83a22"><circle cx="24" cy="38" r=".7" /><circle cx="11" cy="14.5" r=".7" /><circle cx="37" cy="14.5" r=".7" /></g>
            </svg>
          </div>
          <p className="bd-t">Une bulle de parole (la voix) portant un V coupé en deux teintes : <b>Vox</b> à gauche, <b>Core</b> à droite. Tout est tracé sur une grille de 48 unités ; la queue de la bulle part du coin bas gauche.</p>
        </div>
        <div className="bd-card">
          <p className="bd-k">Zone de protection &amp; tailles</p>
          <div className="bd-clear"><div className="bd-clear-in"><Logo size={72} /></div></div>
          <p className="bd-t">Laissez autour du logo un espace au moins égal à <b>la moitié de la hauteur du symbole</b>. Taille minimale : symbole seul 16 px, logo complet 96 px de large.</p>
          <div className="bd-sizes"><Logo size={56} /><Logo size={40} /><Logo size={28} /><LogoMark size={32} /><LogoMark size={20} /><LogoMark size={16} /></div>
        </div>
        <div className="bd-card">
          <p className="bd-k">Typographie du logo</p>
          <p className="bd-spec">VoxCore</p>
          <p className="bd-t"><b>Bricolage Grotesque</b>, graisse 780, approche resserrée de 4 %, convertie en tracés (le logo n'a besoin d'aucune police installée). C'est la police des titres de MemoPli, choisie pour garder une même famille visuelle entre nos produits.</p>
        </div>
        <div className="bd-card">
          <p className="bd-k">Couleurs</p>
          <div className="bd-sw">{COLORS.map(([n, c]) => <div key={c}><i style={{ background: c }} /><b>{n}</b><code>{c}</code></div>)}</div>
        </div>
        <div className="bd-card bd-wide">
          <p className="bd-k">À ne pas faire</p>
          <div className="bd-dont">
            <figure><div style={{ transform: "scaleX(1.18)" }}><Logo size={52} /></div><figcaption>Ne pas déformer</figcaption></figure>
            <figure><div style={{ ["--logo-accent" as string]: "#e83a22", ["--logo-ink" as string]: "#0e9c86" }}><Logo size={52} /></div><figcaption>Ne pas changer les couleurs</figcaption></figure>
            <figure><div style={{ transform: "rotate(-9deg)" }}><Logo size={52} /></div><figcaption>Ne pas incliner</figcaption></figure>
            <figure><div className="bd-busy"><Logo size={52} /></div><figcaption>Ne pas poser sur une image chargée</figcaption></figure>
          </div>
        </div>
        <div className="bd-card bd-wide">
          <p className="bd-k">Fichiers</p>
          <ul className="bd-files">{FILES.map(([n, svg, png]) => <li key={n as string}><span>{n}</span><a href={`/brand/${svg}`} download>SVG</a>{png && <a href={`/brand/${png}`} download>PNG</a>}</li>)}<li><span>Icône du site</span><a href="/favicon.svg" download>SVG</a><a href="/brand/favicon-180.png" download>PNG 180</a></li></ul>
        </div>
      </section>
    </div>
  );
}
