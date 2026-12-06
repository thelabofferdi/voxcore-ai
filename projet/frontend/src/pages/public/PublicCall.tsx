import {
  CalendarClock, Check, Headphones, Info, Link2, Mic, MicOff, Phone, PhoneOff, Send, ShieldCheck, Subtitles, Volume2, VolumeX,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { clock } from "../../lib/format";
import { useCall } from "../../lib/useCall";
import type { PublicInfo } from "../../lib/types";
import { Spinner } from "../../ui";
import Jako, { type JakoMood } from "../../ui/Jako";

const ORB_MOOD: Record<string, JakoMood> = { speaking: "speaking", thinking: "thinking", listening: "listening", idle: "idle", off: "sleeping" };
import "./public.css";

const ROLE: Record<string, string> = { accueil: "Accueil & renseignements", prospection: "Conseil commercial", sav: "Service après-vente" };

export default function PublicCall() {
  const { slug = "" } = useParams();
  const call = useCall({ mode: "public", slug });
  const [info, setInfo] = useState<PublicInfo | null>(null);
  const [load, setLoad] = useState(true);
  const [dead, setDead] = useState<{ title: string; text: string } | null>(null);
  const [name, setName] = useState("");
  const [draft, setDraft] = useState("");
  const [subs, setSubs] = useState(true);
  const subsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setLoad(true);
    api<PublicInfo>(`/public/call/${slug}`, { auth: false })
      .then((d) => alive && setInfo(d))
      .catch((e: unknown) => {
        if (!alive) return;
        setDead(
          e instanceof ApiError && e.status === 404
            ? { title: "Ce lien d'appel n'existe pas", text: "Le lien est peut-être incomplet. Vérifiez l'adresse, ou demandez un nouveau lien à votre interlocuteur." }
            : { title: "Lien indisponible", text: (e as Error).message },
        );
      })
      .finally(() => alive && setLoad(false));
    return () => { alive = false; };
  }, [slug]);

  useEffect(() => {
    if (subsRef.current) subsRef.current.scrollTop = subsRef.current.scrollHeight;
  }, [call.msgs, call.interim, call.thinking]);

  const { phase, msgs, agent, secs, mic, voiceOn, interim, err, handoff, result, orb, speechSupported, start, hangUp, sendText, toggleMic, setVoiceOn, sens, setSens } = call;

  const unavailable = info && !info.available;
  const role = useMemo(() => ROLE[info?.tone ?? "accueil"] ?? "Conseiller", [info?.tone]);

  const stateLabel = handoff
    ? "Demande transmise au conseiller"
    : call.speaking ? `${agent?.agent_name ?? "L'agent"} vous répond` : call.thinking ? `${agent?.agent_name ?? "L'agent"} réfléchit…` : mic ? "Je vous écoute" : "En ligne";

  function begin(e?: FormEvent) {
    e?.preventDefault();
    start({ callerName: name.trim() || undefined });
  }

  function submitText(e: FormEvent) {
    e.preventDefault();
    const t = draft.trim();
    if (!t) return;
    sendText(t);
    setDraft("");
  }

  /* ------------------------------------------------------------- loading */
  if (load) {
    return (
      <div className="pc">
        <div className="pc-wrap">
          <div className="pc-panel"><Spinner label="Ouverture du lien d'appel…" /></div>
        </div>
      </div>
    );
  }

  /* -------------------------------------------------- dead / paused link */
  if (dead || unavailable) {
    return (
      <div className="pc">
        <div className="pc-wrap">
          <div className="pc-panel">
            <div className="pc-dead">
              <div className="pc-dead-ic"><Link2 size={26} /></div>
              <h2>{dead ? dead.title : "Appel indisponible"}</h2>
              <p>{dead ? dead.text : info?.reason || "Ce lien ne peut pas être utilisé pour le moment."}</p>
              {info && !dead && (
                <p style={{ marginTop: 10, fontSize: 14 }}>
                  <b>{info.company}</b> — {info.agent_name}
                </p>
              )}
              <div className="pc-help">
                Un lien d'appel VoxCore se met en pause, expire ou s'arrête quand il a atteint son nombre d'appels. Demandez
                un lien à jour à l'entreprise : c'est l'affaire de quelques secondes.
              </div>
              <Link to="/" className="btn btn-outline" style={{ marginTop: 20 }}>En savoir plus sur VoxCore AI</Link>
            </div>
          </div>
          <p className="pc-foot">Propulsé par <Link to="/">VoxCore AI</Link></p>
        </div>
      </div>
    );
  }

  /* ------------------------------------------------------------- panel */
  return (
    <div className="pc">
      <div className="pc-wrap">
        <div className={`pc-panel ${phase === "live" ? "live" : ""}`}>
          {phase !== "idle" && (
            <div className="pc-bar">
              <b>{info?.company ?? "Appel"}</b>
              {phase === "live" && <span className="pc-bar-r"><span className="pc-live-dot"><i />en direct</span><span className="pc-timer">{clock(secs)}</span></span>}
              {phase === "ringing" && <span className="pc-bar-r">appel en cours…</span>}
            </div>
          )}

          {/* ------------------------------------------------------- pre-call */}
          {phase === "idle" && (
            <div className="pc-body fill">
              <div className="pc-pre">
                <div className="pc-avatar"><Jako mood="idle" size={124} /></div>
                <h1 className="pc-co">{info?.company}</h1>
                <p className="pc-who"><b>{info?.agent_name}</b> · {role}</p>
                <div className="pc-badges">
                  <span className="badge badge-ok"><i />Réponse immédiate, 24 h/24</span>
                  {info?.open_now
                    ? <span className="badge badge-primary"><i />Ouvert maintenant</span>
                    : <span className="badge badge-warn"><i />Hors horaires couverts</span>}
                  {info?.can_transfer && <span className="badge badge-info"><i />Conseiller disponible</span>}
                </div>

                <div className="pc-priv">
                  <ShieldCheck size={16} />
                  <span>Votre conversation est transcrite pour traiter votre demande. Aucun enregistrement audio n'est conservé.</span>
                </div>

                <form className="pc-form" onSubmit={begin}>
                  <label className="field">
                    <span>Votre prénom <small>— optionnel</small></span>
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Kévin" autoComplete="given-name" maxLength={60} />
                  </label>
                  <button className="pc-btn-call" type="submit">
                    <Phone size={19} /> Appeler
                  </button>
                </form>

                <p style={{ marginTop: 14, fontSize: 13, color: "var(--text-3)", lineHeight: 1.5 }}>
                  L'appel se déroule dans votre navigateur : parlez au micro, ou écrivez vos messages.
                </p>
              </div>
            </div>
          )}

          {/* -------------------------------------------------------- ringing */}
          {(phase === "ringing" || phase === "connecting") && (
            <div className="pc-body center">
              <div className="pc-ring">
                <i /><i /><i />
                <Jako mood="thinking" size={132} />
              </div>
              <h2 className="pc-ring-txt">{phase === "ringing" ? "Appel en cours…" : "Connexion…"}</h2>
              <p className="pc-ring-sub">{info?.agent_name} décroche dans un instant.</p>
              <button className="pc-hang" onClick={hangUp} aria-label="Annuler l'appel" style={{ marginTop: 26 }}>
                <PhoneOff size={24} />
              </button>
              <p style={{ marginTop: 12, fontSize: 13, color: "var(--text-3)" }}>Annuler</p>
            </div>
          )}

          {/* ----------------------------------------------------------- live */}
          {phase === "live" && !handoff && (
            <div className="pc-body">
              <div className="pc-live">
                <div className="pc-stage">
                  <Jako mood={ORB_MOOD[orb] ?? "listening"} size={148} />
                  <p className="pc-state"><b>{agent?.agent_name ?? info?.agent_name}</b> · {stateLabel}</p>
                </div>

                {subs ? (
                  <div className="pc-subs" ref={subsRef} aria-live="polite">
                    {msgs.map((m) => (
                      <div key={m.id} className={`msg ${m.role === "agent" ? "agent" : "caller"}`}>
                        <div className="bubble">{m.text}</div>
                      </div>
                    ))}
                    {call.thinking && <div className="typing" aria-hidden><i /><i /><i /></div>}
                    {interim && <div className="pc-interim">{interim}</div>}
                  </div>
                ) : (
                  <div className="pc-subs"><p className="pc-subs-hint">Sous-titres masqués.</p></div>
                )}

                <form className="pc-text" onSubmit={submitText}>
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Écrire plutôt que parler"
                    aria-label="Écrire votre message"
                  />
                  <button type="submit" disabled={!draft.trim()} aria-label="Envoyer le message"><Send size={18} /></button>
                </form>

                <div className="pc-ctrls">
                  {speechSupported && (
                    <div className="pc-lbl">
                      <button className={`pc-cbtn ${mic ? "on" : ""}`} onClick={toggleMic} aria-label={mic ? "Couper le micro" : "Activer le micro"} aria-pressed={mic}>
                        {mic ? <Mic size={21} /> : <MicOff size={21} />}
                      </button>
                      <span>{mic ? "Micro actif" : "Micro coupé"}</span>
                    </div>
                  )}
                  {speechSupported && (
                    <div className="pc-lbl">
                      <select
                        className="pc-sens"
                        value={sens}
                        onChange={(e) => setSens(e.target.value as "calme" | "normal" | "actif")}
                        aria-label="Sensibilité d'écoute"
                      >
                        <option value="calme">Calme</option>
                        <option value="normal">Normal</option>
                        <option value="actif">Actif</option>
                      </select>
                      <span>Écoute</span>
                    </div>
                  )}
                  <div className="pc-lbl">
                    <button className={`pc-cbtn ${voiceOn ? "" : "off"}`} onClick={() => setVoiceOn(!voiceOn)} aria-label={voiceOn ? "Couper la voix de l'agent" : "Réactiver la voix de l'agent"} aria-pressed={!voiceOn}>
                      {voiceOn ? <Volume2 size={21} /> : <VolumeX size={21} />}
                    </button>
                    <span>{voiceOn ? "Voix activée" : "Voix coupée"}</span>
                  </div>
                  <div className="pc-lbl">
                    <button className="pc-hang" onClick={hangUp} aria-label="Terminer l'appel"><PhoneOff size={24} /></button>
                    <span>Raccrocher</span>
                  </div>
                  <div className="pc-lbl">
                    <button className={`pc-cbtn ${subs ? "on" : ""}`} onClick={() => setSubs((s) => !s)} aria-label={subs ? "Masquer les sous-titres" : "Afficher les sous-titres"} aria-pressed={subs}>
                      <Subtitles size={21} />
                    </button>
                    <span>Sous-titres</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* -------------------------------------------------------- handoff */}
          {handoff && (
            <div className="pc-handoff">
              <div className="pc-handoff-ic"><Headphones size={26} /></div>
              <h3>Je transmets votre demande à un conseiller</h3>
              <p>{handoff.reason || "Votre demande part avec le résumé de notre échange. Un conseiller reprend le dossier."}</p>
              {handoff.number ? (
                <>
                  <a className="pc-tel" href={`tel:${handoff.number.replace(/\s/g, "")}`}>
                    <Phone size={19} /> Appeler le conseiller
                  </a>
                  <span className="pc-tel-n">{handoff.number}</span>
                </>
              ) : (
                <p style={{ marginTop: 12, fontSize: 13.5 }}>Votre demande a été transmise : un conseiller vous rappelle.</p>
              )}
              {phase === "ended" ? (
                <>
                  <div className="pc-end-card" style={{ marginTop: 20 }}>
                    <CalendarClock size={17} />
                    <span>L'appel est terminé. Le conseiller a le résumé de votre échange sous les yeux.</span>
                  </div>
                  <button className="pc-btn-call pc-again" onClick={() => start({ callerName: name.trim() || undefined })}>
                    <Phone size={19} /> Rappeler
                  </button>
                </>
              ) : (
                <button className="btn btn-ghost" onClick={hangUp} style={{ marginTop: 18 }}>Terminer l'appel</button>
              )}
            </div>
          )}

          {/* ----------------------------------------------------------- ended */}
          {phase === "ended" && !handoff && (
            <div className="pc-end">
              <div className="pc-end-ic"><Check size={30} /></div>
              <h2>Merci, c'est noté.</h2>
              <p>
                {result?.callback
                  ? "Un conseiller vous rappelle : dès l'ouverture si nous sommes hors horaires, dans la journée sinon."
                  : "Votre demande a été enregistrée et transmise à l'équipe."}
              </p>
              {result?.callback && (
                <div className="pc-end-card">
                  <CalendarClock size={17} />
                  <span>Vous n'avez rien d'autre à faire : nous vous rappelons sur le numéro que vous avez indiqué.</span>
                </div>
              )}
              <button className="pc-btn-call pc-again" onClick={() => start({ callerName: name.trim() || undefined })}>
                <Phone size={19} /> Rappeler
              </button>
              <p style={{ marginTop: 16, fontSize: 13, color: "var(--text-3)", display: "flex", gap: 8, alignItems: "center", justifyContent: "center" }}>
                <Info size={13} /> Aucun enregistrement audio n'a été conservé.
              </p>
            </div>
          )}

          {err && <div className="pc-err" role="alert">{err}</div>}
        </div>

        <p className="pc-foot">Propulsé par <Link to="/">VoxCore AI</Link></p>
      </div>
    </div>
  );
}
