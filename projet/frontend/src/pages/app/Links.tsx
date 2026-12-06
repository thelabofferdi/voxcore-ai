import { Check, Copy, Download, Pause, Pencil, Play, Plus, Trash2, X } from "lucide-react";
// Icônes reicon (github.com/dqev/reicon) pour les canaux de partage et le QR.
import Link2 from "reicon-react/icons/Link";
import Whatsapp from "reicon-react/icons/Whatsapp";
import QrCode from "reicon-react/icons/Qr";
import Mail from "reicon-react/icons/Envelope";
import ExternalLink from "reicon-react/icons/ArrowUpRight";
const Send = Whatsapp;
import QRCode from "qrcode";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { api, linkUrl } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dayLabel, num, timeAgo } from "../../lib/format";
import type { Agent, CallLink } from "../../lib/types";
import { Badge, Empty, PageHead, Spinner, useAsync, useToast } from "../../ui";
import Jako from "../../ui/Jako";
import { ErrState, copyText } from "./_shared";
import "./links.css";

const STATUS: Record<CallLink["status"], { label: string; tone: "ok" | "warn" | "danger" | "neutral" }> = {
  active: { label: "Actif", tone: "ok" },
  paused: { label: "En pause", tone: "warn" },
  expired: { label: "Expiré", tone: "danger" },
  exhausted: { label: "Quota atteint", tone: "danger" },
};
const SUGGESTIONS = [
  { label: "Site web", icon: Link2, text: "Bouton « Appeler » de votre page contact." },
  { label: "Statut WhatsApp", icon: Whatsapp, text: "Le lien en légende de votre statut." },
  { label: "Carte de visite", icon: QrCode, text: "Le QR code imprimé au dos." },
];

