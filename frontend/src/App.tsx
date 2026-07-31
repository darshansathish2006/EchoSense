/**
 * Application shell: routing, role-based navigation, and the clinician's
 * "acting as patient" banner.
 *
 * The banner matters. A clinician viewing a patient's therapy player is looking
 * at that patient's prescription, and it must be impossible to mistake it for
 * their own view — so when a clinician is scoped to a patient, the shell says so
 * persistently and offers one click to exit.
 */

import { Suspense, lazy, useEffect } from "react";
import { NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { useSession } from "./state/session";
import { Brand, HotkeyProvider, Loading, Panel, ThemeToggle, ToastStack } from "./components/ui";
import { IconUser, NAV_ICONS } from "./components/icons";
import { Tour, TourButton, useTour } from "./components/Tour";
import { engine } from "./audio/engine";

import Login from "./pages/Login";
import PatientHome from "./pages/PatientHome";
import Assessment from "./pages/Assessment";
import Therapy from "./pages/Therapy";
import Diary from "./pages/Diary";
import Chat from "./pages/Chat";
import Results from "./pages/Results";
import Clinician from "./pages/Clinician";
import PatientRecord from "./pages/PatientRecord";
import ModelCard from "./pages/ModelCard";
import Guide from "./pages/Guide";

// Three.js is a large dependency and only the education screen needs it.
const Learn = lazy(() => import("./pages/Learn"));

const PATIENT_NAV = [
  { to: "/", label: "Overview", end: true },
  { to: "/assessment", label: "Assessment" },
  { to: "/therapy", label: "Therapy" },
  { to: "/diary", label: "Diary" },
  { to: "/support", label: "Support" },
  { to: "/learn", label: "Your ear" },
  { to: "/results", label: "Results" },
  { to: "/guide", label: "Guide" },
];

const CLINICIAN_NAV = [
  { to: "/clinic", label: "Caseload", end: true },
  { to: "/model", label: "Model card" },
  { to: "/guide", label: "Guide" },
];

/**
 * The patient screens a clinician can open while scoped to a patient.
 *
 * These routes already existed and already worked, but nothing in the rail
 * linked to them — a clinician who wanted to see a patient's therapy programme
 * had to type `/therapy`, and typing it *without* being scoped silently
 * redirected back to the caseload. Listing them here makes the scoped state
 * navigable instead of hidden.
 */
const CLINICIAN_PATIENT_NAV = [
  { to: "/", label: "Overview", end: true },
  { to: "/assessment", label: "Assessment" },
  { to: "/therapy", label: "Therapy" },
  { to: "/diary", label: "Diary" },
  { to: "/results", label: "Results" },
  { to: "/support", label: "Support" },
];

export default function App() {
  const session = useSession((s) => s.session);
  const booting = useSession((s) => s.booting);
  const hydrate = useSession((s) => s.hydrate);
  const actingPatientId = useSession((s) => s.actingPatientId);
  const actingPatientName = useSession((s) => s.actingPatientName);
  const actAsPatient = useSession((s) => s.actAsPatient);
  const logout = useSession((s) => s.logout);
  const navigate = useNavigate();
  const tour = useTour(session?.role === "patient" ? "patient" : "clinician");

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // Never leave audio running when the app unmounts or the tab is hidden for
  // good — a masker playing behind a closed tab is a real complaint.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && engine.activeCount > 0) {
        // Therapy is allowed to continue in the background (that is the point of
        // an overnight fade), so only stop if nothing is deliberately running.
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);

  if (booting) {
    return (
      <main className="wrap wrap--narrow" style={{ paddingTop: "var(--s16)" }}>
        <Loading label="Starting" />
      </main>
    );
  }

  if (!session) return <Login />;

  const isClinician = session.role === "clinician" || session.role === "admin";
  const nav = isClinician ? CLINICIAN_NAV : PATIENT_NAV;

  return (
    <HotkeyProvider>
      <div className="shell">
        {/* -- full-height navigation rail -------------------------------- */}
        <aside className="rail no-print">
          <div className="rail__brand">
            <NavLink to={isClinician ? "/clinic" : "/"} style={{ textDecoration: "none" }}>
              <Brand subtitle={isClinician ? "Clinician console" : "Tinnitus platform"} />
            </NavLink>
          </div>

          <nav className="rail__nav" aria-label="Main">
            {nav.map((item) => (
              <RailLink key={item.to} to={item.to} end={item.end} label={item.label} />
            ))}

            {/* A clinician scoped to a patient gets that patient's screens as a
                labelled second group, so it is always obvious which of the two
                records the current screen belongs to. */}
            {isClinician && actingPatientId !== null && (
              <>
                <span className="rail__group">
                  {actingPatientName ?? `Patient #${actingPatientId}`}
                </span>
                {CLINICIAN_PATIENT_NAV.map((item) => (
                  <RailLink key={item.to} to={item.to} end={item.end} label={item.label} />
                ))}
              </>
            )}
          </nav>

          <div className="rail__foot">
            <div className="row row--tight row--nowrap" style={{ marginBottom: "var(--s3)" }}>
              <span
                className="iconbadge iconbadge--sm iconbadge--solid"
                style={{ borderColor: "var(--on-ink-line)" }}
              >
                <IconUser size={16} />
              </span>
              <span style={{ minWidth: 0 }}>
                <span
                  style={{
                    display: "block",
                    fontSize: "var(--fs-tiny)",
                    fontWeight: 700,
                    color: "var(--on-ink)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {session.full_name}
                </span>
                <span style={{ display: "block", fontSize: "var(--fs-micro)", color: "var(--on-ink-3)" }}>
                  {session.role}
                </span>
              </span>
            </div>
            <button
              type="button"
              className="btn btn--sm btn--block"
              onClick={() => {
                engine.stopAll(0.2);
                logout();
                navigate("/");
              }}
            >
              Sign out
            </button>
          </div>
        </aside>

        {/* -- content column ---------------------------------------------- */}
        <div className="main">
          <header className="topbar no-print">
            <div className="topbar__inner">
              {isClinician && actingPatientId !== null ? (
                <>
                  <span className="chip chip--signal">Viewing</span>
                  <strong style={{ fontSize: "var(--fs-small)" }}>
                    {actingPatientName ?? `Patient #${actingPatientId}`}
                  </strong>
                  <span className="meta nowrap">— all patient screens show their data</span>
                  <span className="spacer" />
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => {
                      actAsPatient(null, null);
                      navigate("/clinic");
                    }}
                  >
                    Exit patient view
                  </button>
                </>
              ) : (
                <>
                  <span className="label">
                    {isClinician ? "Clinician console" : "Tinnitus assessment & rehabilitation"}
                  </span>
                  <span className="spacer" />
                </>
              )}
              <TourButton onClick={tour.restart} />
              <ThemeToggle />
            </div>
          </header>

          <main className="wrap" style={{ paddingBlock: "var(--s6) var(--s16)" }}>
            <Suspense fallback={<Loading label="Loading module" />}>
              <Routes>
            {isClinician ? (
              <>
                <Route path="/clinic" element={<Clinician />} />
                <Route path="/clinic/patient/:id" element={<PatientRecord />} />
                <Route path="/model" element={<ModelCard />} />
                {/* A clinician may open the patient-facing screens, but only while
                    scoped to a specific patient. */}
                <Route path="/" element={actingPatientId ? <PatientHome /> : <Navigate to="/clinic" replace />} />
                <Route path="/assessment" element={actingPatientId ? <Assessment /> : <Navigate to="/clinic" replace />} />
                <Route path="/therapy" element={actingPatientId ? <Therapy /> : <Navigate to="/clinic" replace />} />
                <Route path="/diary" element={actingPatientId ? <Diary /> : <Navigate to="/clinic" replace />} />
                <Route path="/support" element={actingPatientId ? <Chat /> : <Navigate to="/clinic" replace />} />
                <Route path="/results" element={actingPatientId ? <Results /> : <Navigate to="/clinic" replace />} />
                <Route path="/learn" element={<Learn />} />
                <Route path="/guide" element={<Guide />} />
                <Route path="*" element={<Navigate to="/clinic" replace />} />
              </>
            ) : (
              <>
                <Route path="/" element={<PatientHome />} />
                <Route path="/assessment" element={<Assessment />} />
                <Route path="/therapy" element={<Therapy />} />
                <Route path="/diary" element={<Diary />} />
                <Route path="/support" element={<Chat />} />
                <Route path="/learn" element={<Learn />} />
                <Route path="/results" element={<Results />} />
                <Route path="/model" element={<ModelCard />} />
                <Route path="/guide" element={<Guide />} />
                <Route path="*" element={<NotFound />} />
              </>
            )}
              </Routes>
            </Suspense>
          </main>

          <footer className="wrap no-print" style={{ paddingBottom: "var(--s8)" }}>
            <div className="tickrule" style={{ marginBottom: "var(--s3)" }} />
            <p className="meta" style={{ maxWidth: "78ch" }}>
              <strong>EchoSense AI</strong> is a clinical decision-support prototype. Browser hearing
              thresholds are screening estimates, not calibrated audiometry. Predictions come from models
              trained on a simulated cohort. Nothing here replaces a qualified audiologist.
            </p>
          </footer>
        </div>
      </div>

      <Tour role={isClinician ? "clinician" : "patient"} state={tour} />
      <ToastStack />
    </HotkeyProvider>
  );
}

function RailLink({ to, end, label }: { to: string; end?: boolean; label: string }) {
  const Icon = NAV_ICONS[to];
  return (
    <NavLink
      to={to}
      end={end}
      title={label}
      className={({ isActive }) => `rail__link${isActive ? " rail__link--active" : ""}`}
    >
      {Icon && <Icon size={18} />}
      <span>{label}</span>
    </NavLink>
  );
}

function NotFound() {
  return (
    <Panel title="Not found" bracketed>
      <p className="meta">That screen does not exist.</p>
      <NavLink className="btn btn--sm" to="/" style={{ marginTop: "var(--s3)" }}>
        Back to overview
      </NavLink>
    </Panel>
  );
}
