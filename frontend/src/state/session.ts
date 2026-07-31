/**
 * Session and app-level state.
 *
 * Persisted to localStorage so a page reload mid-assessment does not log the
 * patient out — losing a half-finished audiogram to a refresh is the kind of
 * thing that makes people abandon a clinical tool entirely.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api, ApiError, onAuthFailure, setActingPatient, setToken, type PatientProfile, type Session } from "../api/client";

export type Theme = "light" | "dark" | "system";

interface Toast {
  id: number;
  message: string;
  kind: "info" | "ok" | "crit";
}

interface SessionState {
  session: Session | null;
  profile: PatientProfile | null;
  /** Set when a clinician opens a patient record. */
  actingPatientId: number | null;
  actingPatientName: string | null;
  theme: Theme;
  locale: string;
  toasts: Toast[];
  booting: boolean;

  login(email: string, password: string): Promise<Session>;
  register(body: Record<string, unknown>): Promise<Session>;
  logout(): void;
  refreshProfile(): Promise<void>;
  actAsPatient(id: number | null, name?: string | null): void;
  setTheme(theme: Theme): void;
  setLocale(locale: string): void;
  toast(message: string, kind?: Toast["kind"]): void;
  dismissToast(id: number): void;
  hydrate(): void;
}

let toastId = 0;

function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
  try {
    localStorage.setItem("echosense.theme", theme);
  } catch {
    /* storage unavailable (private mode) — theme just will not persist */
  }
}

export const useSession = create<SessionState>()(
  persist(
    (set, get) => ({
      session: null,
      profile: null,
      actingPatientId: null,
      actingPatientName: null,
      theme: "light",
      locale: "en",
      toasts: [],
      booting: true,

      async login(email, password) {
        const session = await api.auth.login(email, password);
        setToken(session.access_token);
        setActingPatient(null);
        set({
          session,
          actingPatientId: null,
          actingPatientName: null,
          locale: session.locale || "en",
        });
        if (session.role === "patient") await get().refreshProfile();
        return session;
      },

      async register(body) {
        const session = await api.auth.register(body);
        setToken(session.access_token);
        set({ session, locale: session.locale || "en" });
        if (session.role === "patient") await get().refreshProfile();
        return session;
      },

      logout() {
        setToken(null);
        setActingPatient(null);
        set({ session: null, profile: null, actingPatientId: null, actingPatientName: null });
      },

      async refreshProfile() {
        const { session } = get();
        if (!session) return;
        try {
          const profile = await api.patients.me();
          set({ profile });
        } catch (error) {
          // A clinician with no acting patient legitimately has no profile.
          if (!(error instanceof ApiError && (error.status === 404 || error.status === 400))) throw error;
        }
      },

      actAsPatient(id, name) {
        setActingPatient(id);
        set({ actingPatientId: id, actingPatientName: name ?? null });
      },

      setTheme(theme) {
        applyTheme(theme);
        set({ theme });
      },

      setLocale(locale) {
        set({ locale });
      },

      toast(message, kind = "info") {
        const id = ++toastId;
        set((state) => ({ toasts: [...state.toasts, { id, message, kind }] }));
        window.setTimeout(() => get().dismissToast(id), kind === "crit" ? 8000 : 4200);
      },

      dismissToast(id) {
        set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
      },

      hydrate() {
        const { session, theme, actingPatientId } = get();
        if (session) setToken(session.access_token);
        if (actingPatientId !== null) setActingPatient(actingPatientId);
        applyTheme(theme);
        set({ booting: false });
      },
    }),
    {
      name: "echosense.session",
      partialize: (state) => ({
        session: state.session,
        theme: state.theme,
        locale: state.locale,
        actingPatientId: state.actingPatientId,
        actingPatientName: state.actingPatientName,
      }),
    }
  )
);

// An expired token must drop the user to the login screen rather than leaving
// them staring at a screen full of failed requests.
onAuthFailure(() => {
  const { session, logout, toast } = useSession.getState();
  if (session) {
    logout();
    toast("Your session expired. Please sign in again.", "crit");
  }
});
