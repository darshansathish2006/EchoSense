/**
 * Typed API client.
 *
 * A single fetch wrapper so the auth header, the clinician `patient_id` scoping
 * parameter, and error shaping are handled in exactly one place. Every backend
 * error carries a `detail` string; `ApiError` surfaces it so the UI can show what
 * actually went wrong instead of "something went wrong".
 */

const BASE = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }

  get isAuth(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

let token: string | null = null;
/** Set when a clinician is acting on a specific patient's record. */
let actingPatientId: number | null = null;
const authFailureHandlers = new Set<() => void>();

export function setToken(next: string | null): void {
  token = next;
}

export function setActingPatient(id: number | null): void {
  actingPatientId = id;
}

export function getActingPatient(): number | null {
  return actingPatientId;
}

export function onAuthFailure(handler: () => void): () => void {
  authFailureHandlers.add(handler);
  return () => authFailureHandlers.delete(handler);
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  /** Set false on endpoints that must never receive the patient_id scope. */
  scoped?: boolean;
  raw?: boolean;
  signal?: AbortSignal;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, query, scoped = true, raw = false, signal } = options;
  const url = new URL(BASE + path);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== null && value !== undefined && value !== "") url.searchParams.set(key, String(value));
    }
  }
  // Clinician acting on a patient: the backend requires patient_id and enforces
  // the assignment check itself. Patients never send it — the server ignores it
  // for them rather than trusting it.
  if (scoped && actingPatientId !== null && !url.searchParams.has("patient_id")) {
    url.searchParams.set("patient_id", String(actingPatientId));
  }

  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(url.toString(), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });

  if (response.status === 204) return undefined as T;

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    let parsed: unknown;
    try {
      parsed = await response.json();
      const d = (parsed as { detail?: unknown }).detail;
      if (typeof d === "string") detail = d;
      else if (Array.isArray(d)) {
        // FastAPI validation errors.
        detail = d
          .map((e: { loc?: unknown[]; msg?: string }) => `${(e.loc ?? []).slice(1).join(".")}: ${e.msg}`)
          .join("; ");
      }
    } catch {
      /* non-JSON error body */
    }
    const error = new ApiError(response.status, detail, parsed);
    if (error.isAuth && response.status === 401) authFailureHandlers.forEach((h) => h());
    throw error;
  }

  if (raw) return (await response.text()) as T;
  return (await response.json()) as T;
}

/* ------------------------------------------------------------------------- */
/* File download                                                              */
/* ------------------------------------------------------------------------- */
/**
 * Fetch an authenticated endpoint and save the response as a file.
 *
 * A plain `<a href>` cannot do this: browser navigation carries no
 * `Authorization` header, so every export link was landing on a 401 and the
 * download silently produced nothing. The bytes have to be fetched with the
 * token attached and handed to the browser as a blob.
 *
 * The server's own `Content-Disposition` filename wins when present, so the
 * name stays correct (and MRN-stamped) without the client guessing it.
 */
export async function downloadFile(
  path: string,
  fallbackName: string,
  options: Omit<RequestOptions, "raw"> = {}
): Promise<string> {
  const { method = "GET", body, query, scoped = true, signal } = options;
  const url = new URL(BASE + path);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== null && value !== undefined && value !== "") url.searchParams.set(key, String(value));
    }
  }
  if (scoped && actingPatientId !== null && !url.searchParams.has("patient_id")) {
    url.searchParams.set("patient_id", String(actingPatientId));
  }

  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(url.toString(), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const parsed = await response.json();
      if (typeof (parsed as { detail?: unknown }).detail === "string") {
        detail = (parsed as { detail: string }).detail;
      }
    } catch {
      /* non-JSON error body */
    }
    const error = new ApiError(response.status, detail);
    if (error.isAuth && response.status === 401) authFailureHandlers.forEach((h) => h());
    throw error;
  }

  const filename = filenameFrom(response.headers.get("content-disposition")) ?? fallbackName;
  saveBlob(await response.blob(), filename);
  return filename;
}

/** Pull the filename out of a Content-Disposition header, RFC 5987 form first. */
function filenameFrom(header: string | null): string | null {
  if (!header) return null;
  const encoded = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(header);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim().replace(/^"|"$/g, ""));
    } catch {
      /* fall through to the plain form */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : null;
}

/**
 * Hand a blob to the browser as a download.
 *
 * The anchor is attached to the document before clicking — a detached anchor is
 * ignored by Firefox — and the object URL is revoked on a later task rather than
 * immediately, because revoking synchronously after `click()` can cancel the
 * download in Chromium before it has read the blob.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => {
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  }, 2000);
}

/** `2026-07-31` — used to stamp export filenames. */
function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/* ------------------------------------------------------------------------- */
/* Types (mirroring the backend response shapes we depend on)                 */
/* ------------------------------------------------------------------------- */
export interface Session {
  access_token: string;
  token_type: string;
  role: "patient" | "clinician" | "admin";
  user_id: number;
  patient_id: number | null;
  full_name: string;
  locale: string;
}

