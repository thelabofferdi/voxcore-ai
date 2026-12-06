import { ArrowRight, Handshake, Mic, MicOff, PhoneCall, PhoneOff, Sparkles, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { clock, dur, MOTIVES, OUTCOMES } from "../../lib/format";
import type { SystemInfo } from "../../lib/types";
import { useCall } from "../../lib/useCall";
import { Badge, PageHead, Switch, useAsync, useToast } from "../../ui";
import Jako, { type JakoMood } from "../../ui/Jako";
import AgentStatus, { type AgentPhase } from "../../ui/rare/AgentStatus";
import StreamText from "../../ui/rare/StreamText";
import Citations from "../../ui/starc/Citations";
import ThinkingShimmer from "../../ui/starc/ThinkingShimmer";

const ORB_MOOD: Record<string, JakoMood> = { speaking: "speaking", thinking: "thinking", listening: "listening", idle: "idle", off: "sleeping" };
import { ErrState, FlagChip, copyText } from "./_shared";
import "./atelier.css";

const QUICK = ["Quel est le tarif d'une campagne vidéo ?", "Vous faites de la photo produit ?", "Je veux parler à quelqu'un", "Vous êtes ouverts le samedi ?"];

export default function Atelier() {
  const { session } = useAuth();
  const call = useCall({ mode: "studio", token: session!.token });
  const sys = useAsync(() => api<SystemInfo>("/system"), []);
  const toast = useToast();
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const live = call.phase === "live";

  useEffect(() => {
    if (call.phase === "idle") return;
    endRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [call.phase, call.msgs.length, call.thinking, call.summary]);

  const status =
    call.phase === "idle" ? "Prêt à tester" : call.phase === "ringing" || call.phase === "connecting" ? "Connexion à l'agent…" : call.phase === "live" ? `En ligne · ${clock(call.secs)}` : "Appel terminé";

  const phase: AgentPhase = call.err
    ? "error"
    : call.phase === "ended"
      ? "done"
      : call.phase === "idle"
        ? "idle"
        : call.phase === "ringing" || call.phase === "connecting"
          ? "connecting"
          : call.orb === "listening"
            ? "listening"
            : call.orb === "thinking"
              ? "thinking"
              : "speaking";
  const lastId = call.msgs.length ? call.msgs[call.msgs.length - 1].id : null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    call.sendText(t);
    setText("");
  }

  return (
    <>
      <PageHead
        title="Atelier d'essai"
        sub={
          <>
            Parlez à votre agent comme un client : chaque réponse montre sa source, ses garde-fous et sa latence.
            {sys.data && (
              <>
                {" "}
                {sys.data.ai_mode === "rodiumai" ? (
                  <b>Modèles RodiumAi actifs.</b>
                ) : (
                  <b>Mode hors-ligne : l'agent recopie la phrase de vos documents.</b>
                )}
              </>
            )}
          </>
        }
      />
      {sys.error && !sys.data && <ErrState msg={sys.error} what="l'état du moteur" onRetry={() => sys.reload()} />}

      <div className="at-cols">
        {/* ------------------------------------------------------- call panel */}
        <section className="card-glass at-panel">
          <div className="at-top">
            <div className="at-orb">
              <Jako mood={ORB_MOOD[call.orb] ?? "idle"} size={92} />
            </div>
            <div className="at-status" aria-live="polite">
              <AgentStatus phase={phase} />
              <span className={`at-status-t ${live ? "on" : ""}`}>{status}</span>
              <small>
                {call.phase === "idle" && "L'agent décroche et dit son message d'accueil."}
                {live && (call.mic ? "Micro actif : parlez normalement." : "Micro coupé : écrivez votre question ci-dessous.")}
                {call.phase === "ended" && "Le résumé et la transcription sont enregistrés dans le journal."}
              </small>
            </div>
            <div className="at-controls">
              {call.phase === "idle" || call.phase === "ended" ? (
                <button className="btn btn-aura" onClick={() => call.start({ callerName: "Test atelier" })}>
                  <PhoneCall size={17} /> Démarrer l'appel
                </button>
              ) : (
                <button className="btn btn-danger" onClick={call.hangUp}>
                  <PhoneOff size={17} /> Raccrocher
                </button>
              )}
            </div>
          </div>

          {call.err && <div className="form-err at-err" role="alert">{call.err}</div>}

          {sys.data && (
            <div className={`at-sys ${sys.data.ai_mode === "demo" ? "off" : ""}`}>
              <span className="at-sys-dot" aria-hidden />
              <div className="at-sys-t">
                <b>Moteur {sys.data.ai_mode === "demo" ? "hors-ligne" : sys.data.ai_mode === "mistral" ? "Mistral" : "RodiumAi"}</b>
                <small>
                  Voix {sys.data.voice?.provider === "none" || !sys.data.voice ? "navigateur" : sys.data.voice.provider === "mistral" ? "Voxtral" : sys.data.voice.provider} · STT {sys.data.voice?.stt ? "actif" : "off"} · TTS {sys.data.voice?.tts ? "actif" : "off"}
                </small>
              </div>
              {(() => {
                const last = [...call.msgs].reverse().find((m) => m.role === "agent" && m.latency);
                return last ? <span className="at-sys-lat" title="Latence de la dernière réponse">{last.latency} ms</span> : null;
              })()}
            </div>
          )}

          <div className="at-toggles">
            <button className={`at-toggle ${call.mic ? "on" : ""}`} onClick={call.toggleMic} disabled={!call.speechSupported} aria-pressed={call.mic} title={call.speechSupported ? "Activer ou couper le micro" : "Micro indisponible dans ce navigateur"}>
              {call.mic ? <Mic size={16} /> : <MicOff size={16} />} Micro
            </button>
            <button className={`at-toggle ${call.voiceOn ? "on" : ""}`} onClick={() => call.setVoiceOn(!call.voiceOn)} aria-pressed={call.voiceOn} title="Lire les réponses à voix haute">
              {call.voiceOn ? <Volume2 size={16} /> : <VolumeX size={16} />} Voix
            </button>
            <label className={`at-toggle at-sens ${call.mic ? "on" : ""}`} title="Sensibilité d'écoute : « calme » ignore les bruits ambiants et les phrases de moins d'une seconde">
              Écoute
              <select value={call.sens} onChange={(e) => call.setSens(e.target.value as "calme" | "normal" | "actif")} disabled={!call.speechSupported}>
                <option value="calme">Calme</option>
                <option value="normal">Normal</option>
                <option value="actif">Actif</option>
              </select>
            </label>
          </div>

          {call.speechSupported && (
            <div className="at-barge">
              <Switch checked={call.barge} onChange={call.setBarge}>
                Interrompre l'agent quand je parle
              </Switch>
              <small>L'agent se tait dès que vous reprenez la parole.</small>
            </div>
          )}

          {!call.speechSupported && <p className="at-warn">Ce navigateur ne gère pas la reconnaissance vocale : utilisez le clavier à droite (le micro et les interruptions sont désactivés).</p>}

          {call.interim && (
            <p className="at-interim" aria-live="polite">
              « {call.interim} »
            </p>
          )}

          {call.handoff && (
            <div className="at-handoff">
              <Handshake size={18} />
              <div>
                <b>Passage à un humain</b>
                <span>
                  {call.handoff.number ? `Vers ${call.handoff.number}` : "Aucun numéro configuré"}
                  {call.handoff.reason ? ` · ${call.handoff.reason}` : ""}
                </span>
                {call.handoff.context && <small>{call.handoff.context}</small>}
              </div>
            </div>
          )}

          <p className="at-note">
            <Sparkles size={14} /> Cet appel d'atelier est enregistré dans le journal, comme un vrai appel : vous le retrouverez avec sa transcription et son résumé.
          </p>
        </section>

        {/* ------------------------------------------------------- transcript */}
        <section className="card at-live">
          <header className="at-live-h">
            <div>
              <h2>Transcription en direct</h2>
              <p>{call.msgs.length} message{call.msgs.length > 1 ? "s" : ""} · sources et garde-fous visibles</p>
            </div>
            {call.msgs.some((m) => m.flag) && <Badge tone="warn">{call.msgs.filter((m) => m.flag).length} alerte{call.msgs.filter((m) => m.flag).length > 1 ? "s" : ""}</Badge>}
          </header>

          <div className="at-stream" aria-live="polite">
            {call.msgs.length === 0 && !call.thinking && (
              <div className="at-blank">
                <Jako mood="listening" size={120} />
                <p className="at-blank-t">L'atelier est prêt — aucun échange pour l'instant.</p>
                <ol>
                  <li>Démarrez l'appel à gauche.</li>
                  <li>Posez une question : les questions de recette sont prêtes ci-dessous.</li>
                  <li>Sous chaque réponse de l'agent, retrouvez la source citée et la latence.</li>
                </ol>
              </div>
            )}
            {call.msgs.map((m) => (
              <div key={m.id} className={`msg ${m.role}`}>
                <span className="msg-role">{m.role === "agent" ? "Jako · agent" : "Client"}</span>
                <div className="bubble">{m.role === "agent" && m.id === lastId ? <StreamText text={m.text} active /> : m.text}</div>
                {m.role === "agent" && (m.sources?.length || m.flag || m.interrupted || (m.mode && m.mode !== "offline" && m.latency)) && (
                  <div className="at-meta">
                    <Citations sources={m.sources} />
                    {m.flag && <FlagChip flag={m.flag} />}
                    {m.interrupted && <span className="badge badge-warn">Interrompu</span>}
                    {m.mode && m.mode !== "offline" && m.latency ? <span className="at-lat" title="Temps de réponse du moteur">{m.latency} ms</span> : null}
                  </div>
                )}
              </div>
            ))}
            {call.thinking && (
              <div className="msg agent">
                <span className="msg-role">Jako · agent</span>
                <ThinkingShimmer />
              </div>
            )}
            <div ref={endRef} />
          </div>

          <div className="at-quick">
            <span className="at-quick-l">Questions de recette</span>
            <div className="at-quick-c">
              {QUICK.map((q) => (
                <button key={q} className="at-q" onClick={() => call.sendText(q)} disabled={!live} title={live ? "Envoyer cette question" : "Démarrez l'appel d'abord"}>
                  {q}
                </button>
              ))}
            </div>
          </div>

          <form className="at-input" onSubmit={submit}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={live ? "Écrivez ce que dirait le client…" : "Démarrez l'appel pour écrire"} disabled={!live} aria-label="Votre message" />
            <button className="btn btn-primary" type="submit" disabled={!live || !text.trim()}>
              Envoyer <ArrowRight size={16} />
            </button>
          </form>
        </section>

        {/* ---------------------------------------------------------- summary */}
        {call.summary && (
          <section className="card at-summary">
            <header className="at-live-h">
              <div>
                <h2>Résumé de l'appel</h2>
                <p>Généré à la fin de l'appel, comme dans le journal.</p>
              </div>
              <Badge tone={OUTCOMES[call.summary.outcome].tone}>{OUTCOMES[call.summary.outcome].label}</Badge>
            </header>

            <p className="at-sum-text">{call.summary.summary.resume}</p>

            <dl className="at-sum-grid">
              <div>
                <dt>Motif</dt>
                <dd>{MOTIVES[call.summary.motive] ?? call.summary.motive}</dd>
              </div>
              <div>
                <dt>Urgence</dt>
                <dd>{call.summary.urgency === "haute" ? "Haute" : call.summary.urgency === "basse" ? "Basse" : "Normale"}</dd>
              </div>
              <div>
                <dt>Suite à donner</dt>
                <dd>{call.summary.summary.action === "rappel_conseiller" ? "Rappeler le client" : call.summary.summary.action === "transfert_humain" ? "Transféré à un conseiller" : "Aucune"}</dd>
              </div>
              <div>
                <dt>Appelant</dt>
                <dd>{call.summary.caller_name || "Non identifié"}</dd>
              </div>
              <div>
                <dt>Téléphone</dt>
                <dd>{call.summary.caller_phone || "Non laissé"}</dd>
              </div>
              <div>
                <dt>Durée</dt>
                <dd>{dur(call.summary.duration_s)}</dd>
              </div>
            </dl>

            <div className="at-sum-acts">
              <Link className="btn btn-soft" to={`/app/appels?open=${call.summary.id}`}>
                Ouvrir dans le journal
              </Link>
              <button
                className="btn btn-outline"
                onClick={async () => {
                  if (await copyText(call.summary!.summary.resume)) toast("ok", "Résumé copié.");
                  else toast("err", "Copie impossible dans ce navigateur.");
                }}
              >
                Copier le résumé
              </button>
            </div>
          </section>
        )}
      </div>
    </>
  );
}
