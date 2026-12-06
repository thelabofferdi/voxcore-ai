export type Tenant = { id: string; name: string; city: string; plan: string; is_demo: boolean; open_hour: number; close_hour: number; retention_days: number };
export type Session = { token: string; tenant: Tenant; email: string };
export type Agent = { agent_name: string; company_display: string; voice: string; rate: string; tone: string; greeting: string; handoff_number: string; default_greeting: string };

export type StageStatus = "pending" | "running" | "done" | "skipped" | "failed";
export type Stage = { key: string; label: string; hint: string; status: StageStatus; ms: number; metrics: Record<string, string | number | boolean>; notes: string[] };
export type DocStatus = "queued" | "processing" | "indexed" | "failed";
export type Doc = {
  id: string; filename: string; title: string; kind: string; format: string; size_bytes: number; pages: number; paginated: boolean; page_label: string; chunk_count: number;
  language: string; status: DocStatus; error: string; tags: string[]; source_url: string; created_at: string; processed_at: string | null; has_image: boolean;
  progress: { done: number; total: number; current: string | null };
  stats: { ocr_pages?: number; ocr_words?: number; ocr_conf?: number | null; images?: number; tables?: number; facts?: number; words?: number; terms?: number; total_ms?: number; low_conf_chunks?: number; headings?: string[]; notes?: string[]; attachments?: string[] };
};
export type DocDetail = Doc & {
  pipeline: Stage[]; page_index: { page: number; chunks: number; ocr: boolean; tables: boolean; confidence: number | null }[]; facts_by_kind: Record<string, number>; image_token: string;
};
export type Region = { p: number; r: [number, number, number, number]; k: "text" | "ocr" | "table"; c: number };
export type Chunk = {
  id: string; document_id: string; document: string; page: number; position: number; heading: string; kind: "text" | "ocr" | "table"; text: string; words: number;
  confidence: number | null; enabled: boolean; edited: boolean; keywords: string[]; rects: { p: number; r: [number, number, number, number] }[]; facts?: { kind: string; value: string }[];
};
export type Fact = { id: string; kind: string; kind_label: string; value: string; label: string; page: number; document: string; document_id: string; chunk_id: string };
export type MemoryOverview = {
  documents: number; failed: number; processing: number; pages: number; chunks: number; words: number; terms: number; disabled_chunks: number; low_confidence_chunks: number; facts: number;
  facts_by_kind: { kind: string; label: string; count: number }[]; formats: { kind: string; label: string; count: number }[]; ocr_documents: number; ocr_pages: number; bytes: number; tags: { tag: string; count: number }[];
};
export type MemorySearch = {
  answerable: boolean; confidence: number; threshold: number; unknown_terms: string[]; terms: string[];
  hits: { chunk_id: string; document_id: string; document: string; page: number; heading: string; excerpt: string; coverage: number; score: number; matched: string[] }[];
};

export type Source = { chunk_id: string; document: string; page: number; heading: string; excerpt: string; score: number };
export type Turn = { role: "agent" | "caller"; text: string; t: number; ts: string; sources?: Source[]; flag?: string | null; action?: string; latency_ms?: number; mode?: string; interrupted?: boolean; kind?: string; reasoning?: string };
export type Summary = {
  appelant: string | null; telephone: string | null; email: string | null; motif: string; service: string | null; service_label?: string | null; urgence: string;
  budget_evoque: number | null; action: string; source: string | null; resume: string; questions_sans_reponse: string[]; hors_horaires: boolean; resume_source?: string;
  callback_at?: string | null; rdv?: { title: string; start: string; end: string } | null;
};
export type Call = {
  id: string; source: string; link_id: string | null; link_label: string | null; started_at: string; duration_s: number; caller_name: string; caller_phone: string; caller_phone_masked: string;
  outcome: "resolu" | "lead_qualifie" | "a_rappeler" | "transfere"; motive: string; urgency: string; off_hours: boolean; callback_done: boolean;
  summary: Summary; handoff: { number?: string; reason?: string; context?: string }; turns: number; transcript?: Turn[];
};
export type Stats = {
  days: number; calls: number; calls_trend_pct: number | null; avg_duration_s: number; total_minutes: number; resolved_without_callback_pct: number;
  leads: number; leads_off_hours: number; off_hours_pct: number; to_callback: number; handoffs: number; unreachable: number; top_motive: string | null;
  motives: { key: string; label: string; count: number }[]; by_hour: number[]; series: { date: string; calls: number }[]; open_callbacks: Call[];
};
export type CallLink = {
  id: string; slug: string; label: string; active: boolean; path: string; created_at: string; expires_at: string | null; max_calls: number | null; calls: number; leads: number;
  last_call_at: string | null; status: "active" | "paused" | "expired" | "exhausted";
};
export type PublicInfo = { company: string; agent_name: string; tone: string; city: string; available: boolean; reason: string | null; can_transfer: boolean; transfer_number: string | null; open_now: boolean; label: string };
export type VoiceCaps = { stt: boolean; tts: boolean; provider: string; models: { stt: string; tts: string; voice: string }; fallback: string };
export type SystemInfo = {
  ai_mode: "demo" | "rodiumai" | "mistral"; ocr: { available: boolean; engine: string | null; languages: string[] }; formats: string[]; max_upload_mb: number;
  voice?: VoiceCaps; webhook_url?: string;
  models: { rag: string; voice: string; summary: string; stt?: string; tts?: string; embed?: string };
};
export type Onboarding = { steps: { key: "agent" | "memory" | "link" | "test"; done: boolean }[]; done: number; total: number };