export default function Links() {
  const { session } = useAuth();
  const tenant = session!.tenant;
  const [params, setParams] = useSearchParams();
  const links = useAsync(() => api<CallLink[]>("/links"), []);
  const agent = useAsync(() => api<Agent>("/agent"), []);
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [preset, setPreset] = useState("");
  const company = agent.data?.company_display || tenant.name;
  const agentName = agent.data?.agent_name || "votre agent";

  useEffect(() => {
    if (params.get("new") !== "1" || links.loading) return;
    setCreating(true);
    const p = new URLSearchParams(params);
    p.delete("new");
    setParams(p, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, links.loading]);

  const list = links.data ?? [];
  const totals = useMemo(() => list.reduce((a, l) => ({ calls: a.calls + l.calls, leads: a.leads + l.leads }), { calls: 0, leads: 0 }), [list]);

  function openCreate(label = "") {
    setPreset(label);
    setCreating(true);
  }

  const head = (
    <PageHead
      title="Liens d'appel"
      sub={
        <>
          Un lien = un standard. Partagez-le sur WhatsApp, votre site ou vos cartes de visite : ceux qui l'ouvrent parlent à {agentName}.
          {list.length > 0 && <> {num(totals.calls)} appels et {num(totals.leads)} leads sont arrivés par vos liens.</>}
        </>
      }
      actions={
        <button className="btn btn-aura" onClick={() => openCreate()}>
          <Plus size={17} /> Nouveau lien
        </button>
      }
    />
  );

  if (links.loading && !links.data)
    return (
      <>
        {head}
        <Spinner label="Chargement de vos liens…" />
      </>
    );
  if (links.error && !links.data)
    return (
      <>
        {head}
        <ErrState msg={links.error} what="vos liens d'appel" onRetry={() => links.reload()} />
      </>
    );

  return (
    <>
      {head}

      {/* ------------------------------------------------------------ intro */}
      <section className="lk-intro">
        <div className="lk-intro-t">
          <h2>Comment ça marche</h2>
          <p>
            VoxCore n'a pas de numéro de téléphone : chaque lien est un standard à part entière. Vous voyez dans le journal
            quel lien a amené quel appel, et vous pouvez mettre un lien en pause sans toucher aux autres.
          </p>
          <div className="lk-sugg">
            {SUGGESTIONS.map((s) => (
              <button key={s.label} className="lk-chip" onClick={() => openCreate(s.label)} title={s.text}>
                <s.icon size={15} />
                <span>
                  <b>{s.label}</b>
                  <small>{s.text}</small>
                </span>
              </button>
            ))}
          </div>
        </div>
        <PhonePeek company={company} agentName={agentName} label={list[0]?.label} />
      </section>

      {/* ------------------------------------------------------------ cards */}
      {list.length === 0 ? (
        <div className="card lk-empty-wrap">
          <Empty icon={<Link2 size={22} />} title="Aucun lien d'appel pour l'instant">
            Créez votre premier lien : il s'affiche avec un QR code, prêt à partager. Vous pourrez le mettre en pause ou le supprimer à tout moment.
          </Empty>
          <div className="lk-empty-act">
            <button className="btn btn-primary btn-lg" onClick={() => openCreate()}>
              <Plus size={17} /> Créer mon premier lien
            </button>
            <button className="btn btn-outline" onClick={() => openCreate("Site web")}>
              Pour mon site web
            </button>
          </div>
        </div>
      ) : (
        <div className="lk-grid">
          {list.map((l) => (
            <LinkCard key={l.id} link={l} company={company} agentName={agentName} onChanged={() => links.reload(true)} onDeleted={() => links.reload(true)} />
          ))}
        </div>
      )}

      {creating && (
        <CreateModal
          preset={preset}
          onClose={() => setCreating(false)}
          onCreated={async (l) => {
            setCreating(false);
            await links.reload(true);
            toast("ok", `Lien « ${l.label} » créé.`);
          }}
        />
      )}
    </>
  );
}

/* --------------------------------------------------------------- phone peek */
function PhonePeek({ company, agentName, label }: { company: string; agentName: string; label?: string }) {
  return (
    <div className="lk-peek" aria-hidden>
      <div className="lk-phone">
        <span className="lk-notch" />
        <div className="lk-phone-screen">
          <small className="lk-phone-cap">{label ? `Lien « ${label} »` : "Lien d'appel"}</small>
          <Jako mood="listening" size={84} />
          <b>{company}</b>
          <span className="lk-phone-agent">{agentName} vous répond</span>
          <span className="lk-phone-call">
            <span className="lk-phone-dot" /> En communication
          </span>
        </div>
      </div>
      <p className="lk-peek-cap">Ce que voit votre client quand il ouvre le lien.</p>
    </div>
  );
}

/* -------------------------------------------------------------------- card */
function LinkCard({ link, company, agentName, onChanged, onDeleted }: { link: CallLink; company: string; agentName: string; onChanged: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const url = linkUrl(link.path);
  const st = STATUS[link.status];
  const [qr, setQr] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(link.label);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(url, { margin: 1, width: 260, errorCorrectionLevel: "M" })
      .then((u) => alive && setQr(u))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [url]);

  async function copy() {
    if (await copyText(url)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      toast("ok", "Lien copié : collez-le où vous voulez.");
    } else {
      toast("err", "Copie impossible. Sélectionnez le lien à la main.");
    }
  }

  async function patch(body: { label?: string; active?: boolean }, ok: string) {
    setBusy(true);
    try {
      await api(`/links/${link.id}`, { method: "PATCH", body });
      toast("ok", ok);
      onChanged();
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api(`/links/${link.id}`, { method: "DELETE" });
      toast("ok", "Lien supprimé.");
      onDeleted();
    } catch (e) {
      toast("err", (e as Error).message);
      setBusy(false);
    }
  }

  const share = `Bonjour ! Vous pouvez joindre ${company} à tout moment avec ce lien : ${url} — ${agentName} vous répond, même en dehors des horaires.`;

  return (
    <article className={`lk-card ${link.status !== "active" ? "off" : ""}`}>
      <header className="lk-card-h">
        <div className="lk-label">
          {renaming ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const v = draft.trim();
                setRenaming(false);
                if (v && v !== link.label) patch({ label: v }, "Nom du lien modifié.");
              }}
            >
              <input autoFocus value={draft} maxLength={80} onChange={(e) => setDraft(e.target.value)} onBlur={() => setRenaming(false)} aria-label="Nom du lien" />
            </form>
          ) : (
            <button className="lk-label-b" onClick={() => { setDraft(link.label); setRenaming(true); }} title="Renommer">
              {link.label} <Pencil size={13} />
            </button>
          )}
          <Badge tone={st.tone}>{st.label}</Badge>
        </div>
        <div className="lk-card-h-r">
          <span className="lk-when">{link.last_call_at ? `Dernier appel ${timeAgo(link.last_call_at)}` : "Jamais utilisé"}</span>
        </div>
      </header>

      <div className="lk-body">
        <div className="lk-main">
          <div className="lk-url">
            <code>{url}</code>
            <button className="icon-btn" onClick={copy} aria-label="Copier le lien" title="Copier le lien">
              {copied ? <Check size={17} /> : <Copy size={17} />}
            </button>
          </div>

          <div className="lk-stats">
            <div>
              <b>{num(link.calls)}</b>
              <small>appel{link.calls > 1 ? "s" : ""}</small>
            </div>
            <div>
              <b>{num(link.leads)}</b>
              <small>lead{link.leads > 1 ? "s" : ""}</small>
            </div>
            <div>
              <b>{link.max_calls ? `${num(link.calls)}/${num(link.max_calls)}` : "∞"}</b>
              <small>appels max</small>
            </div>
            <div>
              <b>{link.expires_at ? dayLabel(link.expires_at) : "—"}</b>
              <small>expiration</small>
            </div>
          </div>

          <div className="lk-share">
            <a className="btn btn-soft btn-sm" href={`https://wa.me/?text=${encodeURIComponent(share)}`} target="_blank" rel="noreferrer">
              <Send size={15} /> WhatsApp
            </a>
            <a className="btn btn-outline btn-sm" href={`mailto:?subject=${encodeURIComponent(`Parler à ${company}`)}&body=${encodeURIComponent(share)}`}>
              <Mail size={15} /> E-mail
            </a>
            <a className="btn btn-outline btn-sm" href={url} target="_blank" rel="noreferrer">
              <ExternalLink size={15} /> Tester
            </a>
          </div>

          <div className="lk-actions">
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => patch({ active: link.status !== "active" }, link.status === "active" ? "Lien mis en pause." : "Lien réactivé.")}>
              {link.status === "active" ? <Pause size={15} /> : <Play size={15} />}
              {link.status === "active" ? "Mettre en pause" : "Réactiver"}
            </button>
            {confirming ? (
              <span className="lk-confirm">
                Supprimer ?
                <button className="btn btn-danger btn-sm" disabled={busy} onClick={remove}>
                  Oui, supprimer
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>
                  Annuler
                </button>
              </span>
            ) : (
              <button className="btn btn-ghost btn-sm lk-del" onClick={() => setConfirming(true)}>
                <Trash2 size={15} /> Supprimer
              </button>
            )}
          </div>
        </div>

        <div className="lk-qr">
          <div className="lk-qr-box">{qr ? <img src={qr} alt={`QR code du lien ${link.label}`} width={132} height={132} /> : <Spinner label="" />}</div>
          <a className="btn btn-outline btn-sm" href={qr || undefined} download={`voxcore-${link.label.replace(/[^\w-]+/g, "-").toLowerCase()}.png`} aria-disabled={!qr}>
            <Download size={15} /> Télécharger le QR
          </a>
          <small>À imprimer sur vos cartes de visite ou votre vitrine.</small>
        </div>
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------- modal */
function CreateModal({ preset, onClose, onCreated }: { preset: string; onClose: () => void; onCreated: (l: CallLink) => void }) {
  const [label, setLabel] = useState(preset);
  const [expires, setExpires] = useState("");
  const [maxCalls, setMaxCalls] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim()) {
      setErr("Donnez un nom à ce lien : il vous servira à reconnaître les appels dans le journal.");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const l = await api<CallLink>("/links", {
        method: "POST",
        body: { label: label.trim(), expires_in_days: expires ? Number(expires) : null, max_calls: maxCalls ? Number(maxCalls) : null },
      });
      onCreated(l);
    } catch (e2) {
      setErr((e2 as Error).message);
      setBusy(false);
    }
  }

  // Portail vers document.body : la sidebar (.rail) dépasserait sinon la modale (contexte d'empilement de .stage).
  return createPortal(
    <>
      <div className="scrim" onClick={onClose} />
      <div className="lk-modal" role="dialog" aria-modal="true" aria-label="Créer un lien d'appel">
        <header>
          <h2>Nouveau lien d'appel</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer">
            <X size={18} />
          </button>
        </header>
        <form onSubmit={submit}>
          <label className="field">
            Nom du lien
            <input autoFocus value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder="Site web, Statut WhatsApp, Carte de visite…" />
            <small>Visible seulement par vous : il nomme le canal dans le journal.</small>
          </label>
          <div className="row2">
            <label className="field">
              Expiration
              <select value={expires} onChange={(e) => setExpires(e.target.value)}>
                <option value="">Jamais</option>
                <option value="7">Dans 7 jours</option>
                <option value="30">Dans 30 jours</option>
                <option value="90">Dans 90 jours</option>
              </select>
              <small>Pratique pour une campagne datée.</small>
            </label>
            <label className="field">
              Nombre d'appels maximum
              <input type="number" min={1} max={100000} value={maxCalls} onChange={(e) => setMaxCalls(e.target.value)} placeholder="Illimité" />
              <small>Le lien se met en pause tout seul au quota.</small>
            </label>
          </div>
          {err && <div className="form-err">{err}</div>}
          <footer>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Annuler
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <Plus size={16} /> {busy ? "Création…" : "Créer le lien"}
            </button>
          </footer>
        </form>
      </div>
    </>,
    document.body,
  );
}
