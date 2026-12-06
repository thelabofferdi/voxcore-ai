import { ArrowDownRight, ArrowUpRight, CalendarClock, CheckCircle2, Link2, PhoneCall, Plus, Sparkles, Timer, Users } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dayLabel, dur, hhmm, MOTIVES, num, OUTCOMES, timeAgo } from "../../lib/format";
import type { Call, CallLink, Onboarding, Stats } from "../../lib/types";
import { Badge, PageHead, Segmented, Spinner, useAsync, useToast } from "../../ui";
import Jako, { orbMood } from "../../ui/Jako";
import AnimatedCounter from "../../ui/rare/AnimatedCounter";
import { ErrState, hourLabel, hoursRange, isOffHour } from "./_shared";
import "./dash.css";

const PERIODS = [
  { value: "7", label: "7 j" },
  { value: "30", label: "30 j" },
  { value: "90", label: "90 j" },
];

export default function Dashboard() {
  const { session } = useAuth();
  const tenant = session!.tenant;
  const [days, setDays] = useState(30);
  const stats = useAsync(() => api<Stats>(`/stats?days=${days}`), [days]);
  const ctx = useAsync(async () => {
    const [onboarding, links] = await Promise.all([api<Onboarding>("/onboarding"), api<CallLink[]>("/links")]);
    return { onboarding, links };
  }, []);

  const toast = useToast();
  const [handled, setHandled] = useState<string[]>([]);

  async function markCalled(c: Call) {
    setHandled((ids) => [...ids, c.id]);
    try {
      await api(`/calls/${c.id}`, { method: "PATCH", body: { callback_done: true } });
      toast("ok", `Rappel enregistré${c.caller_name ? ` pour ${c.caller_name}` : ""}.`);
      await stats.reload(true);
    } catch (e) {
      setHandled((ids) => ids.filter((i) => i !== c.id));
      toast("err", (e as Error).message);
    }
  }

  const s = stats.data;
  const links = ctx.data?.links ?? [];
  const activeLinks = links.filter((l) => l.status === "active");
  const onb = ctx.data?.onboarding;
  const onboarded = !!onb && onb.done >= onb.total;
  const lastCall = useMemo(() => links.filter((l) => l.last_call_at).sort((a, b) => (a.last_call_at! < b.last_call_at! ? 1 : -1))[0], [links]);
  const openCallbacks = (s?.open_callbacks ?? []).filter((c) => !handled.includes(c.id));

  const cta = onboarded ? { to: "/app/liens?new=1", label: "Créer un lien d'appel", icon: <Plus size={17} /> } : { to: "/app/demarrage", label: "Reprendre la prise en main", icon: <Sparkles size={17} /> };

  const head = (
    <PageHead
      title={`Bonjour, ${tenant.name}`}
      sub={
        <>
          Votre agent a pris <b>{s ? num(s.calls) : "…"}</b> appel{s && s.calls > 1 ? "s" : ""} ces {days} derniers jours. Voici ce qu'il faut en retenir.
        </>
      }
      actions={<>
        <Jako mood={s && s.calls > 0 ? "happy" : "idle"} size={54} />
        <Segmented label="Période analysée" value={String(days)} onChange={(v) => setDays(Number(v))} options={PERIODS} />
      </>}
    />
  );

  if (stats.loading && !s)
    return (
      <>
        {head}
        <div aria-busy="true">
          <Spinner label="Chargement des statistiques…" />
        </div>
      </>
    );
  if (stats.error && !s)
    return (
      <>
        {head}
        <ErrState msg={stats.error} what="vos statistiques" onRetry={() => stats.reload()} />
      </>
    );

  const calls = s?.calls ?? 0;
  const brandNew = calls === 0;

  return (
    <>
      {head}
      <div className="dash-grid">
        {/* ---------------------------------------------------------- hero */}
        <section className="dash-hero">
          <div className="dash-orb">
            <Jako mood={orbMood(activeLinks.length ? "idle" : "off")} size={104} />
          </div>
          <div className="dash-hero-t">
            <div className={`dash-status ${activeLinks.length ? "on" : "off"}`}>
              <i />
              {activeLinks.length ? "Votre agent est en ligne" : "Votre agent attend un lien"}
            </div>
            <p>
              {activeLinks.length ? (
                <>
                  {activeLinks.length === 1 ? "1 lien actif" : `${activeLinks.length} liens actifs`} · il répond à partir de vos documents, {hoursRange(tenant.open_hour, tenant.close_hour)}, et prend aussi les appels hors horaires.
                  {lastCall?.last_call_at && <> Dernier appel {timeAgo(lastCall.last_call_at)}.</>}
                </>
              ) : (
                <>Créez un lien d'appel et partagez-le sur WhatsApp : ceux qui l'ouvrent parlent à votre agent, même quand vous êtes en rendez-vous.</>
              )}
            </p>
            <div className="dash-hero-acts">
              <Link className="btn btn-aura" to={cta.to}>
                {cta.icon}
                {cta.label}
              </Link>
              <Link className="btn btn-outline" to="/app/atelier">
                Tester l'agent
              </Link>
            </div>
            <div className="dash-hero-facts">
              <span>
                <CalendarClock size={14} /> Ouvert {hoursRange(tenant.open_hour, tenant.close_hour)}
              </span>
              <span>
                <Link2 size={14} /> {links.length} lien{links.length > 1 ? "s" : ""} au total
              </span>
            </div>
          </div>
        </section>

        {brandNew ? (
          <section className="dash-tile dash-setup">
            <div className="dash-tile-h">
              <div>
                <h2>Quatre étapes et l'agent prend vos appels</h2>
                <p>Rien à installer : vos documents, un lien, et vous testez.</p>
              </div>
              <Badge tone="primary" dot={false}>
                {onb ? `${onb.done}/${onb.total} faites` : "à faire"}
              </Badge>
            </div>
            <ol className="dash-steps">
              {STEPS.map((st, i) => {
                const done = onb?.steps.find((x) => x.key === st.key)?.done;
                return (
                  <li key={st.key} className={done ? "done" : ""}>
                    <Link to={st.to}>
                      <span className="dash-step-n">{done ? <CheckCircle2 size={17} /> : i + 1}</span>
                      <span className="dash-step-t">
                        <b>{st.title}</b>
                        <small>{st.text}</small>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          </section>
        ) : (
          <>
            {/* -------------------------------------------------------- kpis */}
            <Kpi
              icon={<PhoneCall size={17} />}
              label="Appels pris"
              value={num(calls)}
              count={calls}
              viz={<Spark series={s!.series} />}
              sub={`${num(s!.total_minutes)} min au téléphone`}
              trend={s!.calls_trend_pct}
              base={`vs ${days} j précédents`}
              hint="Nombre d'appels traités par l'agent sur la période."
            />
            <Kpi
              icon={<Users size={17} />}
              label="Leads qualifiés"
              value={num(s!.leads)}
              count={s!.leads}
              viz={<Bar pct={calls ? (s!.leads / calls) * 100 : 0} />}
              sub={
                <>
                  <b>{num(calls ? Math.round((s!.leads / calls) * 100) : 0)} %</b> des appels deviennent des leads
                </>
              }
              sub2={s!.leads ? `dont ${num(s!.leads_off_hours)} hors horaires` : "aucun sur la période"}
              hint="Appelants qui ont donné leurs coordonnées et un besoin chiffré."
            />
            <Kpi
              icon={<CheckCircle2 size={17} />}
              label="Résolus sans rappel"
              value={`${num(s!.resolved_without_callback_pct)} %`}
              viz={<Bar pct={s!.resolved_without_callback_pct} />}
              sub={`${num(Math.round((calls * s!.resolved_without_callback_pct) / 100))} appels sur ${num(calls)}`}
              sub2="le client a sa réponse, rien à faire de votre côté"
              hint="Appels traités jusqu'au bout par l'agent."
            />
            <Kpi
              icon={<Timer size={17} />}
              label="Durée moyenne"
              value={dur(s!.avg_duration_s)}
              sub={`${num(s!.total_minutes)} min passées au téléphone`}
              sub2={`${num(s!.handoffs)} appel${s!.handoffs > 1 ? "s" : ""} passé${s!.handoffs > 1 ? "s" : ""} à un humain`}
              hint="Temps moyen passé au téléphone par appel."
            />

            {/* -------------------------------------------------- hours chart */}
            <section className="dash-tile dash-hours">
              <div className="dash-tile-h">
                <div>
                  <h2>Quand on vous appelle</h2>
                  <p>
                    Heures locales ({tenant.city}) · {days} derniers jours
                  </p>
                </div>
                <div className="dash-legend">
                  <span>
                    <i className="lg-open" /> Ouverture
                  </span>
                  <span>
                    <i className="lg-off" /> Hors horaires
                  </span>
                </div>
              </div>
              <HourChart byHour={s!.by_hour} open={tenant.open_hour} close={tenant.close_hour} />
              <p className="dash-take">
                <Takeaway s={s!} />
              </p>
            </section>

            {/* ---------------------------------------------------- callbacks */}
            <section className="dash-tile dash-cb">
              <div className="dash-tile-h">
                <div>
                  <h2>À rappeler</h2>
                  <p>{s!.to_callback > 0 ? `${num(s!.to_callback)} appel${s!.to_callback > 1 ? "s" : ""} en attente d'un humain${s!.unreachable > 0 ? ` · ${num(s!.unreachable)} sans coordonnées` : ""}` : "Rien en attente"}</p>
                </div>
                {s!.to_callback > 0 && <Badge tone="warn">{num(s!.to_callback)}</Badge>}
              </div>
              {openCallbacks.length === 0 ? (
                <div className="dash-none">
                  <CheckCircle2 size={18} />
                  <span>Tous vos rappels sont faits. Les prochains apparaîtront ici.</span>
                </div>
              ) : (
                <ul className="dash-cb-list">
                  {openCallbacks.map((c) => (
                    <li key={c.id}>
                      <div className="dash-cb-who">
                        <b>{c.caller_name || "Appelant inconnu"}</b>
                        <small>{c.caller_phone_masked || "sans numéro laissé"}</small>
                      </div>
                      <div className="dash-cb-mid">
                        <Badge tone={OUTCOMES[c.outcome].tone}>{OUTCOMES[c.outcome].label}</Badge>
                        <small>
                          {MOTIVES[c.motive] ?? c.motive} · {dayLabel(c.started_at)} {hhmm(c.started_at)}
                        </small>
                        {c.summary?.callback_at && (
                          <small className={new Date(c.summary.callback_at) < new Date() && !c.callback_done ? "dash-overdue" : ""}>
                            Rappel prévu {dayLabel(c.summary.callback_at)} {hhmm(c.summary.callback_at)}
                            {new Date(c.summary.callback_at) < new Date() && !c.callback_done ? " · en retard" : ""}
                          </small>
                        )}
                      </div>
                      <div className="dash-cb-acts">
                        <button className="btn btn-soft btn-sm" onClick={() => markCalled(c)}>
                          Marquer comme rappelé
                        </button>
                        <Link className="btn btn-ghost btn-sm" to={`/app/appels?open=${c.id}`}>
                          Ouvrir
                        </Link>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* ------------------------------------------------------ per day */}
            <section className="dash-tile dash-day">
              <div className="dash-tile-h">
                <div>
                  <h2>Appels par jour</h2>
                  <p>Total {num(calls)} sur la période</p>
                </div>
              </div>
              <DayBars series={s!.series} />
            </section>

            {/* ------------------------------------------------------ motives */}
            <section className="dash-tile dash-motives">
              <div className="dash-tile-h">
                <div>
                  <h2>Pourquoi on appelle</h2>
                  <p>
                    {s!.top_motive ? (
                      <>
                        Motif le plus fréquent : <b>{s!.top_motive}</b>
                      </>
                    ) : (
                      "Aucun motif identifié"
                    )}
                  </p>
                </div>
              </div>
              {s!.motives.length === 0 ? (
                <div className="dash-none">
                  <span>Les motifs apparaîtront après les premiers appels.</span>
                </div>
              ) : (
                <ul className="dash-motives-list">
                  {s!.motives.slice(0, 5).map((m) => (
                    <li key={m.key}>
                      <span className="dash-motive-l">{m.label}</span>
                      <span className="dash-motive-bar">
                        <i style={{ width: `${Math.max(6, (m.count / s!.motives[0].count) * 100)}%` }} />
                      </span>
                      <span className="dash-motive-n">{num(m.count)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* ------------------------------------------------------- links */}
            <section className="dash-tile dash-links">
              <div className="dash-tile-h">
                <div>
                  <h2>Appels par lien</h2>
                  <p>Où vos clients vous trouvent</p>
                </div>
                <Link className="dash-more" to="/app/liens">
                  Gérer
                </Link>
              </div>
              {links.length === 0 ? (
                <div className="dash-none">
                  <span>Aucun lien pour l'instant.</span>
                  <Link className="btn btn-soft btn-sm" to="/app/liens?new=1">
                    <Plus size={15} /> Créer un lien
                  </Link>
                </div>
              ) : (
                <ul className="dash-links-list">
                  {[...links]
                    .sort((a, b) => b.calls - a.calls)
                    .slice(0, 5)
                    .map((l) => (
                      <li key={l.id}>
                        <span className="dash-link-l">{l.label}</span>
                        <span className="dash-link-s">
                          {num(l.calls)} appel{l.calls > 1 ? "s" : ""}
                          {l.leads > 0 && (
                            <>
                              {" "}
                              · <b>{num(l.leads)} lead{l.leads > 1 ? "s" : ""}</b>
                            </>
                          )}
                        </span>
                      </li>
                    ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </>
  );
}

const STEPS: { key: "agent" | "memory" | "link" | "test"; title: string; text: string; to: string }[] = [
  { key: "agent", title: "Présenter votre agent", text: "Nom, ton, message d'accueil, numéro de transfert.", to: "/app/agent" },
  { key: "memory", title: "Donner vos documents", text: "Tarifs, FAQ, procédures : l'agent ne répond qu'avec eux.", to: "/app/memoire" },
  { key: "link", title: "Créer un lien d'appel", text: "Votre standard, à partager sur WhatsApp ou votre site.", to: "/app/liens?new=1" },
  { key: "test", title: "Tester l'agent", text: "Posez vos trois questions pièges dans l'atelier.", to: "/app/atelier" },
];

function Kpi({ icon, label, value, count, sub, sub2, viz, trend, base, hint }: { icon: ReactNode; label: string; value: string; count?: number; sub: ReactNode; sub2?: string; viz?: ReactNode; trend?: number | null; base?: string; hint?: string }) {
  const up = (trend ?? 0) >= 0;
  return (
    <section className="dash-kpi" title={hint}>
      <div className="dash-kpi-top">
        <span className="dash-kpi-ic">{icon}</span>
        <span className="dash-kpi-l">{label}</span>
        {trend !== null && trend !== undefined && (
          <span className={`dash-trend ${up ? "up" : "down"}`} title={base}>
            {up ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
            {up ? "+" : ""}
            {num(trend)} %
          </span>
        )}
      </div>
      <div className="dash-kpi-v">{count !== undefined ? <AnimatedCounter value={count} format={num} /> : value}</div>
      {viz}
      <div>
        <div className="dash-kpi-s">{sub}</div>
        {sub2 && <div className="dash-kpi-s">{sub2}</div>}
      </div>
      {trend !== null && trend !== undefined && <div className="dash-kpi-base">{base}</div>}
    </section>
  );
}

function Spark({ series }: { series: { date: string; calls: number }[] }) {
  const max = Math.max(1, ...series.map((d) => d.calls));
  const w = 100;
  const h = 30;
  const step = Math.max(1, series.length - 1);
  const pts = series.map((d, i) => `${((i / step) * w).toFixed(2)},${(h - 2 - (d.calls / max) * (h - 6)).toFixed(2)}`).join(" ");
  return (
    <svg className="dash-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`Appels par jour sur ${series.length} jours, maximum ${max} appels en une journée.`}>
      <polyline points={`0,${h} ${pts} ${w},${h}`} fill="var(--primary-soft)" stroke="none" />
      <polyline points={pts} fill="none" stroke="var(--primary)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function Bar({ pct }: { pct: number }) {
  const v = Math.max(2, Math.min(100, Math.round(pct)));
  return (
    <div className="dash-bar" role="img" aria-label={`${v} pour cent`}>
      <i style={{ width: `${v}%` }} />
    </div>
  );
}

function HourChart({ byHour, open, close }: { byHour: number[]; open: number; close: number }) {
  const max = Math.max(1, ...byHour);
  const total = byHour.reduce((a, b) => a + b, 0);
  return (
    <div className="dash-chart" role="img" aria-label={`Répartition de ${total} appels par heure locale, de 0 à 23 heures.`}>
      <div className="dash-hourbars">
        {byHour.map((v, h) => {
          const off = isOffHour(h, open, close);
          return (
            <div key={h} className={`dash-hour ${off ? "off" : ""} ${v === 0 ? "zero" : ""}`}>
              <span className="dash-hour-tip">
                {hourLabel(h)} · {num(v)} appel{v > 1 ? "s" : ""}
                {off ? " · hors horaires" : ""}
              </span>
              <span className="dash-hour-bar" style={{ height: `${(v / max) * 100}%` }} />
            </div>
          );
        })}
      </div>
      <div className="dash-hours-x" aria-hidden>
        {byHour.map((_, h) => (
          <span key={h}>{h % 6 === 0 ? hourLabel(h) : ""}</span>
        ))}
      </div>
    </div>
  );
}

function Takeaway({ s }: { s: Stats }) {
  if (!s.calls) return <>Aucun appel enregistré sur cette période.</>;
  const peak = s.by_hour.indexOf(Math.max(...s.by_hour));
  const offCalls = Math.round((s.calls * s.off_hours_pct) / 100);
  return (
    <>
      {s.off_hours_pct > 0 ? (
        <>
          <b>{num(s.off_hours_pct)} %</b> des appels arrivent hors horaires ({num(offCalls)} appels), week-ends compris : votre agent les a pris et vous les retrouvez ici.
        </>
      ) : (
        <>Tous les appels sont arrivés pendant vos horaires d'ouverture.</>
      )}{" "}
      Pic d'activité à <b>{hourLabel(peak)}</b> ({num(s.by_hour[peak])} appels).
    </>
  );
}

function DayBars({ series }: { series: { date: string; calls: number }[] }) {
  const max = Math.max(1, ...series.map((d) => d.calls));
  return (
    <div className="dash-days" role="img" aria-label={`Nombre d'appels par jour sur ${series.length} jours.`}>
      {series.map((d) => (
        <div key={d.date} className={`dash-day-bar ${d.calls === 0 ? "zero" : ""}`}>
          <span className="dash-day-tip">
            {dayLabel(`${d.date}T12:00:00Z`)} · {num(d.calls)} appel{d.calls > 1 ? "s" : ""}
          </span>
          <span className="dash-day-fill" style={{ height: `${(d.calls / max) * 100}%` }} />
        </div>
      ))}
    </div>
  );
}
