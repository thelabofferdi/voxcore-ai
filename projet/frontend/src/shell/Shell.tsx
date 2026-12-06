import { AudioWaveform, BarChart3, BookOpen, ChevronsLeft, ChevronsRight, Link2, ListChecks, LogOut, Moon, Search, Sun, FlaskConical } from "lucide-react";
import { useEffect, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { prefetchAppPages } from "../lib/prefetch";
import type { Onboarding } from "../lib/types";
import { useTheme } from "../lib/theme";
import { Logo } from "../ui";
import Jako from "../ui/Jako";
import { CommandPalette } from "./CommandPalette";
import "./shell.css";

// UX attendue d'un outil de standard IA : la mémoire (documents) d'abord — rien n'est
// possible sans — puis les stats, l'activité (appels), la diffusion (liens), la config, le test.
const NAV = [
  { to: "/app/memoire", label: "Mémoire", icon: BookOpen },
  { to: "/app", label: "Stats", icon: BarChart3, end: true },
  { to: "/app/appels", label: "Appels", icon: ListChecks },
  { to: "/app/liens", label: "Liens", icon: Link2 },
  { to: "/app/agent", label: "Agent", icon: AudioWaveform },
  { to: "/app/atelier", label: "Atelier", icon: FlaskConical },
];

export default function Shell() {
  const { session, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const loc = useLocation();
  const [collapsed, setCollapsed] = useState(localStorage.getItem("voxcore.rail") === "1");
  const [palette, setPalette] = useState(false);
  const [ob, setOb] = useState<Onboarding | null>(null);
  useEffect(() => localStorage.setItem("voxcore.rail", collapsed ? "1" : "0"), [collapsed]);
  useEffect(() => {
    api<Onboarding>("/onboarding").then(setOb).catch(() => {});
  }, [loc.pathname]);
  // Précharge les chunks des pages juste après l'entrée dans l'app : les onglets
  // s'ouvrent ensuite sans aucun chargement (vrai SPA, pas de rechargement).
  useEffect(() => {
    const t = setTimeout(prefetchAppPages, 600);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const t = session!.tenant;
  const todo = ob && ob.done < ob.total;
  // Première visite : on ouvre directement la prise en main (charger les infos de l'entreprise).
  if (loc.pathname === "/app" && todo) return <Navigate to="/app/demarrage" replace />;
  return (
    <div className="app">
      <aside className={`rail card-glass ${collapsed ? "collapsed" : ""}`}>
        <div className="rail-top">
          <NavLink to="/app" aria-label="VoxCore AI"><Logo size={collapsed ? 40 : 38} word={!collapsed} /></NavLink>
          <button className="icon-btn" onClick={() => setCollapsed(true)} aria-label="Réduire le menu"><ChevronsLeft size={18} /></button>
        </div>
        <nav aria-label="Navigation principale">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? "nav on" : "nav")} title={n.label}>
              <n.icon size={19} />
              <span className="nav-label">{n.label}</span>
            </NavLink>
          ))}
        </nav>
        {!collapsed && (
          <div className="rail-jako" aria-hidden="true"><Jako mood="idle" size={86} /></div>
        )}
        <div className="rail-foot">
          {todo && (
            <NavLink to="/app/demarrage" className="rail-card">
              <span className="ring" style={{ ["--p" as string]: (ob!.done / ob!.total) * 100 }} data-n={`${ob!.done}/${ob!.total}`} />
              <span><b>Prise en main</b><small>{ob!.total - ob!.done} étape{ob!.total - ob!.done > 1 ? "s" : ""} pour être en ligne</small></span>
            </NavLink>
          )}
          {collapsed && <button className="rail-collapse" onClick={() => setCollapsed(false)} aria-label="Agrandir le menu" style={{ justifyContent: "center" }}><ChevronsRight size={18} /></button>}
          <div className="who">
            <div className="avatar">{t.name.slice(0, 2).toUpperCase()}</div>
            <div className="who-t"><b>{t.name}</b><small>{t.city}</small></div>
            <button className="icon-btn" onClick={logout} aria-label="Se déconnecter" title="Se déconnecter"><LogOut size={17} /></button>
          </div>
        </div>
      </aside>
      <main className="stage">
        <div className="topbar">
          <div className="topbar-l">
            <b>{t.name}</b>
            {t.is_demo && <span className="demo-pill">Démo · données fictives</span>}
          </div>
          <div className="topbar-r">
            <button className="kbd-btn" onClick={() => setPalette(true)} aria-label="Rechercher ou aller à"><Search size={15} /><span>Aller à…</span><kbd>Ctrl K</kbd></button>
            <button className="icon-btn" onClick={toggle} aria-label={theme === "dark" ? "Thème clair" : "Thème sombre"}>{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}</button>
          </div>
        </div>
        <div className="route" key={loc.pathname}>
          <Outlet />
        </div>
      </main>
      {palette && <CommandPalette onClose={() => setPalette(false)} onToggleTheme={toggle} />}
    </div>
  );
}
