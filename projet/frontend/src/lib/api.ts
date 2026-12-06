import type { Session } from "./types";

const KEY = "voxcore.session";
export const getStored = (): Session | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "null");
  } catch {
    return null;
  }
};
export const store = (s: Session | null) => (s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY));

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

function detail(d: unknown): string {
  if (typeof d === "string") return d;
  if (Array.isArray(d) && d[0]?.msg) return String(d[0].msg);
  return "Une erreur est survenue";
}

/** Typed fetch wrapper. Paths are relative to /api. Pass `form` for multipart uploads. */
export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; form?: FormData; auth?: boolean } = {}): Promise<T> {
  const token = opts.auth === false ? undefined : getStored()?.token;
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method: opts.method ?? (opts.body !== undefined || opts.form ? "POST" : "GET"), headers, body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined) });
  } catch {
    throw new ApiError(0, "Serveur injoignable. Vérifiez votre connexion.");
  }
  if (res.status === 401 && token) onUnauthorized();
  if (!res.ok) {
    let msg = "Une erreur est survenue";
    try {
      msg = detail((await res.json()).detail);
    } catch {
      /* non-JSON body */
    }
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

/** En prod (Vercel), le proxy HTTP ne relaie pas les WebSocket : on vise l'API directement. */
const wsBase = () => (import.meta.env.VITE_WS_BASE || `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`).replace(/\/$/, "");
export const wsStudioUrl = (token: string) => `${wsBase()}/ws/call?token=${encodeURIComponent(token)}`;
export const wsPublicUrl = (slug: string) => `${wsBase()}/ws/public/${encodeURIComponent(slug)}`;
/** Absolute shareable URL of a call link. */
export const linkUrl = (path: string) => `${location.origin}${path}`;

/* ------------------------------------------------ server voice (RodiumAi STT/TTS) */
import type { VoiceCaps } from "./types";

let healthP: Promise<{ voice: VoiceCaps } | null> | null = null;
/** /api/health once per page load: tells whether the RodiumAi voice endpoints are wired. */
export function voiceCaps(): Promise<{ voice: VoiceCaps } | null> {
  if (!healthP) healthP = api<{ voice: VoiceCaps }>("/health", { auth: false }).catch(() => null);
  return healthP;
}

/** Transcribe an audio blob through the voice provider. Throws if unavailable. Includes the provider's confidence score. */
export async function sttBlob(blob: Blob, publicSlug?: string): Promise<{ text: string; confidence: number | null }> {
  const form = new FormData();
  form.append("file", blob, "audio.webm");
  if (publicSlug) {
    const res = await fetch(`/api/public/voice/${encodeURIComponent(publicSlug)}/stt`, { method: "POST", body: form });
    if (!res.ok) throw new ApiError(res.status, "STT indisponible");
    return (await res.json()) as { text: string; confidence: number | null };
  }
  return await api<{ text: string; confidence: number | null }>("/voice/stt", { method: "POST", form });
}

/** Synthesize text through RodiumAi (/v1/audio/speech). Returns null when unavailable (caller falls back to Web Speech). */
export async function ttsBlob(text: string, publicSlug?: string, voice?: string): Promise<Blob | null> {
  try {
    const init: RequestInit = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, voice: voice || undefined }) };
    if (!publicSlug) {
      const token = getStored()?.token;
      if (token) (init.headers as Record<string, string>).Authorization = `Bearer ${token}`;
    }
    const res = await fetch(`/api${publicSlug ? `/public/voice/${encodeURIComponent(publicSlug)}` : "/voice"}/tts`, init);
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

/* ------------------------------------------------ content suggestions + webhooks */
export const getSuggestions = () => api<{ suggestions: { question: string; count: number }[] }>("/memory/suggestions");
export const createSuggestionDraft = (question: string) => api<{ document: { id: string; filename: string; status: string } }>("/memory/suggestions/draft", { method: "POST", body: { question } });
export const listWebhooks = () => api<{ items: { id: string; event: string; status: string; attempts: number; error: string; created_at: string }[] }>("/webhooks");
