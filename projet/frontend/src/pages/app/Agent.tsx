import { Check, FileText, Info, PhoneForwarded, Save, ShieldAlert, Volume2, VolumeX } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import type { Agent as AgentCfg, SystemInfo, Tenant } from "../../lib/types";
import { Badge, PageHead, Segmented, Spinner, useAsync, useToast } from "../../ui";
import Jako from "../../ui/Jako";
import { ErrState, hourLabel, hoursRange, isOffHour } from "./_shared";
import "./agent.css";

const VOICES: { value: string; label: string; hint: string }[] = [
  { value: "chaleureuse", label: "Chaleureuse", hint: "douce, rassurante" },
  { value: "dynamique", label: "Dynamique", hint: "énergique" },
  { value: "neutre", label: "Neutre", hint: "sobre, factuelle" },
];
const RATES: { value: string; label: string; hint: string }[] = [
  { value: "lent", label: "Lent", hint: "0,85×" },
  { value: "naturel", label: "Naturel", hint: "1×" },
  { value: "rapide", label: "Rapide", hint: "1,18×" },
];
const RATE_NUM: Record<string, number> = { lent: 0.85, naturel: 1, rapide: 1.18 };
const TONES: { value: string; label: string; hint: string; text: string }[] = [
  { value: "accueil", label: "Accueil", hint: "renseigne, prend le message", text: "Bonjour, vous êtes bien chez {société}. Que puis-je faire pour vous ?" },
  { value: "prospection", label: "Prospection", hint: "met en avant vos offres", text: "Bonjour, je peux vous parler de nos offres et prendre vos coordonnées pour un devis." },
  { value: "sav", label: "SAV", hint: "rassure, qualifie, transfère", text: "Bonjour, je vais vous aider à régler votre demande. Pouvez-vous m'en dire un peu plus ?" },
];
const RETENTIONS = [30, 60, 90, 180, 365];
const HOURS = Array.from({ length: 25 }, (_, i) => i);

type Form = Pick<AgentCfg, "agent_name" | "company_display" | "voice" | "rate" | "tone" | "greeting" | "handoff_number">;
type Settings = Pick<Tenant, "open_hour" | "close_hour" | "retention_days">;

