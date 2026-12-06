import {
  ArrowLeft, ArrowRight, BookOpen, Check, CircleAlert, Copy, ExternalLink, FileText, Info, Lightbulb, Link2, Loader2, Mail, MessageCircle,
  PartyPopper, Phone, QrCode, Share2, Sparkles, Users, Wand2,
} from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, linkUrl } from "../../lib/api";
import type { Agent, CallLink, MemoryOverview, Onboarding } from "../../lib/types";
import { num } from "../../lib/format";
import { PageHead, Segmented, Spinner, useAsync, useToast } from "../../ui";
import Jako from "../../ui/Jako";
import UploadZone from "../memory/UploadZone";
import "./wizard.css";

type StepKey = "agent" | "memory" | "link" | "test";

// Ordre métier : sans documents l'agent ne peut rien répondre, donc la mémoire passe en premier.
const STEP_META: { key: StepKey; icon: typeof Users; title: string; short: string; why: string; hint: string }[] = [
  {
    key: "memory", icon: BookOpen, title: "Donner sa mémoire", short: "Mémoire",
    hint: "Sans documents, l'agent ne peut rien affirmer.",
    why: "L'agent ne répond qu'avec vos documents : ce que vous déposez ici devient la seule source de ses réponses. C'est la première étape, rien n'est possible sans.",
  },
  {
    key: "agent", icon: Users, title: "Nommer l'agent", short: "Nom & ton",
    hint: "Qui répond, et avec quelles phrases.",
    why: "C'est la première voix qu'entend un client : son nom, son ton et son message d'accueil décident de la suite de l'échange.",
  },
  {
    key: "link", icon: Link2, title: "Générer le lien", short: "Lien",
    hint: "Un lien à partager, pas de numéro à obtenir.",
    why: "Le lien remplace la ligne téléphonique : qui l'ouvre parle à votre agent, sans installation et sans carte SIM.",
  },
  {
    key: "test", icon: Share2, title: "Partager & tester", short: "Partage",
    hint: "Un appel test valide toute la chaîne.",
    why: "Un appel test prouve que la mémoire, la voix et le résumé fonctionnent avant que vos clients ne le découvrent.",
  },
];

/* ================================================================== page */

