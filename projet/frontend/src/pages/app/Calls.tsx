import { CalendarClock, Check, Copy, Download, Filter, Moon, Search, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../lib/api";
import { csv, dayLabel, downloadIcs, dur, fullDate, gcalUrl, hhmm, MOTIVES, num, OUTCOMES } from "../../lib/format";
import type { Call, CallLink } from "../../lib/types";
import { Badge, Empty, PageHead, Spinner, useAsync, useToast } from "../../ui";
import Jako from "../../ui/Jako";
import { ErrState, FlagChip, JsonView, SourceChips, copyText } from "./_shared";
import "./calls.css";

const PILLS = [
  { key: "", label: "Tous" },
  { key: "lead_qualifie", label: "Leads" },
  { key: "a_rappeler", label: "À rappeler" },
  { key: "transfere", label: "Transférés" },
  { key: "resolu", label: "Résolus" },
];

const channel = (c: Call) => c.link_label || (c.source === "simulator" ? "Atelier" : c.source === "demo" ? "Démo" : "Lien supprimé");

export default function Calls() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [outcome, setOutcome] = useState("");
  const [link, setLink] = useState("");
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDq(q.trim()), 320);
    return () => clearTimeout(t);
  }, [q]);

  const links = useAsync(() => api<CallLink[]>("/links"), []);
  const list = useAsync(
    () => api<{ total: number; items: Call[] }>(`/calls?limit=200${outcome ? `&outcome=${outcome}` : ""}${link ? `&link=${link}` : ""}${dq ? `&q=${encodeURIComponent(dq)}` : ""}`),
    [outcome, link, dq],
  );

  const openId = params.get("open");
  const [detail, setDetail] = useState<Call | null>(null);
  const [detailErr, setDetailErr] = useState("");
  const [detailLoading, setDetailLoading] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, setBusy] = useState(false);

  function loadDetail(id: string) {
    setDetailLoading(true);
    setDetailErr("");
    api<Call>(`/calls/${id}`)
      .then(setDetail)
      .catch((e) => setDetailErr((e as Error).message))
      .finally(() => setDetailLoading(false));
  }

  useEffect(() => {
    if (!openId) {
      setDetail(null);
      setConfirmDel(false);
      return;
    }
    loadDetail(openId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  function openRow(id: string) {
    const p = new URLSearchParams(params);
    p.set("open", id);
    setParams(p, { replace: true });
  }
  function closeDrawer() {
    const p = new URLSearchParams(params);
    p.delete("open");
    setParams(p, { replace: true });
    setDetail(null);
    setConfirmDel(false);
  }
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && closeDrawer();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const filtered = !!(outcome || link || dq);

  function exportLeads() {
    const leads = items.filter((c) => c.outcome === "lead_qualifie");
    if (!leads.length) {
      toast("err", "Aucun lead à exporter avec ces filtres.");
      return;
    }
    const blob = new Blob([csv(leads)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `voxcore-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast("ok", `${leads.length} lead${leads.length > 1 ? "s" : ""} exporté${leads.length > 1 ? "s" : ""} en CSV.`);
  }

  async function patchCallback(id: string) {
    setBusy(true);
    try {
      const c = await api<Call>(`/calls/${id}`, { method: "PATCH", body: { callback_done: true } });
      setDetail((d) => (d && d.id === id ? { ...d, callback_done: c.callback_done } : d));
      toast("ok", "Rappel enregistré.");
      await list.reload(true);
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function removeCall(id: string) {
    setBusy(true);
    try {
      await api(`/calls/${id}`, { method: "DELETE" });
      toast("ok", "Appel supprimé du journal.");
      closeDrawer();
      await list.reload(true);
    } catch (e) {
      toast("err", (e as Error).message);
      setBusy(false);
    }
  }

  const head = (
    <PageHead
      title="Journal des appels"
      sub={
        <>
          Chaque appel laisse une trace : qui, pourquoi, ce qui a été dit, et la source de chaque réponse.
          {list.data && <> {num(total)} appel{total > 1 ? "s" : ""}{filtered ? " correspondant aux filtres" : ""}.</>}
        </>
      }
      actions={
        <button className="btn btn-outline" onClick={exportLeads} title="Exporter les leads qualifiés affichés">
          <Download size={16} /> Exporter les leads
        </button>
      }
    />
  );

  return (
    <>
      {head}

      <div className="jr-filters">
        <div className="jr-pills" role="group" aria-label="Filtrer par issue">
          {PILLS.map((p) => (
            <button key={p.key} className={`jr-pill ${outcome === p.key ? "on" : ""}`} aria-pressed={outcome === p.key} onClick={() => setOutcome(p.key)}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="jr-filters-r">
          <label className="jr-select">
            <Filter size={15} aria-hidden />
            <select value={link} onChange={(e) => setLink(e.target.value)} aria-label="Filtrer par lien d'appel">
              <option value="">Tous les canaux</option>
              {(links.data ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <div className="jr-search">
            <Search size={15} aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, téléphone, motif…" aria-label="Rechercher un appel" />
            {q && (
              <button className="icon-btn" onClick={() => setQ("")} aria-label="Effacer la recherche">
                <X size={14} />
              </button>
            )}
          </div>
          {filtered && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setOutcome("");
                setLink("");
                setQ("");
              }}
            >
              Réinitialiser
            </button>
          )}
        </div>
      </div>

      {list.loading && !list.data && <Spinner label="Chargement du journal…" />}
      {list.error && !list.data && <ErrState msg={list.error} what="le journal des appels" onRetry={() => list.reload()} />}

      {list.data && items.length === 0 && (
        <div className="card">
          <Empty icon={<Jako mood={filtered ? "thinking" : "sleeping"} size={110} title="" />} title={filtered ? "Aucun appel ne correspond" : "Aucun appel pour l'instant"}>
            {filtered
              ? "Essayez un autre filtre, ou réinitialisez la recherche."
              : "Dès qu'un client parle à votre agent, l'appel apparaît ici avec sa transcription et son résumé. Vous pouvez aussi lancer un appel de test depuis l'atelier."}
          </Empty>
        </div>
      )}

      {items.length > 0 && (
        <div className="jr-table-wrap">
          <table className="jr-table">
            <thead>
              <tr>
                <th scope="col">Quand</th>
                <th scope="col">Appelant</th>
                <th scope="col">Motif</th>
                <th scope="col">Service</th>
                <th scope="col">Canal</th>
                <th scope="col">Durée</th>
                <th scope="col">Issue</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr
                  key={c.id}
                  tabIndex={0}
                  className={openId === c.id ? "on" : ""}
                  aria-label={`Ouvrir l'appel de ${c.caller_name || "un appelant inconnu"} du ${dayLabel(c.started_at)}`}
                  onClick={() => openRow(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openRow(c.id);
                    }
                  }}
                >
                  <td data-l="Quand">
                    <span className="jr-day">
                      {dayLabel(c.started_at)}
                      {c.off_hours && <Moon size={13} className="jr-moon" aria-label="hors horaires" />}
                    </span>
                    <span className="jr-time">{hhmm(c.started_at)}</span>
                  </td>
                  <td data-l="Appelant">
                    <b>{c.caller_name || "Inconnu"}</b>
                    <small>{c.caller_phone_masked || "aucun numéro"}</small>
                  </td>
                  <td data-l="Motif">{MOTIVES[c.motive] ?? c.motive}</td>
                  <td data-l="Service"><span className="jr-svc">{c.summary?.service_label || "—"}</span></td>
                  <td data-l="Canal">{channel(c)}</td>
                  <td data-l="Durée">{dur(c.duration_s)}</td>
                  <td data-l="Issue">
                    <Badge tone={OUTCOMES[c.outcome].tone}>{OUTCOMES[c.outcome].label}</Badge>
                    {c.summary?.action === "rappel_conseiller" && (c.callback_done ? <Badge tone="ok">rappel fait</Badge> : <Badge tone="warn">rappel à faire</Badge>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {total > items.length && <p className="jr-more">{num(total - items.length)} appels plus anciens ne sont pas affichés. Affinez les filtres pour les retrouver.</p>}
        </div>
      )}

      {/* ------------------------------------------------------------- drawer */}
      {openId && (
        <>
          <div className="scrim" onClick={closeDrawer} />
          <aside className="drawer jr-drawer" role="dialog" aria-modal="true" aria-label="Détail de l'appel">
            {detailLoading && !detail ? (
              <Spinner label="Chargement de l'appel…" />
            ) : detailErr && !detail ? (
              <div className="jr-drawer-pad">
                <ErrState msg={detailErr} what="cet appel" onRetry={() => loadDetail(openId)} />
              </div>
            ) : detail ? (
              <>
                <header className="jr-drawer-h">
                  <div className="jr-drawer-t">
                    <h2>{detail.caller_name || "Appelant inconnu"}</h2>
                    <p>
                      {fullDate(detail.started_at)} · {dur(detail.duration_s)} · {channel(detail)}
                    </p>
                    <div className="jr-drawer-badges">
                      <Badge tone={OUTCOMES[detail.outcome].tone}>{OUTCOMES[detail.outcome].label}</Badge>
                      {detail.off_hours && <Badge tone="warn">Hors horaires</Badge>}
                      {detail.callback_done && <Badge tone="ok">Rappel fait</Badge>}
                    </div>
                  </div>
                  <button className="icon-btn" onClick={closeDrawer} aria-label="Fermer le détail">
                    <X size={18} />
                  </button>
                </header>

                <div className="jr-drawer-b">
                  <p className="jr-sum">{detail.summary.resume}</p>

                  <dl className="jr-facts">
                    <div>
                      <dt>Motif</dt>
                      <dd>{MOTIVES[detail.motive] ?? detail.motive}</dd>
                    </div>
                    <div>
                      <dt>Urgence</dt>
                      <dd>{detail.urgency === "haute" ? "Haute" : detail.urgency === "basse" ? "Basse" : "Normale"}</dd>
                    </div>
                    <div>
                      <dt>Téléphone</dt>
                      <dd>{detail.caller_phone || "non laissé"}</dd>
                    </div>
                    <div>
                      <dt>E-mail</dt>
                      <dd>{detail.summary.email || "non laissé"}</dd>
                    </div>
                    {detail.summary.budget_evoque != null && (
                      <div>
                        <dt>Budget évoqué</dt>
                        <dd>{num(detail.summary.budget_evoque)} FCFA</dd>
                      </div>
                    )}
                    <div>
                      <dt>Suite à donner</dt>
                      <dd>{detail.summary.action === "rappel_conseiller" ? "Rappeler le client" : detail.summary.action === "transfert_humain" ? "Transféré" : "Aucune"}</dd>
                    </div>
                  </dl>

                  {(detail.handoff?.number || detail.handoff?.reason || detail.handoff?.context) && (
                    <div className="jr-handoff">
                      <b>Passage à un humain</b>
                      {detail.handoff.number && <span>Numéro appelé : {detail.handoff.number}</span>}
                      {detail.handoff.reason && <span>Raison : {detail.handoff.reason}</span>}
                      {detail.handoff.context && <p>{detail.handoff.context}</p>}
                    </div>
                  )}

                  {detail.summary?.rdv && (
                    <div className="jr-handoff">
                      <b>Créneau de rendez-vous proposé</b>
                      <span>{fullDate(detail.summary.rdv.start)} · {hhmm(detail.summary.rdv.start)} – {hhmm(detail.summary.rdv.end)}</span>
                      <span style={{ display: "flex", gap: 8, marginTop: 6 }}>
                        <a className="btn btn-soft btn-sm" href={gcalUrl(detail.summary.rdv)} target="_blank" rel="noreferrer">
                          <CalendarClock size={15} /> Google Calendar
                        </a>
                        <button className="btn btn-soft btn-sm" onClick={() => downloadIcs(detail.summary.rdv!)}>
                          <Download size={15} /> .ics
                        </button>
                      </span>
                    </div>
                  )}

                  {detail.summary?.callback_at && (
                    <p style={{ fontSize: 13, color: "var(--text-2)", margin: "10px 0 0" }}>
                      Rappel prévu le {fullDate(detail.summary.callback_at)} à {hhmm(detail.summary.callback_at)}
                      {new Date(detail.summary.callback_at) < new Date() && !detail.callback_done ? " (en retard)" : ""}
                    </p>
                  )}

                  {detail.summary?.questions_sans_reponse?.length > 0 && (
                    <div className="jr-q">
                      <h3>Questions restées sans réponse <span className="jr-q-hint">(à documenter dans la mémoire)</span></h3>
                      <ul>
                        {detail.summary.questions_sans_reponse.map((x, i) => (
                          <li key={i}>{x}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <JsonView data={detail.summary} label="Résumé structuré (JSON)" />

                  <div className="jr-transcript">
                    <h3>Transcription</h3>
                    {detail.transcript?.length ? (
                      detail.transcript.map((t, i) => (
                        <div key={i} className={`msg ${t.role}`}>
                          <div className="bubble">{t.text}</div>
                          {t.role === "agent" && (t.sources?.length || t.flag || (t.mode && t.mode !== "offline" && t.latency_ms)) && (
                            <div className="jr-meta">
                              <SourceChips sources={t.sources} />
                              {t.flag && <FlagChip flag={t.flag} />}
                              {t.mode && t.mode !== "offline" && t.latency_ms ? <span className="jr-lat">{t.latency_ms} ms</span> : null}
                            </div>
                          )}
                        </div>
                      ))
                    ) : (
                      <p className="muted">Aucun échange enregistré pour cet appel.</p>
                    )}
                  </div>
                </div>

                <footer className="jr-drawer-f">
                  {!detail.callback_done && (
                    <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => patchCallback(detail.id)}>
                      <Check size={15} /> Marquer comme rappelé
                    </button>
                  )}
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={async () => {
                      if (await copyText(detail.summary.resume)) toast("ok", "Résumé copié.");
                      else toast("err", "Copie impossible dans ce navigateur.");
                    }}
                  >
                    <Copy size={15} /> Copier le résumé
                  </button>
                  <span className="jr-drawer-f-r">
                    {confirmDel ? (
                      <>
                        <span className="jr-confirm">Supprimer cet appel ?</span>
                        <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => removeCall(detail.id)}>
                          Oui, supprimer
                        </button>
                        <button className="btn btn-ghost btn-sm" onClick={() => setConfirmDel(false)}>
                          Annuler
                        </button>
                      </>
                    ) : (
                      <button className="btn btn-ghost btn-sm jr-del" onClick={() => setConfirmDel(true)}>
                        <Trash2 size={15} /> Supprimer
                      </button>
                    )}
                  </span>
                </footer>
              </>
            ) : null}
          </aside>
        </>
      )}
    </>
  );
}