export default function Agent() {
  const { session, updateTenant } = useAuth();
  const tenant = session!.tenant;
  const toast = useToast();
  const data = useAsync(async () => {
    const [agent, system] = await Promise.all([api<AgentCfg>("/agent"), api<SystemInfo>("/system")]);
    return { agent, system };
  }, []);

  const [form, setForm] = useState<Form | null>(null);
  const [hours, setHours] = useState<Settings | null>(null);
  const [webhook, setWebhook] = useState("");
  const [base, setBase] = useState<{ form: string; set: string; hook: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;

  useEffect(() => {
    if (!data.data || form) return;
    const a = data.data.agent;
    const f: Form = { agent_name: a.agent_name, company_display: a.company_display, voice: a.voice, rate: a.rate, tone: a.tone, greeting: a.greeting, handoff_number: a.handoff_number };
    const s: Settings = { open_hour: tenant.open_hour, close_hour: tenant.close_hour, retention_days: tenant.retention_days };
    const hook = data.data.system.webhook_url ?? "";
    setForm(f);
    setHours(s);
    setWebhook(hook);
    setBase({ form: JSON.stringify(f), set: JSON.stringify(s), hook });
  }, [data.data, form, tenant]);

  const dirty = !!form && !!hours && !!base && (JSON.stringify(form) !== base.form || JSON.stringify(hours) !== base.set || webhook !== base.hook);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const spoken = form ? (form.greeting.trim() || data.data?.agent.default_greeting || "") : "";
  const tone = useMemo(() => TONES.find((t) => t.value === form?.tone) ?? TONES[0], [form?.tone]);

  function stopSpeak() {
    synth?.cancel();
    setSpeaking(false);
  }

  function preview() {
    if (!synth || !spoken) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(spoken);
    u.lang = "fr-FR";
    u.rate = RATE_NUM[form?.rate ?? "naturel"] ?? 1;
    const v = (synth.getVoices() ?? []).find((x) => x.lang.toLowerCase().startsWith("fr"));
    if (v) u.voice = v;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(u);
  }

  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  async function save() {
    if (!form || !hours) return;
    setErr("");
    if (!form.agent_name.trim() || !form.company_display.trim()) {
      setErr("Le nom de l'agent et le nom affiché de l'entreprise sont obligatoires.");
      return;
    }
    if (form.handoff_number && !/^[+\d\s().-]*$/.test(form.handoff_number)) {
      setErr("Le numéro de transfert ne peut contenir que des chiffres, des espaces, + ( ) . -");
      return;
    }
    if (hours.close_hour <= hours.open_hour) {
      setErr("L'heure de fermeture doit suivre l'heure d'ouverture.");
      return;
    }
    setSaving(true);
    try {
      const payload: Form = { ...form, greeting: form.greeting.trim() || data.data!.agent.default_greeting };
      const saved = await api<AgentCfg>("/agent", { method: "PUT", body: payload });
      const t = await api<Tenant>("/settings", { method: "PUT", body: { ...hours, webhook_url: webhook } });
      updateTenant({ open_hour: t.open_hour, close_hour: t.close_hour, retention_days: t.retention_days });
      const f: Form = { ...payload, greeting: saved.greeting };
      setForm(f);
      setBase({ form: JSON.stringify(f), set: JSON.stringify(hours), hook: webhook });
      toast("ok", "Réglages de l'agent enregistrés.");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const head = (
    <PageHead
      title="Votre agent"
      sub="Ce qu'il dit, comment il le dit, et jusqu'où il va avant de passer la main."
      actions={
        <>
          {dirty && <Badge tone="warn">Modifications non enregistrées</Badge>}
          <button className="btn btn-primary" onClick={save} disabled={!dirty || saving}>
            {dirty ? <Save size={16} /> : <Check size={16} />}
            {dirty ? "Enregistrer" : "À jour"}
          </button>
        </>
      }
    />
  );

  if (data.loading && !form)
    return (
      <>
        {head}
        <Spinner label="Chargement de la configuration…" />
      </>
    );
  if (data.error && !form)
    return (
      <>
        {head}
        <ErrState msg={data.error} what="la configuration de l'agent" onRetry={() => data.reload()} />
      </>
    );
  if (!form || !hours) return <>{head}</>;

  const up = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  const ups = <K extends keyof Settings>(k: K, v: Settings[K]) => setHours({ ...hours, [k]: v });

  return (
    <>
      {head}
      {err && <div className="form-err ag-err" role="alert">{err}</div>}

      <div className="ag-cols">
        <div className="ag-form">
          {/* ---------------------------------------------------- identité */}
          <section className="card ag-sec">
            <div className="ag-sec-h">
              <h2>Identité</h2>
              <p>Ce que l'appelant entend en décrochant.</p>
            </div>
            <div className="row2">
              <label className="field">
                Nom de l'agent
                <input value={form.agent_name} maxLength={60} onChange={(e) => up("agent_name", e.target.value)} placeholder="Clara" />
                <small>Un prénom humain : « Clara », « Yao »…</small>
              </label>
              <label className="field">
                Nom affiché de l'entreprise
                <input value={form.company_display} maxLength={120} onChange={(e) => up("company_display", e.target.value)} placeholder={tenant.name} />
                <small>Prononcé dans le message d'accueil.</small>
              </label>
            </div>
          </section>

          {/* -------------------------------------------------------- voix */}
          <section className="card ag-sec">
            <div className="ag-sec-h">
              <h2>Voix</h2>
              <p>Le timbre et le rythme. Écoutez le résultat dans l'aperçu.</p>
            </div>
            <div className="field ag-field">
              Timbre
              <Segmented label="Timbre de la voix" value={form.voice} onChange={(v) => up("voice", v)} options={VOICES} />
            </div>
            <div className="field ag-field">
              Débit
              <Segmented label="Débit de la voix" value={form.rate} onChange={(v) => up("rate", v)} options={RATES} />
            </div>
          </section>

          {/* --------------------------------------------------------- ton */}
          <section className="card ag-sec">
            <div className="ag-sec-h">
              <h2>Ton</h2>
              <p>La façon de mener l'échange.</p>
            </div>
            <Segmented label="Ton de l'agent" value={form.tone} onChange={(v) => up("tone", v)} options={TONES} />
            <div className="ag-tone-prev">
              <span className="ag-tone-lbl">{tone.label}</span>
              <p>{tone.hint}. Exemple de réponse dans ce ton :</p>
              <div className="msg agent">
                <div className="bubble">«&nbsp;{tone.text.replace("{société}", form.company_display || tenant.name)}&nbsp;»</div>
              </div>
            </div>
          </section>

          {/* --------------------------------------------------- accueil */}
          <section className="card ag-sec">
            <div className="ag-sec-h">
              <h2>Message d'accueil</h2>
              <p>La première phrase, dite à chaque appel. Laissez vide pour utiliser le message par défaut.</p>
            </div>
            <label className="field">
              <textarea rows={3} maxLength={600} value={form.greeting} onChange={(e) => up("greeting", e.target.value)} placeholder={data.data!.agent.default_greeting} />
              <small className="ag-count">{form.greeting.length} / 600 caractères</small>
            </label>
            <div className="ag-inline">
              <button className="btn btn-soft btn-sm" onClick={() => up("greeting", data.data!.agent.default_greeting)}>
                Utiliser le message par défaut
              </button>
              {form.greeting && (
                <button className="btn btn-ghost btn-sm" onClick={() => up("greeting", "")}>
                  Vider
                </button>
              )}
            </div>
            <div className="ag-said">
              <Info size={15} />
              <span>
                Sera dit : <b>«&nbsp;{spoken}&nbsp;»</b>
              </span>
            </div>
          </section>

          {/* --------------------------------------------------- transfert */}
          <section className="card ag-sec">
            <div className="ag-sec-h">
              <h2>Passage à un humain</h2>
              <p>Litige, demande d'un conseiller, ou réponse absente de vos documents.</p>
            </div>
            <label className="field">
              Numéro de transfert
              <input type="tel" value={form.handoff_number} maxLength={40} onChange={(e) => up("handoff_number", e.target.value)} placeholder="+229 01 21 30 00 00" />
              <small>Sans numéro, l'appel devient un rappel prioritaire dans le journal.</small>
            </label>
            <div className="ag-note">
              <PhoneForwarded size={15} />
              <span>{form.handoff_number.trim() ? <>L'appelant est basculé vers <b>{form.handoff_number.trim()}</b> avec le contexte de la conversation.</> : "Aucun numéro configuré : l'agent propose un rappel et vous prévient dans le journal."}</span>
            </div>
          </section>

          {/* --------------------------------------------------- horaires */}
          <section className="card ag-sec">
            <div className="ag-sec-h">
              <h2>Horaires &amp; conservation</h2>
              <p>Ce qui compte comme « hors horaires » et combien de temps les appels sont gardés.</p>
            </div>
            <div className="row3">
              <label className="field">
                Ouverture
                <select value={hours.open_hour} onChange={(e) => ups("open_hour", Number(e.target.value))}>
                  {HOURS.slice(0, 24).map((h) => (
                    <option key={h} value={h}>
                      {hourLabel(h)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Fermeture
                <select value={hours.close_hour} onChange={(e) => ups("close_hour", Number(e.target.value))}>
                  {HOURS.slice(1).map((h) => (
                    <option key={h} value={h}>
                      {hourLabel(h)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Conservation
                <select value={hours.retention_days} onChange={(e) => ups("retention_days", Number(e.target.value))}>
                  {RETENTIONS.map((d) => (
                    <option key={d} value={d}>
                      {d} jours
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="ag-note">
              <ShieldAlert size={15} />
              <span>
                Les appels de {hoursRange(hours.open_hour, hours.close_hour)} sont comptés comme « ouverture » ; le reste, week-ends compris, comme « hors horaires ».
                {isOffHour(12, hours.open_hour, hours.close_hour) && <b> Vérifiez ces horaires : ils excluent le milieu de journée.</b>}
                {" "}Les transcriptions plus vieilles que {hours.retention_days} jours sont supprimées automatiquement.
              </span>
            </div>
          </section>

          {/* --------------------------------------------------- webhook */}
          <section className="card ag-sec">
            <div className="ag-sec-h">
              <h2>Webhook sortant</h2>
              <p>Chaque événement d'appel est envoyé en JSON (POST) à cette URL : CRM, Google Sheets, WhatsApp via Zapier…</p>
            </div>
            <label className="field">
              URL du webhook
              <input value={webhook} onChange={(e) => setWebhook(e.target.value)} placeholder="https://…" maxLength={500} />
            </label>
            <div className="ag-note">
              <Info size={15} />
              <span>Événements : <code>call.ended</code>, <code>lead.created</code>, <code>callback.due</code> (rappel en retard). Laissez vide pour désactiver. Les livraisons sont journalisées côté serveur.</span>
            </div>
          </section>

          <div className="ag-actions">
            <button className="btn btn-primary btn-lg" onClick={save} disabled={!dirty || saving}>
              <Save size={17} /> {saving ? "Enregistrement…" : "Enregistrer les réglages"}
            </button>
            {dirty && <span className="muted">Vous avez des modifications non enregistrées.</span>}
          </div>
        </div>

        {/* ------------------------------------------------------- aperçu */}
        <aside className="ag-side" aria-label="Aperçu de l'agent">
          <div className="card-glass ag-preview">
            <Jako mood={speaking ? "speaking" : "idle"} size={96} />
            <div className="ag-preview-t">
              <b>{form.agent_name.trim() || "Votre agent"}</b>
              <small>{form.company_display.trim() || tenant.name}</small>
            </div>
            <div className="ag-chips">
              <Badge tone="primary" dot={false}>{tone.label}</Badge>
              <Badge tone="neutral" dot={false}>{VOICES.find((v) => v.value === form.voice)?.label ?? form.voice}</Badge>
              <Badge tone="neutral" dot={false}>{RATES.find((r) => r.value === form.rate)?.label ?? form.rate}</Badge>
            </div>
            <div className="msg agent ag-bubble">
              <div className="bubble">{spoken ? `« ${spoken} »` : "Message d'accueil vide."}</div>
            </div>
            <button className="btn btn-outline ag-listen" onClick={() => (speaking ? stopSpeak() : preview())} disabled={!synth || !spoken}>
              {speaking ? <VolumeX size={16} /> : <Volume2 size={16} />}
              {speaking ? "Arrêter" : "Écouter l'aperçu"}
            </button>
            <small className="ag-listen-h">{synth ? "La voix est celle de votre navigateur (mode démo)." : "Ce navigateur ne peut pas lire d'aperçu vocal."}</small>
          </div>

          <div className="card ag-guards">
            <h3>Garde-fous actifs</h3>
            <ul>
              <li>
                <FileText size={16} />
                <span>
                  <b>Répond uniquement à partir de vos documents.</b>
                  <small>Aucun chiffre inventé : chaque montant est vérifié contre un extrait.</small>
                </span>
              </li>
              <li>
                <ShieldAlert size={16} />
                <span>
                  <b>Refuse et programme un rappel.</b>
                  <small>Si la réponse n'est pas dans vos documents, l'agent le dit et prend les coordonnées.</small>
                </span>
              </li>
              <li>
                <PhoneForwarded size={16} />
                <span>
                  <b>Passe la main à un humain.</b>
                  <small>{form.handoff_number.trim() ? `Votre numéro ${form.handoff_number.trim()} s'affiche pour l'appelant, avec le contexte de l'échange.` : "Sans numéro : rappel prioritaire dans le journal."}</small>
                </span>
              </li>
            </ul>
          </div>

          <div className="card ag-sys">
            <div className="ag-sys-row">
              <span>Mode du moteur</span>
              <Badge tone={data.data!.system.ai_mode === "rodiumai" ? "ok" : "neutral"}>{data.data!.system.ai_mode === "rodiumai" ? "Modèles RodiumAi" : "Hors-ligne"}</Badge>
            </div>
            <div className="ag-sys-row">
              <span>Formats acceptés</span>
              <b>{data.data!.system.formats.length}</b>
            </div>
            <div className="ag-sys-row">
              <span>Voix (STT/TTS)</span>
              <Badge tone={data.data!.system.voice?.tts ? "ok" : "neutral"}>
                {data.data!.system.voice?.tts ? `RodiumAi ${data.data!.system.voice.models.tts}` : "Navigateur (Web Speech)"}
              </Badge>
            </div>
            <div className="ag-sys-row">
              <span>Recherche sémantique</span>
              <Badge tone={data.data!.system.ai_mode === "rodiumai" ? "ok" : "neutral"}>
                {data.data!.system.ai_mode === "rodiumai" ? `Embeddings ${data.data!.system.models.embed ?? ""}` : "BM25 seul"}
              </Badge>
            </div>
            <div className="ag-sys-row">
              <span>OCR des scans</span>
              <b>{data.data!.system.ocr.available ? "actif" : "indisponible"}</b>
            </div>
            <p className="ag-sys-note">Ces réglages se trouvent dans <Link to="/app/memoire">Mémoire</Link>.</p>
          </div>
        </aside>
      </div>

      {dirty && (
        <div className="ag-float">
          <span>Modifications non enregistrées</span>
          <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>
            <Save size={15} /> Enregistrer
          </button>
        </div>
      )}
    </>
  );
}