export default function Wizard() {
  const { data: ob, loading, error, reload } = useAsync<Onboarding>(() => api<Onboarding>("/onboarding"), []);
  const [picked, setPicked] = useState<StepKey | null>(null);

  const steps = ob?.steps ?? [];
  // première étape non faite dans l'ordre métier (mémoire d'abord)
  const firstTodo = STEP_META.find((s) => !steps.find((x) => x.key === s.key)?.done)?.key ?? null;
  const active: StepKey = picked ?? firstTodo ?? "memory";
  const allDone = !!ob && ob.done === ob.total;
  const showDone = allDone && picked === null;
  const meta = STEP_META.find((s) => s.key === active)!;

  // A test call is what marks step 4 done, so watch the progress while that step is open.
  useEffect(() => {
    if (active !== "test" || allDone) return;
    const t = window.setInterval(async () => {
      try {
        const d = await api<Onboarding>("/onboarding");
        if (d.done !== ob?.done) await reload(true);
      } catch { /* the next tick retries */ }
    }, 3000);
    return () => window.clearInterval(t);
  }, [active, allDone, ob?.done, reload]);

  return (
    <>
      <PageHead
        kicker="Prise en main"
        title="Être en ligne en 4 étapes"
        sub="Chaque étape se reprend plus tard : la progression est enregistrée au fil de l'eau."
        actions={<>
        {ob && <span className={`badge ${allDone ? "badge-ok" : "badge-primary"}`}><i />{ob.done}/{ob.total} étapes</span>}
        <Jako mood={allDone ? "happy" : "thinking"} size={54} />
      </>}
      />

      {loading && <Spinner label="Chargement de votre progression…" />}
      {error && !loading && (
        <div className="card" style={{ display: "flex", gap: 14, alignItems: "center" }}>
          <CircleAlert size={20} />
          <span style={{ flex: 1 }}>{error}</span>
          <button className="btn btn-outline" onClick={() => reload()}>Réessayer</button>
        </div>
      )}

      {ob && (
        <div className="wz">
          <aside className="wz-side">
            <div className="wz-side-in">
              <div className="wz-prog">
                <span className="ring" style={{ ["--p" as string]: (ob.done / ob.total) * 100 }} data-n={`${ob.done}/${ob.total}`} />
                <span className="wz-prog-t">
                  <b>{allDone ? "Tout est en place" : "Progression"}</b>
                  <small>{allDone ? "Votre standard est ouvert" : `${ob.total - ob.done} étape${ob.total - ob.done > 1 ? "s" : ""} restante${ob.total - ob.done > 1 ? "s" : ""}`}</small>
                </span>
              </div>
              <div className="wz-bar"><i style={{ width: `${(ob.done / ob.total) * 100}%` }} /></div>

              <ul className="wz-steps" style={{ marginTop: 16 }}>
                {STEP_META.map((s, i) => {
                  const done = !!steps.find((x) => x.key === s.key)?.done;
                  const on = active === s.key && !showDone;
                  return (
                    <li key={s.key}>
                      <button className={on ? "on" : ""} onClick={() => setPicked(s.key)} aria-current={on ? "step" : undefined}>
                        <span className={`wz-n ${done ? "done" : ""}`}>{done ? <Check size={14} /> : i + 1}</span>
                        <span className="wz-st-t">
                          <b><span className="wz-t-full">{s.title}</span><span className="wz-t-short">{s.short}</span></b>
                          <small>{s.hint}</small>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </aside>

          <section className="wz-panel">
            {showDone ? (
              <Done
                steps={steps}
                onRevisit={(k) => setPicked(k)}
              />
            ) : (
              <>
                <div className="wz-head">
                  <div className="wz-head-top">
                    <meta.icon size={16} /> Étape {STEP_META.findIndex((s) => s.key === active) + 1} sur 4
                  </div>
                  <h2>{meta.title}</h2>
                </div>

                {active === "agent" && <AgentStep onSaved={() => reload(true)} />}
                {active === "memory" && <MemoryStep onChanged={() => reload(true)} />}
                {active === "link" && <LinkStep onCreated={() => reload(true)} />}
                {active === "test" && <TestStep onCheck={() => reload(true)} allDone={allDone} onGoToLink={() => setPicked("link")} />}

                <div className="wz-foot">
                  <button className="btn btn-ghost" disabled={active === STEP_META[0].key} onClick={() => setPicked(STEP_META[STEP_META.findIndex((s) => s.key === active) - 1].key)}>
                    <ArrowLeft size={16} /> Précédent
                  </button>
                  <div className="wz-foot-r">
                    {active !== "test" && (
                      <button className="btn btn-soft" onClick={() => setPicked(STEP_META[STEP_META.findIndex((s) => s.key === active) + 1].key)}>
                        Étape suivante <ArrowRight size={16} />
                      </button>
                    )}
                    {active === "test" && <Link to="/app" className="btn btn-primary">Aller à l'accueil <ArrowRight size={16} /></Link>}
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}

/* ============================================================ done state */

function Done({ steps, onRevisit }: { steps: Onboarding["steps"]; onRevisit: (k: StepKey) => void }) {
  return (
    <div className="wz-done">
      <div className="wz-done-ic"><PartyPopper size={32} /></div>
      <h2>Votre standard est ouvert.</h2>
      <p>
        L'agent connaît vos documents, votre lien d'appel est prêt et un appel test a abouti. Partagez le lien : chaque appel
        laissera une transcription, un résumé et une liste de rappels.
      </p>
      <div className="wz-done-ctas">
        <Link to="/app" className="btn btn-primary btn-lg">Aller à l'accueil <ArrowRight size={18} /></Link>
        <Link to="/app/liens" className="btn btn-outline btn-lg"><Link2 size={18} /> Voir le lien</Link>
      </div>
      <ul className="wz-checks">
        {STEP_META.map((s) => {
          const done = !!steps.find((x) => x.key === s.key)?.done;
          return (
            <li key={s.key}>
              {done ? <Check size={16} /> : <CircleAlert size={16} />}
              <span style={{ flex: 1 }}>{s.title}</span>
              {!done && <button className="btn btn-ghost btn-sm" onClick={() => onRevisit(s.key)}>Reprendre</button>}
            </li>
          );
        })}
      </ul>
      <p style={{ marginTop: 22, fontSize: 13, color: "var(--text-3)" }}>
        Vous pouvez revenir sur n'importe quelle étape depuis le menu de gauche.
      </p>
    </div>
  );
}

/* ============================================================== step 1 */

function AgentStep({ onSaved }: { onSaved: () => void }) {
  const toast = useToast();
  const { data, loading, error, reload } = useAsync<Agent>(() => api<Agent>("/agent"), []);
  const [f, setF] = useState<Agent | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => { if (data) setF({ ...data, greeting: data.greeting || data.default_greeting }); }, [data]);

  if (loading || !f) return <div className="wz-body">{loading ? <Spinner label="Chargement de la configuration…" /> : <Retry text={error} onRetry={() => reload()} />}</div>;

  const set = <K extends keyof Agent>(k: K, v: Agent[K]) => setF((x) => (x ? { ...x, [k]: v } : x));

  async function save() {
    if (!f || busy) return;
    if (!f.agent_name.trim() || !f.company_display.trim()) {
      setErr("Le nom de l'agent et le nom affiché de l'entreprise sont obligatoires.");
      return;
    }
    setBusy(true); setErr("");
    try {
      await api<Agent>("/agent", {
        method: "PUT",
        body: {
          agent_name: f.agent_name.trim(),
          company_display: f.company_display.trim(),
          voice: f.voice,
          rate: f.rate,
          tone: f.tone,
          greeting: f.greeting.trim() || f.default_greeting,
          handoff_number: f.handoff_number.trim(),
        },
      });
      toast("ok", "Agent enregistré. Cette étape est validée.");
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="wz-body">
        <div className="wz-why"><Lightbulb size={16} />C'est la première voix qu'entend un client : son nom, son ton et son message d'accueil décident de la suite de l'échange.</div>

        {err && <div className="form-err" role="alert">{err}</div>}

        <div className="row2">
          <label className="field">
            <span>Nom de l'agent</span>
            <input value={f.agent_name} onChange={(e) => set("agent_name", e.target.value)} maxLength={60} placeholder="Clara" />
            <small className="muted">Le prénom que l'agent donne aux appelants.</small>
          </label>
          <label className="field">
            <span>Nom affiché de l'entreprise</span>
            <input value={f.company_display} onChange={(e) => set("company_display", e.target.value)} maxLength={120} placeholder="Agence Étoile" />
            <small className="muted">Ce que voit l'appelant en haut de l'écran d'appel.</small>
          </label>
        </div>

        <div className="field">
          <span>Ton de l'agent</span>
          <Segmented
            label="Ton de l'agent"
            value={f.tone}
            onChange={(v) => set("tone", v)}
            options={[
              { value: "accueil", label: "Accueil", hint: "Renseigner, orienter" },
              { value: "prospection", label: "Prospection", hint: "Qualifier, proposer" },
              { value: "sav", label: "SAV", hint: "Rassurer, résoudre" },
            ]}
          />
        </div>

        <label className="field">
          <span>Message d'accueil</span>
          <textarea rows={3} value={f.greeting} onChange={(e) => set("greeting", e.target.value)} maxLength={600} />
          <small className="muted" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <span>Dit dès que l'appel est connecté. {f.greeting.length}/600 caractères.</span>
            {f.greeting !== f.default_greeting && (
              <button className="btn btn-ghost btn-sm" onClick={() => set("greeting", f.default_greeting)}>Rétablir le message suggéré</button>
            )}
          </small>
        </label>

        <label className="field">
          <span>Numéro de transfert <small className="muted">— optionnel</small></span>
          <input value={f.handoff_number} onChange={(e) => set("handoff_number", e.target.value)} placeholder="+229 01 21 30 00 00" maxLength={40} />
          <small className="muted">Litige ou urgence : l'agent propose ce numéro. Sans numéro, l'appel devient un rappel prioritaire.</small>
        </label>

        <div className="wz-note">
          <Info size={16} />
          La voix et le débit de l'agent se règlent sur la page <b>Agent</b>, en même temps que les réponses attendues.
        </div>
      </div>
      <div className="wz-foot">
        <div className="wz-foot-r">
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? <><Loader2 className="spin" size={16} /> Enregistrement…</> : <><Check size={16} /> Enregistrer l'agent</>}
          </button>
        </div>
      </div>
    </>
  );
}

/* ============================================================== étape 1 */

function MemoryStep({ onChanged }: { onChanged: () => void }) {
  const { data, loading, error, reload } = useAsync<MemoryOverview>(() => api<MemoryOverview>("/memory/overview"), []);

  return (
    <>
      <div className="wz-body">
        <div className="wz-why"><Lightbulb size={16} />L'agent ne répond qu'avec vos documents : ce que vous déposez ici devient la seule source de ses réponses.</div>

        <UploadZone compact onChange={() => { reload(true); onChanged(); }} />

        {loading && <Spinner label="Lecture de votre mémoire…" />}
        {error && !loading && <Retry text={error} onRetry={() => reload()} />}

        {data && (
          <div className="wz-stats">
            <div className="wz-stat"><b>{num(data.documents)}</b><small>document{data.documents > 1 ? "s" : ""} indexé{data.documents > 1 ? "s" : ""}</small></div>
            <div className="wz-stat"><b>{num(data.pages)}</b><small>page{data.pages > 1 ? "s" : ""} lue{data.pages > 1 ? "s" : ""}</small></div>
            <div className="wz-stat"><b>{num(data.chunks)}</b><small>extrait{data.chunks > 1 ? "s" : ""} interrogeable{data.chunks > 1 ? "s" : ""}</small></div>
            <div className="wz-stat"><b>{num(data.facts)}</b><small>fait{data.facts > 1 ? "s" : ""} chiffré{data.facts > 1 ? "s" : ""}</small></div>
          </div>
        )}

        {data && data.processing > 0 && (
          <div className="wz-note"><Loader2 className="spin" size={16} />{data.processing} document{data.processing > 1 ? "s" : ""} en cours de lecture. Vous pouvez continuer, la progression se met à jour toute seule.</div>
        )}

        {data && data.documents === 0 && !loading && (
          <div className="wz-note"><FileText size={16} />Déposez au moins un document — une grille tarifaire suffit pour commencer. Les scans et les photos passent par l'OCR.</div>
        )}

        <div className="wz-note">
          <BookOpen size={16} />
          <span style={{ flex: 1 }}>Vous voulez voir ce que l'agent a retenu, extrait par extrait ?</span>
          <Link to="/app/memoire" className="btn btn-soft btn-sm">Ouvrir la bibliothèque <ArrowRight size={14} /></Link>
        </div>
      </div>
      <div className="wz-foot">
        <div className="wz-foot-r">
          <button className="btn btn-outline" onClick={() => reload()}>Actualiser</button>
        </div>
      </div>
    </>
  );
}

/* ============================================================== step 3 */

function LinkStep({ onCreated }: { onCreated: () => void }) {
  const toast = useToast();
  const { data, loading, error, reload } = useAsync<CallLink[]>(() => api<CallLink[]>("/links"), []);
  const [label, setLabel] = useState("Site web");
  const [expires, setExpires] = useState("0");
  const [maxCalls, setMaxCalls] = useState("");
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<CallLink | null>(null);
  const [qr, setQr] = useState("");
  const [err, setErr] = useState("");

  const url = fresh ? linkUrl(fresh.path) : "";

  useEffect(() => {
    if (!url) { setQr(""); return; }
    let alive = true;
    QRCode.toDataURL(url, { margin: 1, width: 296, color: { dark: "#10122b", light: "#ffffff" } })
      .then((d) => alive && setQr(d))
      .catch(() => alive && setQr(""));
    return () => { alive = false; };
  }, [url]);

  async function create() {
    if (busy) return;
    setBusy(true); setErr("");
    try {
      const l = await api<CallLink>("/links", {
        body: {
          label: label.trim() || "Site web",
          expires_in_days: Number(expires) > 0 ? Number(expires) : undefined,
          max_calls: maxCalls.trim() ? Number(maxCalls) : undefined,
        },
      });
      setFresh(l);
      setMaxCalls("");
      toast("ok", "Lien d'appel créé.");
      reload(true);
      onCreated();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, what = "Lien copié.") {
    try {
      await navigator.clipboard.writeText(text);
      toast("ok", what);
    } catch {
      toast("err", "Copie impossible : sélectionnez le lien à la main.");
    }
  }

  const others = useMemo(() => (data ?? []).filter((l) => l.id !== fresh?.id).slice(0, 4), [data, fresh?.id]);

  return (
    <>
      <div className="wz-body">
        <div className="wz-why"><Lightbulb size={16} />Le lien remplace la ligne téléphonique : qui l'ouvre parle à votre agent, sans installation et sans carte SIM.</div>

        {err && <div className="form-err" role="alert">{err}</div>}

        <div className="wz-link-new">
          <div className="wz-link-row">
            <label className="field">
              <span>Nom du lien</span>
              <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="Site web" />
            </label>
            <label className="field" style={{ maxWidth: 190 }}>
              <span>Expiration</span>
              <select value={expires} onChange={(e) => setExpires(e.target.value)}>
                <option value="0">Jamais</option>
                <option value="7">Dans 7 jours</option>
                <option value="30">Dans 30 jours</option>
                <option value="90">Dans 90 jours</option>
              </select>
            </label>
            <label className="field" style={{ maxWidth: 190 }}>
              <span>Appels maximum <small className="muted">— optionnel</small></span>
              <input value={maxCalls} onChange={(e) => setMaxCalls(e.target.value.replace(/\D/g, ""))} placeholder="Illimité" inputMode="numeric" />
            </label>
            <button className="btn btn-primary" onClick={create} disabled={busy}>
              {busy ? <><Loader2 className="spin" size={16} /> Création…</> : <><QrCode size={16} /> Générer le lien</>}
            </button>
          </div>
          <small className="muted" style={{ marginTop: -4 }}>Le nom du lien sert à reconnaître le canal dans vos statistiques.</small>
        </div>

        {fresh ? (
          <div className="wz-link-new" style={{ background: "var(--surface)" }}>
            <div className="wz-url">
              <code>{url}</code>
              <button className="btn btn-soft btn-sm" onClick={() => copy(url)}><Copy size={14} /> Copier</button>
            </div>
            <div className="wz-qr">
              <div className="wz-qr-tile">{qr ? <img src={qr} alt={`QR code du lien d'appel ${fresh.label}`} /> : <div style={{ width: 148, height: 148 }} />}</div>
              <div className="wz-qr-txt">
                <b>{fresh.label}</b>
                <small>
                  Imprimez ce QR code sur une carte de visite, un flyer ou la vitrine : un scan ouvre l'appel.
                </small>
                <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
                  <a className="btn btn-outline btn-sm" href={fresh.path} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Tester dans un nouvel onglet</a>
                  <button className="btn btn-ghost btn-sm" onClick={() => copy(url)}><Copy size={14} /> Copier le lien</button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="wz-note"><QrCode size={16} />Générez un lien : il apparaîtra ici avec son adresse, son QR code et ses statistiques.</div>
        )}

        <div>
          <div className="card-h"><h3 style={{ fontSize: 15 }}>Vos liens existants</h3></div>
          {loading && <Spinner label="Chargement des liens…" />}
          {error && !loading && <Retry text={error} onRetry={() => reload()} />}
          {data && data.length === 0 && !loading && <div className="wz-note"><Link2 size={16} />Aucun lien pour l'instant : le premier que vous générez valide cette étape.</div>}
          {data && data.length > 0 && (
            <ul className="wz-links">
              {[...(fresh ? [fresh] : []), ...others].map((l) => (
                <li key={l.id}>
                  <Link2 size={16} />
                  <span style={{ minWidth: 0 }}>
                    <b>{l.label}</b>
                    <small>{l.calls} appel{l.calls > 1 ? "s" : ""} · {l.leads} lead{l.leads > 1 ? "s" : ""} · {l.status === "active" ? "actif" : l.status === "paused" ? "en pause" : l.status === "expired" ? "expiré" : "épuisé"}</small>
                  </span>
                  <span className="wz-links-r">
                    <button className="btn btn-ghost btn-sm" onClick={() => copy(linkUrl(l.path))}><Copy size={14} /> Copier</button>
                    <a className="btn btn-ghost btn-sm" href={l.path} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Ouvrir</a>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="wz-foot">
        <div className="wz-foot-r">
          <Link to="/app/liens" className="btn btn-outline">Gérer tous les liens <ArrowRight size={16} /></Link>
        </div>
      </div>
    </>
  );
}

/* ============================================================== step 4 */

function TestStep({ onCheck, allDone, onGoToLink }: { onCheck: () => void; allDone: boolean; onGoToLink: () => void }) {
  const toast = useToast();
  const { data, loading, error, reload } = useAsync<CallLink[]>(() => api<CallLink[]>("/links"), []);
  const [celebrated, setCelebrated] = useState(false);
  const was = useRef(allDone);

  useEffect(() => {
    if (allDone && !was.current) {
      setCelebrated(true);
      toast("ok", "4/4 — votre standard est ouvert.");
    }
    was.current = allDone;
  }, [allDone, toast]);

  const link = useMemo(() => (data ?? []).find((l) => l.status === "active") ?? (data ?? [])[0] ?? null, [data]);
  const url = link ? linkUrl(link.path) : "";
  const message = link ? `Bonjour, posez vos questions à notre agent : ${url}` : "";

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast("ok", "Lien copié.");
    } catch {
      toast("err", "Copie impossible : sélectionnez le lien à la main.");
    }
  }

  function openTest() {
    if (!link) return;
    window.open(link.path, "_blank", "noopener");
    window.setTimeout(onCheck, 4000);
  }

  if (loading) return <div className="wz-body"><Spinner label="Chargement de vos liens…" /></div>;
  if (error) return <div className="wz-body"><Retry text={error} onRetry={() => reload()} /></div>;
  if (!link) {
    return (
      <>
        <div className="wz-body">
          <div className="wz-note"><CircleAlert size={16} />Vous n'avez pas encore de lien d'appel. Générez-en un à l'étape 3, puis revenez ici pour le tester.</div>
          <div className="wz-test">
            <div className="wz-test-t">
              <b>Un lien suffit pour tester</b>
              <small>Un lien par canal — WhatsApp, site, carte de visite — avec ses propres statistiques.</small>
            </div>
            <button className="btn btn-primary btn-lg" onClick={onGoToLink}><QrCode size={18} /> Générer le lien</button>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="wz-body">
        {celebrated && <div className="wz-celebrate"><PartyPopper size={18} />4 étapes sur 4 : votre standard est ouvert.</div>}

        <div className="wz-why"><Lightbulb size={16} />Un appel test prouve que la mémoire, la voix et le résumé fonctionnent avant que vos clients ne le découvrent.</div>

        <div className="wz-test">
          <div className="wz-test-t">
            <b>Appel test</b>
            <small>Ouvrez votre lien et parlez à l'agent comme le ferait un client. L'appel apparaîtra dans le journal et validera cette étape.</small>
          </div>
          <button className="btn btn-aura btn-lg" onClick={openTest}><Phone size={18} /> Tester l'appel</button>
        </div>

        {!allDone && (
          <div className="wz-note"><Loader2 className="spin" size={16} />En attente d'un premier appel… cette page se met à jour toute seule.</div>
        )}

        <div>
          <div className="card-h"><h3 style={{ fontSize: 15 }}>Partager le lien</h3></div>
          <div className="wz-share">
            <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
              <MessageCircle size={22} /> WhatsApp
            </a>
            <a href={`mailto:?subject=${encodeURIComponent(`Parlez à l'agent de ${link.label}`)}&body=${encodeURIComponent(message)}`}>
              <Mail size={22} /> E-mail
            </a>
            <button onClick={copy}>
              <Copy size={22} /> Copier le lien
            </button>
          </div>
          <div className="wz-url" style={{ marginTop: 12 }}>
            <code>{url}</code>
            <a className="btn btn-ghost btn-sm" href={link.path} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Ouvrir</a>
          </div>
        </div>

        <div className="wz-note">
          <Sparkles size={16} />
          <span style={{ flex: 1 }}>Besoin d'un lien par canal — WhatsApp, site, carte de visite — et d'un QR code ?</span>
          <Link to="/app/liens" className="btn btn-soft btn-sm">Gérer les liens <ArrowRight size={14} /></Link>
        </div>
      </div>
      <div className="wz-foot">
        <div className="wz-foot-r">
          <button className="btn btn-outline" onClick={() => reload()}><Wand2 size={16} /> Vérifier maintenant</button>
        </div>
      </div>
    </>
  );
}

/* ================================================================ helpers */

function Retry({ text, onRetry }: { text: string | null; onRetry: () => void }) {
  return (
    <div className="wz-note" style={{ alignItems: "center" }}>
      <CircleAlert size={16} />
      <span style={{ flex: 1 }}>{text ?? "Chargement impossible."}</span>
      <button className="btn btn-outline btn-sm" onClick={onRetry}>Réessayer</button>
    </div>
  );
}
