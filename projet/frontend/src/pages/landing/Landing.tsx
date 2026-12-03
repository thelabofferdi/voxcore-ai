import "./fonts.css";
import "./tailwind.css";
import "./lp.css";
import { useEffect, useRef } from "react";
import { frenchTypography } from "./typo";
import Console from "./sections/Console";
import FaqSection from "./sections/FaqSection";
import { FinalCta, Footer } from "./sections/Final";
import Hero from "./sections/Hero";
import LinkSection from "./sections/LinkSection";
import Memory from "./sections/Memory";
import Nav from "./sections/Nav";
import Problem from "./sections/Problem";
import Steps from "./sections/Steps";
import Trust from "./sections/Trust";

/** VoxCore landing — built around Jako, the grey-parrot mascot. See lp.css for the layout system. */
export default function Landing() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => (root.current ? frenchTypography(root.current) : undefined), []);
  const still = typeof location !== "undefined" && new URLSearchParams(location.search).has("statique");
  const grid = typeof location !== "undefined" && new URLSearchParams(location.search).has("grille");
  return (
    <div className={`lp ${still ? "lp-static" : ""}`} ref={root}>
      <a href="#contenu" className="lp-skip">Aller au contenu</a>
      {grid && <div className="lp-gridlines" aria-hidden><div>{Array.from({ length: 12 }, (_, i) => <i key={i} />)}</div></div>}
      <Nav />
      <main id="contenu" tabIndex={-1}>
        <Hero />
        <Console />
        <Problem />
        <Steps />
        <Memory />
        <Trust />
        <LinkSection />
        <FaqSection />
        <FinalCta />
      </main>
      <Footer />
    </div>
  );
}
