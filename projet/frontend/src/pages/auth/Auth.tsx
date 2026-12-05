import { ArrowLeft, ArrowRight, Building2, Check, Eye, EyeOff, Headphones, Loader2, Lock, MapPin, Mic, Wand2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../lib/auth";
import { Logo } from "../../ui";
import Jako from "../../ui/Jako";
import "./auth.css";

const CITIES = ["Cotonou", "Lomé", "Porto-Novo", "Parakou", "Autre"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const ASSURE = [
  { icon: Lock, title: "Vos documents, votre mémoire", text: "L'agent ne répond qu'avec ce que vous déposez, et cite sa source." },
  { icon: Mic, title: "Aucun audio conservé", text: "Seuls la transcription et le résumé sont gardés, pour la durée que vous choisissez." },
  { icon: Headphones, title: "Un humain reprend la main", text: "Litige ou urgence : l'appel part vers votre numéro, avec le contexte." },
];

export default function Auth({ mode }: { mode: "login" | "signup" }) {
  const { login } = useAuth();
  const nav = useNavigate();
  const signup = mode === "signup";

  const [company, setCompany] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState("Cotonou");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<"form" | "demo" | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => { setErr(""); setTouched(false); }, [mode]);

  const emailOk = EMAIL_RE.test(email.trim());
  const pwOk = password.length >= 8;
  const companyOk = company.trim().length > 0;
  const ready = emailOk && pwOk && (!signup || companyOk);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!ready || busy) return;
    setBusy("form");
    setErr("");
    try {
      if (signup) {
        await login("/auth/signup", { company: company.trim(), email: email.trim(), password, city });
        nav("/app/demarrage", { replace: true });
      } else {
        await login("/auth/login", { email: email.trim(), password });
        nav("/app", { replace: true });
      }
    } catch (e2) {
      setErr((e2 as Error).message);
      setBusy(null);
    }
  }

  async function demo() {
    if (busy) return;
    setBusy("demo");
    setErr("");
    try {
      await login("/demo/start");
      nav("/app", { replace: true });
    } catch (e2) {
      setErr((e2 as Error).message);
      setBusy(null);
    }
  }

  return (
    <div className="au">
      <aside className="au-brand">
        <div className="au-brand-top">
          <Link to="/" aria-label="VoxCore AI, accueil"><Logo /></Link>
          <Link to="/" className="au-back"><ArrowLeft size={16} /><span>Accueil</span></Link>
        </div>

        <div className="au-brand-mid">
          <h2>{signup ? "Votre standard répond dès ce soir." : "Reprenez la main sur vos appels."}</h2>
          <p>
            Un agent qui connaît vos offres, répond 24 h/24 avec vos documents, et vous laisse chaque appel en trace écrite.
          </p>
          <div className="au-orb"><Jako mood={signup ? "thinking" : "listening"} size={134} /></div>
        </div>

        <ul className="au-assure">
          {ASSURE.map((a) => (
            <li key={a.title}>
              <a.icon size={18} />
              <span><b>{a.title}</b><small>{a.text}</small></span>
            </li>
          ))}
        </ul>
        <p className="au-locale"><Building2 size={14} /> Cotonou &amp; Lomé · français · FCFA</p>
      </aside>

      <main className="au-main">
        <div className="au-card">
          <div className="au-head">
            <h1>{signup ? "Créer mon espace" : "Se connecter"}</h1>
            <p>
              {signup
                ? "Quatre étapes plus tard, votre lien d'appel est prêt à être partagé."
                : "Entrez vos identifiants pour retrouver vos appels, vos documents et vos liens."}
            </p>
          </div>

          <form className="au-form" onSubmit={submit} noValidate>
            {err && <div className="form-err" role="alert">{err}</div>}

            {signup && (
              <label className="field">
                <span>Nom de l'entreprise <span className="req">*</span></span>
                <input
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  onBlur={() => setTouched(true)}
                  placeholder="Agence Étoile"
                  autoComplete="organization"
                />
                {touched && !companyOk && <small className="au-hint bad">Indiquez le nom affiché à vos appelants.</small>}
              </label>
            )}

            <label className="field">
              <span>E-mail professionnel <span className="req">*</span></span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => setTouched(true)}
                placeholder="kevin@agence-etoile.bj"
                autoComplete="email"
              />
              {touched && email && !emailOk && <small className="au-hint bad">Cet e-mail ne semble pas valide.</small>}
            </label>

            <label className="field">
              <span>Mot de passe <span className="req">*</span></span>
              <div className="au-pw">
                <input
                  type={show ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onBlur={() => setTouched(true)}
                  placeholder={signup ? "8 caractères minimum" : "Votre mot de passe"}
                  autoComplete={signup ? "new-password" : "current-password"}
                />
                <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Masquer le mot de passe" : "Afficher le mot de passe"}>
                  {show ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
              {signup && password && !pwOk && <small className="au-hint bad">{8 - password.length} caractère{8 - password.length > 1 ? "s" : ""} manquant{8 - password.length > 1 ? "s" : ""}.</small>}
              {signup && pwOk && <small className="au-hint ok"><Check size={12} style={{ display: "inline", verticalAlign: "-2px" }} /> Longueur suffisante.</small>}
            </label>

            {signup && (
              <label className="field">
                <span>Ville <small className="au-hint">— optionnel, règle vos heures d'ouverture</small></span>
                <select value={city} onChange={(e) => setCity(e.target.value)}>
                  {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <small className="au-hint"><MapPin size={12} style={{ display: "inline", verticalAlign: "-2px" }} /> Fuseau Africa/Porto-Novo : le hors-horaires suit vos vraies heures.</small>
              </label>
            )}

            <button className="btn btn-primary btn-lg au-submit" type="submit" disabled={busy !== null || (touched && !ready)}>
              {busy === "form" ? <><Loader2 className="spin" size={18} /> Un instant…</> : signup ? <>Créer mon espace <ArrowRight size={18} /></> : <>Se connecter <ArrowRight size={18} /></>}
            </button>
          </form>

          <div className="au-or">ou</div>

          <button className="btn btn-outline btn-lg au-demo" type="button" onClick={demo} disabled={busy !== null}>
            {busy === "demo" ? <><Loader2 className="spin" size={18} /> Préparation de la démo…</> : <><Wand2 size={18} /> Explorer la démo guidée</>}
          </button>
          <small className="au-hint" style={{ display: "block", marginTop: 10, textAlign: "center" }}>
            Un espace de démonstration complet — documents, liens et appels fictifs — sans inscription.
          </small>

          <div className="au-switch">
            {signup ? (
              <>Vous avez déjà un espace ? <Link to="/connexion">Se connecter</Link></>
            ) : (
              <>Pas encore d'espace ? <Link to="/inscription">Créer mon espace</Link></>
            )}
          </div>

          <p className="au-legal">
            {signup
              ? "En créant un espace, vous acceptez que vos documents soient utilisés uniquement pour répondre à vos appelants."
              : "Vos documents et vos transcriptions restent cloisonnés dans votre entreprise."}
          </p>
        </div>
      </main>
    </div>
  );
}