export interface PatientProfile {
  id: number;
  mrn: string;
  full_name: string | null;
  email: string | null;
  date_of_birth: string | null;
  age: number | null;
  sex: string | null;
  phone: string | null;
  onset_date: string | null;
  duration_months: number | null;
  tinnitus_character: string | null;
  laterality: string | null;
  pulsatile: boolean;
  somatic_modulation: boolean;
  hyperacusis: boolean;
  hearing_aid_use: boolean;
  noise_exposure_years: number | null;
  comorbidities: string[];
  medications: string[];
  etiology_notes: string | null;
  consent_research: boolean;
  clinician_id: number | null;
  clinician_name: string | null;
  /** True when this patient has a stored headphone calibration to reuse. */
  has_saved_calibration?: boolean;
  saved_device_profile?: Record<string, any>;
}

export interface Assessment {
  id: number;
  patient_id: number;
  created_at: string;
  completed_at: string | null;
  status: string;
  modules_done: string[];
  device_profile: Record<string, unknown>;
  audiogram: Record<string, Record<string, number>>;
  pta_left: number | null;
  pta_right: number | null;
  hf_pta_left: number | null;
  hf_pta_right: number | null;
  hearing_grade: string | null;
  audiometric_notch_hz: number | null;
  pitch_match_hz: number | null;
  pitch_match_ear: string | null;
  pitch_match_confidence: number | null;
  octave_confusion: boolean | null;
  loudness_match_db_sl: number | null;
  mml_db_sl: number | null;
  ri_depth_pct: number | null;
  ri_duration_s: number | null;
  ri_category: string | null;
  tinnitus_bandwidth: string | null;
  ldl_left: number | null;
  ldl_right: number | null;
  thi_score: number | null;
  thi_grade: string | null;
  thi_subscales: Record<string, unknown>;
  vas_loudness: number | null;
  vas_annoyance: number | null;
  vas_awareness: number | null;
  vas_sleep_interference: number | null;
  psqi_score: number | null;
  psqi_grade: string | null;
  pss10_score: number | null;
  pss10_grade: string | null;
  gad7_score: number | null;
  gad7_grade: string | null;
  phq2_score: number | null;
  /** Stepped-protocol short forms; long forms stay null unless escalated. */
  gad2_score: number | null;
  pss4_score: number | null;
  sleep_screen_score: number | null;
  escalated_instruments: string[];
  derived: Record<string, any>;
  icd11_codes: any[];
}

export interface ShapDriver {
  key: string;
  label: string;
  group: string;
  value: number | null;
  display_value: string;
  measured: boolean;
  contribution: number;
  abs_contribution: number;
  direction: string;
  polarity: "adverse" | "protective";
  frequency_factor?: number;
}

export interface Explanation {
  baseline: number;
  prediction: number;
  drivers: ShapDriver[];
  group_contributions: { group: string; contribution: number; share_pct: number }[];
  method: string;
  local_accuracy_residual: number;
  baseline_hz?: number;
  units?: string;
}

export interface Analysis {
  scores: Record<string, any>;
  audiogram: Record<string, any>;
  derived: Record<string, any>;
  red_flags: {
    flags: {
      code: string;
      title: string;
      urgency: "routine" | "soon" | "urgent" | "emergency";
      action: string;
      evidence: string;
      pathway: string;
    }[];
    count: number;
    highest_urgency: string;
    requires_human_review: boolean;
    summary: string;
  };
  icd11: { code: string; title: string; verify: boolean; rationale: string; primary?: boolean }[];
  coding_disclaimer: string;
  prediction: {
    model_version: string;
    trained_at: string;
    outputs: Record<string, any>;
    intervals: Record<string, { low: number; high: number; level: string; method: string }>;
    explanations: Record<string, Explanation>;
    narratives: Record<string, string>;
    consistency_checks: { check: string; label: string; passed: boolean; detail: string }[];
    feature_vector: Record<string, number | null>;
    features_measured: number;
    features_total: number;
  } | null;
  prediction_error: string | null;
  therapy: {
    revision: number;
    strategy: string;
    daily_minutes_target: number;
    review_after_days: number;
    program: any[];
    rationale: string[];
    guardrails: Record<string, any>;
    spectrum: Record<string, any> | null;
    derived: Record<string, any>;
  } | null;
  summary: {
    headline: string;
    findings: string[];
    actions: string[];
    requires_human_review: boolean;
    highest_urgency: string;
    narratives: Record<string, string>;
    generated_at: string;
  };
  alerts_created?: { kind: string; title: string; severity: string }[];
}

