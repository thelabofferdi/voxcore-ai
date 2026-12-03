import type { Call } from "./types";

const TZ = "Africa/Porto-Novo";
export const fcfa = (n: number) => new Intl.NumberFormat("fr-FR").format(n).replace(/\u202f/g, "\u00a0") + "\u00a0FCFA";
export const num = (n: number) => new Intl.NumberFormat("fr-FR").format(n).replace(/\u202f/g, "\u00a0");
export function dur(s: number) {
  if (s < 60) return `${s}\u00a0s`;
  return `${Math.floor(s / 60)}\u00a0min\u00a0${String(s % 60).padStart(2, "0")}`;
}
export const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const bytes = (n: number) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} Go` : n >= 1048576 ? `${(n / 1048576).toFixed(1).replace(".", ",")} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);
export const hhmm = (iso: string) => new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(new Date(iso));
export function dayLabel(iso: string) {
  const fmt = (x: Date) => new Intl.DateTimeFormat("fr-CA", { timeZone: TZ }).format(x);
  const diff = Math.round((new Date(fmt(new Date())).getTime() - new Date(fmt(new Date(iso))).getTime()) / 864e5);
  if (diff === 0) return "Aujourd'hui";
  if (diff === 1) return "Hier";
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: TZ }).format(new Date(iso));
}
export const fullDate = (iso: string) => new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(new Date(iso));
export const timeAgo = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return dayLabel(iso);
};

export const MOTIVES: Record<string, string> = {
  demande_devis: "Demande de devis", horaires: "Horaires d'ouverture", delais: "Délais", hors_perimetre: "Hors périmètre", reclamation: "Réclamation", transfert: "Demande d'un conseiller", renseignement: "Renseignement",
};
export const OUTCOMES: Record<Call["outcome"], { label: string; tone: "primary" | "ok" | "warn" | "info" | "neutral" }> = {
  lead_qualifie: { label: "Lead qualifié", tone: "primary" }, resolu: { label: "Résolu", tone: "ok" }, a_rappeler: { label: "À rappeler", tone: "warn" }, transfere: { label: "Transféré", tone: "info" },
};
export function csv(calls: Call[]) {
  const head = ["Date", "Canal", "Appelant", "Téléphone", "E-mail", "Motif", "Budget évoqué", "Urgence", "Suite", "Résumé"];
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = calls.map((c) => [c.started_at, c.link_label ?? c.source, c.caller_name, c.caller_phone, c.summary.email, MOTIVES[c.motive] ?? c.motive, c.summary.budget_evoque, c.urgency, OUTCOMES[c.outcome].label, c.summary.resume]);
  return "\ufeff" + [head, ...rows].map((r) => r.map(esc).join(";")).join("\n");
}
/** "1 extrait", "2 extraits" */
export const pl = (n: number, word: string, plural = word + "s") => `${num(n)} ${n > 1 ? plural : word}`;

/* ------------------------------------------------ rendez-vous (proposé en fin d'appel) */
export type Rdv = { title: string; start: string; end: string };
const gcal = (s: string) => new Date(s).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
export function gcalUrl(rdv: Rdv): string {
  const p = new URLSearchParams({ action: "TEMPLATE", text: rdv.title, dates: `${gcal(rdv.start)}/${gcal(rdv.end)}` });
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}
export function icsContent(rdv: Rdv): string {
  const stamp = (s: string) => gcal(s);
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//VoxCore AI//FR", "BEGIN:VEVENT",
    `UID:${stamp(rdv.start)}@voxcore.ai`, `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(rdv.start)}`, `DTEND:${stamp(rdv.end)}`, `SUMMARY:${rdv.title.replace(/[,;]/g, " ")}`,
    "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
}
export function downloadIcs(rdv: Rdv): void {
  const blob = new Blob([icsContent(rdv)], { type: "text/calendar" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "rdv.ics";
  a.click();
  URL.revokeObjectURL(a.href);
}
