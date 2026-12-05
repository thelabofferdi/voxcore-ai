import { ArrowRight, Cpu, Handshake, Mic, MicOff, PhoneCall, PhoneOff, Sparkles, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { clock, dur, MOTIVES, OUTCOMES } from "../../lib/format";
import type { SystemInfo } from "../../lib/types";
import { useCall } from "../../lib/useCall";
import { Badge, PageHead, Switch, useAsync, useToast } from "../../ui";
import Jako, { type JakoMood } from "../../ui/Jako";

const ORB_MOOD: Record<string, JakoMood> = { speaking: "speaking", thinking: "thinking", listening: "listening", idle: "idle", off: "sleeping" };
import { ErrState, FlagChip, JsonView, SourceChips, copyText } from "./_shared";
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
        actions={
          sys.data && (
            <Badge tone={sys.data.ai_mode === "demo" ? "neutral" : "ok"} dot={false}>
              <Cpu size={13} /> {sys.data.ai_mode === "demo" ? "Hors-ligne" : sys.data.ai_mode === "mistral" ? "Mistral" : "RodiumAi"}
            </Badge>
          )
        }
      />
      {sys.error && !sys.data && <ErrState msg={sys.error} what="l'état du moteur" onRetry={() => sys.reload()} />}

      <div className="at-cols">
        {/* ------------------------------------------------------- call panel */}
        <section className="card-glass at-panel">
          <div className="at-orb">
            <Jako mood={ORB_MOOD[call.orb] ?? "idle"} size={152} />
          </div>
          <div className="at-status" aria-live="polite">
            <span className={`at-status-t ${live ? "on" : ""}`}>{status}</span>
            <small>
              {call.phase === "idle" && "L'agent décroche et dit son message d'accueil."}
              {live && (call.mic ? "Micro actif : parlez normalement." : "Micro coupé : écrivez votre question à droite.")}
              {call.phase === "ended" && "Le résumé et la transcription sont enregistrés dans le journal."}
            </small>
          </div>

          {call.err && <div className="form-err at-err" role="alert">{call.err}</div>}

          <div className="at-controls">
            {call.phase === "idle" || call.phase === "ended" ? (
              <button className="btn btn-aura btn-lg" onClick={() => call.start({ callerName: "Test atelier" })}>
                <PhoneCall size={18} /> Démarrer l'appel
              </button>
            ) : (
              <button className="btn btn-danger btn-lg" onClick={call.hangUp}>
                <PhoneOff size={18} /> Raccrocher
              </button>
            )}
          </div>

          <div className="at-toggles">
            <button className={`at-toggle ${call.mic ? "on" : ""}`} onClick={call.toggleMic} disabled={!call.speechSupported} aria-pressed={call.mic} title={call.speechSupported ? "Activer ou couper le micro" : "Micro indisponible dans ce navigateur"}>
              {call.mic ? <Mic size={16} /> : <MicOff size={16} />} Micro
            </button>
            <button className={`at-toggle ${call.voiceOn ? "on" : ""}`} onClick={() => call.setVoiceOn(!call.voiceOn)} aria-pressed={call.voiceOn} title="Lire les réponses à voix haute">
              {call.voiceOn ? <Volume2 size={16} /> : <VolumeX size={16} />} Voix
            </button>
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
                <p>Aucun échange pour l'instant.</p>
                <ol>
                  <li>Démarrez l'appel à gauche.</li>
                  <li>Posez une question : les trois cas de recette sont prêts ci-dessous.</li>
                  <li>Vérifiez la source sous chaque réponse de l'agent.</li>
                </ol>
              </div>
            )}
            {call.msgs.map((m) => (
              <div key={m.id} className={`msg ${m.role}`}>
                <div className="bubble">{m.text}</div>
                {m.role === "agent" && (m.sources?.length || m.flag || m.interrupted || (m.mode && m.mode !== "offline" && m.latency)) && (
                  <div className="at-meta">
                    <SourceChips sources={m.sources} />
                    {m.flag && <FlagChip flag={m.flag} />}
                    {m.interrupted && <span className="badge badge-warn">Interrompu</span>}
                    {m.mode && m.mode !== "offline" && m.latency ? <span className="at-lat" title="Temps de réponse du moteur">{m.latency} ms</span> : null}
                  </div>
                )}
              </div>
            ))}
            {call.thinking && (
              <div className="msg agent">
                <div className="bubble typing">
                  <i />
                  <i />
                  <i />
                </div>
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

            <JsonView data={call.summary.summary} label="Données structurées" />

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
