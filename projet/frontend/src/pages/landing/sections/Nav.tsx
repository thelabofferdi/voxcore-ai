import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../../lib/auth";
import { Logo } from "../../../ui";
import { GooeyNav } from "../rare/gooey-nav";

export const ANCHORS = [
  { label: "Le problème", id: "probleme" },
  { label: "Fonctionnement", id: "fonctionnement" },
  { label: "Mémoire", id: "memoire" },
  { label: "Confiance", id: "confiance" },
  { label: "Liens d'appel", id: "lien" },
  { label: "FAQ", id: "faq" },
];

export default function Nav() {
  const { session } = useAuth();
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onScroll = () => {
      let cur = -1;
      ANCHORS.forEach((a, i) => {
        const el = document.getElementById(a.id);
        if (el && el.getBoundingClientRect().top < window.innerHeight * 0.4) cur = i;
      });
      setActive(cur);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  const go = (i: number) => {
    setOpen(false);
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(ANCHORS[i].id)?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  };
  return (
    <header className="lp-nav">
      <div className="lp-nav-in">
        <Link to="/" className="lp-logo" aria-label="VoxCore AI, accueil"><Logo size={40} /></Link>
        <nav className="lp-nav-links" aria-label="Sections">
          <GooeyNav size="sm" items={ANCHORS.map((a) => a.label)} value={active} onChange={go} activeColor="#171C2B" />
        </nav>
        <div className="lp-nav-cta">
          {session ? <Link to="/app" className="lp-btn lp-btn-violet">Ouvrir mon espace</Link> : <>
            <Link to="/connexion" className="lp-link">Connexion</Link>
            <Link to="/appel/demo" className="lp-btn lp-btn-primary">Parler à Jako</Link>
          </>}
          <button type="button" className="lp-burger" aria-expanded={open} aria-controls="lp-menu" aria-label={open ? "Fermer le menu" : "Ouvrir le menu"} onClick={() => setOpen((o) => !o)}>{open ? <X size={22} /> : <Menu size={22} />}</button>
        </div>
      </div>
      {open && (
        <nav id="lp-menu" className="lp-menu" aria-label="Sections (menu)">
          {ANCHORS.map((a, i) => <a key={a.id} href={`#${a.id}`} onClick={(e) => { e.preventDefault(); go(i); }}>{a.label}</a>)}
          {!session && <Link to="/connexion" onClick={() => setOpen(false)}>Connexion</Link>}
        </nav>
      )}
    </header>
  );
}