export interface Prescription {
  id: number;
  patient_id: number;
  assessment_id: number | null;
  created_at: string;
  revision: number;
  active: boolean;
  generated_by: string;
  program: any[];
  daily_minutes_target: number;
  rationale: string[];
  guardrails: Record<string, any>;
  review_after_days: number;
}

export interface DiaryEntry {
  id: number;
  entry_date: string;
  created_at: string;
  ringing_intensity: number;
  pitch_shift: string | null;
  annoyance: number | null;
  stress_level: number | null;
  mood: string | null;
  sleep_hours: number | null;
  sleep_quality: number | null;
  medication_taken: boolean | null;
  therapy_minutes: number;
  caffeine_units: number | null;
  alcohol_units: number | null;
  noise_exposure_minutes: number | null;
  triggers: string[];
  notes: string | null;
}

export interface CaseloadRow {
  patient_id: number;
  mrn: string;
  full_name: string;
  age: number | null;
  laterality: string | null;
  duration_months: number | null;
  last_assessment: string | null;
  thi_score: number | null;
  thi_grade: string | null;
  thi_change: number | null;
  tri_score: number | null;
  tri_band: string | null;
  worsening_risk: number | null;
  risk_band: string | null;
  adherence_pct: number | null;
  diary_days_14: number;
  diary_mean_14: number | null;
  diary_trend: number | null;
  open_alerts: number;
  highest_urgency: string;
  next_appointment: string | null;
  triage_score: number;
  triage_reasons: string[];
}

export interface ChatReply {
  reply: string;
  intent: string;
  confidence: number;
  locale: string;
  engine: string;
  safety_flag: string | null;
  escalate: boolean;
  suggestions: { label: string; intent: string; action?: string }[];
  distortions: { key: string; name: string; correction: string }[];
  crisis_resources: { region: string; name: string; contact: string }[];
  note: string | null;
}

