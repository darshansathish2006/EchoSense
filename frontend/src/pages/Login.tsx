/**
 * Sign in / register.
 *
 * The demo accounts are listed inline and fill the form on click. A reviewer with
 * five minutes should not have to find credentials in a README.
 */

import { useState } from "react";
import { api, ApiError } from "../api/client";
import { useSession } from "../state/session";
import { Brand, Chip, Field, Loading, Panel, ThemeToggle, useAsync } from "../components/ui";
import { IconChat, IconEar, IconTrend, IconWave } from "../components/icons";

const FEATURES = [
  { icon: IconEar, label: "Hearing test", detail: "In your browser, in 5 minutes" },
  { icon: IconWave, label: "Sound therapy", detail: "Tuned to your own tinnitus" },
  { icon: IconTrend, label: "Track progress", detail: "See if it is actually working" },
  { icon: IconChat, label: "Support, any hour", detail: "In six languages" },
];

export default function Login() {
  const login = useSession((s) => s.login);
  const register = useSession((s) => s.register);
  const toast = useSession((s) => s.toast);

  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<"patient" | "clinician">("patient");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const demo = useAsync(() => api.auth.demoAccounts(), []);
  const health = useAsync(() => api.health(), []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") {
        const session = await login(email.trim(), password);
        toast(`Signed in as ${session.full_name}`, "ok");
      } else {
        const session = await register({
          email: email.trim(),
          password,
          full_name: fullName.trim(),
          role,
        });
        toast(`Account created for ${session.full_name}`, "ok");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reach the API. Is the backend running on port 8000?");
    } finally {
      setBusy(false);
    }
  }

  function useDemo(account: { email: string; password: string }) {
    setMode("login");
    setEmail(account.email);
    setPassword(account.password);
    setError(null);
  }

  const patients = demo.data?.accounts.filter((a) => a.role === "patient") ?? [];
  const clinicians = demo.data?.accounts.filter((a) => a.role !== "patient") ?? [];

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <header className="topbar">
        <div className="topbar__inner">
          <Brand />
          <span className="spacer" />
          {health.data && (
            <Chip tone={health.data.models?.available ? "ok" : "warn"} dot>
              {health.data.models?.available ? "models loaded" : "models not trained"}
            </Chip>
          )}
          <ThemeToggle />
        </div>
      </header>

      <main className="wrap" style={{ flex: 1, paddingBlock: "var(--s12)" }}>
        <div className="grid grid-sidebar" style={{ ["--aside" as string]: "420px", gap: "var(--s10)" }}>
          {/* -- pitch ------------------------------------------------------- */}
          <div className="stack stack-5">
            <div className="stack stack-3">
              <h1 style={{ fontSize: "clamp(2rem, 4.5vw, 3rem)", maxWidth: "18ch" }}>
                Take control of your tinnitus.
              </h1>
              <p className="lead">
                Measure it properly, then treat it with sound built from your own results.
              </p>
            </div>

            <div className="grid grid-2">
              {FEATURES.map((item) => (
                <Panel key={item.label} tight>
                  <div className="row row--tight">
                    <span className="iconbadge">
                      <item.icon size={19} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: "var(--fs-small)", display: "block" }}>{item.label}</strong>
                      <span className="meta">{item.detail}</span>
                    </div>
                  </div>
                </Panel>
              ))}
            </div>

            <p className="meta" style={{ maxWidth: "58ch" }}>
              A clinical decision-support prototype. Browser hearing tests are screening estimates, not a
              substitute for a sound booth — and the app says so wherever a number appears.
            </p>
          </div>

          {/* -- auth -------------------------------------------------------- */}
          <div className="stack stack-4">
            <Panel bracketed>
              <div className="btn-group" style={{ width: "100%", marginBottom: "var(--s5)" }}>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1 }}
                  aria-pressed={mode === "login"}
                  onClick={() => setMode("login")}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1 }}
                  aria-pressed={mode === "register"}
                  onClick={() => setMode("register")}
                >
                  Create account
                </button>
              </div>

              <form className="stack stack-4" onSubmit={submit}>
                {mode === "register" && (
                  <>
                    <Field label="Full name">
                      <input
                        className="input"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        required
                        minLength={2}
                        autoComplete="name"
                      />
                    </Field>
                    <Field label="Account type">
                      <select className="select" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                        <option value="patient">Patient</option>
                        <option value="clinician">Audiologist / clinician</option>
                      </select>
                    </Field>
                  </>
                )}

                <Field label="Email">
                  <input
                    className="input"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="username"
                  />
                </Field>

                <Field
                  label="Password"
                  hint={mode === "register" ? "At least 8 characters." : undefined}
                >
                  <input
                    className="input"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={mode === "register" ? 8 : 1}
                    autoComplete={mode === "register" ? "new-password" : "current-password"}
                  />
                </Field>

                {error && (
                  <p className="meta" style={{ color: "var(--crit-ink)" }}>
                    {error}
                  </p>
                )}

                <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
                  {busy ? "Working…" : mode === "login" ? "Sign in" : "Create account"}
                </button>
              </form>
            </Panel>

            {demo.loading && <Loading label="Loading demo accounts" rows={2} />}

            {demo.data?.seeded && (
              <Panel title="Demonstration accounts" tone="sunken" tight>
                <p className="meta" style={{ marginBottom: "var(--s3)" }}>
                  Seeded records with full longitudinal history. Click to fill the form.
                </p>

                <div className="stack stack-2">
                  <span className="label">Clinician</span>
                  {clinicians.map((account) => (
                    <button
                      key={account.email}
                      type="button"
                      className="option"
                      onClick={() => useDemo(account)}
                    >
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: "block", fontWeight: 600 }}>{account.full_name}</span>
                        <span className="meta mono" style={{ display: "block" }}>
                          {account.email}
                        </span>
                      </span>
                    </button>
                  ))}

                  <span className="label" style={{ marginTop: "var(--s2)" }}>
                    Patients
                  </span>
                  {patients.slice(0, 4).map((account) => (
                    <button
                      key={account.email}
                      type="button"
                      className="option"
                      onClick={() => useDemo(account)}
                    >
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: "block", fontWeight: 600 }}>{account.full_name}</span>
                        <span className="meta mono" style={{ display: "block" }}>
                          {account.mrn} · {account.email}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>

                <p className="meta mono" style={{ marginTop: "var(--s3)" }}>
                  password: {demo.data.accounts[0]?.password}
                </p>
              </Panel>
            )}

            {demo.data && !demo.data.seeded && (
              <Panel tone="warn" tight>
                <p className="meta">
                  No demo data found. Run <code>python -m app.seed --reset</code> in the backend directory to
                  create the demonstration cohort.
                </p>
              </Panel>
            )}

            {health.error ? (
              <Panel tone="crit" tight>
                <p className="meta">
                  Cannot reach the API at <code>127.0.0.1:8000</code>. Start it with{" "}
                  <code>uvicorn app.main:app --port 8000</code>.
                </p>
                <p className="meta dim" style={{ marginTop: "var(--s2)" }}>
                  {health.error instanceof Error ? health.error.message : String(health.error)}
                </p>
              </Panel>
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
}