/* ------------------------------------------------------------------------- */
/* Endpoint surface                                                           */
/* ------------------------------------------------------------------------- */
export const api = {
  health: () => request<any>("/api/health", { scoped: false }),

  auth: {
    login: (email: string, password: string) =>
      request<Session>("/api/auth/login", { method: "POST", body: { email, password }, scoped: false }),
    register: (body: Record<string, unknown>) =>
      request<Session>("/api/auth/register", { method: "POST", body, scoped: false }),
    me: () => request<any>("/api/auth/me", { scoped: false }),
    demoAccounts: () =>
      request<{ accounts: { email: string; password: string; role: string; full_name: string; mrn: string | null }[]; seeded: boolean }>(
        "/api/auth/demo-accounts",
        { scoped: false }
      ),
  },

  patients: {
    me: () => request<PatientProfile>("/api/patients/me"),
    updateMe: (body: Record<string, unknown>) =>
      request<PatientProfile>("/api/patients/me", { method: "PATCH", body, scoped: false }),
    list: () => request<PatientProfile[]>("/api/patients", { scoped: false }),
    get: (id: number) => request<PatientProfile>(`/api/patients/${id}`, { scoped: false }),
    update: (id: number, body: Record<string, unknown>) =>
      request<PatientProfile>(`/api/patients/${id}`, { method: "PATCH", body, scoped: false }),
    earModel: () => request<{ layers: any[]; note: string }>("/api/patients/education/ear-model", { scoped: false }),
  },

  assessments: {
    instruments: () => request<any>("/api/assessments/instruments", { scoped: false }),
    create: () => request<Assessment>("/api/assessments", { method: "POST" }),
    list: () => request<Assessment[]>("/api/assessments"),
    latest: () => request<Assessment>("/api/assessments/latest"),
    get: (id: number) => request<Assessment>(`/api/assessments/${id}`),
    save: (id: number, body: Record<string, unknown>) =>
      request<Assessment>(`/api/assessments/${id}`, { method: "PATCH", body }),
    finalise: (id: number, body?: Record<string, unknown>) =>
      request<{ assessment: Assessment; analysis: Analysis }>(`/api/assessments/${id}/finalise`, {
        method: "POST",
        body: body ?? {},
      }),
    analysis: (id: number) =>
      request<{ assessment: Assessment; analysis: Analysis }>(`/api/assessments/${id}/analysis`),
  },

  therapy: {
    catalogue: () => request<any>("/api/therapy/catalogue", { scoped: false }),
    current: () => request<Prescription>("/api/therapy/current"),
    history: () => request<Prescription[]>("/api/therapy/history"),
    generate: (assessmentId?: number) =>
      request<Prescription>("/api/therapy/generate", {
        method: "POST",
        query: assessmentId ? { assessment_id: assessmentId } : undefined,
      }),
    adapt: () => request<Prescription>("/api/therapy/adapt", { method: "POST" }),
    approve: (prescriptionId: number) =>
      request<Prescription>("/api/therapy/approve", { method: "POST", query: { prescription_id: prescriptionId } }),
    logSession: (body: Record<string, unknown>) =>
      request<any>("/api/therapy/sessions", { method: "POST", body }),
    sessions: (days = 90) => request<any[]>("/api/therapy/sessions", { query: { days } }),
    adherence: (days = 28) => request<any>("/api/therapy/adherence", { query: { days } }),
    spectrum: (query: Record<string, number | string | null | undefined>) =>
      request<any>("/api/therapy/spectrum", { query, scoped: false }),
  },

  diary: {
    options: () => request<any>("/api/diary/options", { scoped: false }),
    list: (days = 90) => request<DiaryEntry[]>("/api/diary", { query: { days } }),
    today: () => request<DiaryEntry | null>("/api/diary/today"),
    save: (body: Record<string, unknown>) => request<DiaryEntry>("/api/diary", { method: "POST", body }),
    analytics: (days = 90) => request<any>("/api/diary/analytics", { query: { days } }),
    reminders: () => request<any[]>("/api/diary/reminders"),
    addReminder: (body: Record<string, unknown>) =>
      request<any>("/api/diary/reminders", { method: "POST", body }),
    deleteReminder: (id: number) =>
      request<void>(`/api/diary/reminders/${id}`, { method: "DELETE" }),
  },

  chat: {
    meta: () => request<any>("/api/chat/meta", { scoped: false }),
    send: (message: string, locale = "en") =>
      request<ChatReply>("/api/chat", { method: "POST", body: { message, locale } }),
    history: (limit = 60) => request<{ messages: any[] }>("/api/chat/history", { query: { limit } }),
    clear: () => request<void>("/api/chat/history", { method: "DELETE" }),
  },

  clinician: {
    caseload: () => request<CaseloadRow[]>("/api/clinician/caseload", { scoped: false }),
    overview: (patientId: number) =>
      request<any>(`/api/clinician/patients/${patientId}/overview`, { scoped: false }),
    alerts: (unacknowledgedOnly = true) =>
      request<any[]>("/api/clinician/alerts", {
        query: { unacknowledged_only: unacknowledgedOnly },
        scoped: false,
      }),
    acknowledge: (alertId: number) =>
      request<any>(`/api/clinician/alerts/${alertId}/acknowledge`, { method: "POST", scoped: false }),
    appointments: (upcomingOnly = true) =>
      request<any[]>("/api/clinician/appointments", { query: { upcoming_only: upcomingOnly }, scoped: false }),
    createAppointment: (body: Record<string, unknown>) =>
      request<any>("/api/clinician/appointments", { method: "POST", body, scoped: false }),
    createNote: (body: Record<string, unknown>) =>
      request<any>("/api/clinician/notes", { method: "POST", body, scoped: false }),
    cohort: () => request<any>("/api/clinician/cohort", { scoped: false }),
  },

  reports: {
    clinical: (assessmentId?: number) =>
      request<any>("/api/reports/clinical", { query: assessmentId ? { assessment_id: assessmentId } : undefined }),
    fhir: (assessmentId?: number) =>
      request<any>("/api/reports/fhir", { query: assessmentId ? { assessment_id: assessmentId } : undefined }),
    noteDraft: (assessmentId?: number) =>
      request<any>("/api/reports/note-draft", { query: assessmentId ? { assessment_id: assessmentId } : undefined }),
    /** Downloads the patient's diary as CSV. Resolves to the saved filename. */
    downloadDiaryCsv: () => downloadFile("/api/reports/diary.csv", `echosense-diary-${today()}.csv`),
    /** Clinician-only de-identified cohort extract. */
    downloadResearchExtract: () =>
      downloadFile("/api/reports/research-extract.csv", `echosense-research-extract-${today()}.csv`, {
        scoped: false,
      }),
  },

  ml: {
    modelCard: () => request<any>("/api/ml/model-card", { scoped: false }),
    status: () => request<any>("/api/ml/status", { scoped: false }),
    retrain: (n = 6000) => request<any>("/api/ml/retrain", { method: "POST", query: { n }, scoped: false }),
    predict: (assessmentId?: number) =>
      request<any>("/api/ml/predict", { query: assessmentId ? { assessment_id: assessmentId } : undefined }),
    whatIf: (overrides: Record<string, number>, assessmentId?: number) =>
      request<any>("/api/ml/what-if", {
        method: "POST",
        body: overrides,
        query: assessmentId ? { assessment_id: assessmentId } : undefined,
      }),
  },
};

export { BASE as API_BASE };
