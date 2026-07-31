/**
 * Clinician caseload.
 *
 * Sorted by triage score, not by name or date. The ranking is deliberately
 * safety-first: an urgent red flag outranks any questionnaire score, so the
 * clinician's scarce attention lands on the patient who might have retrocochlear
 * pathology before the patient with a high but stable THI.
 *
 * Every row carries the reasons for its position. A ranking a clinician cannot
 * interrogate is a ranking they will stop trusting.
 */

import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError, type CaseloadRow } from "../api/client";
import { useSession } from "../state/session";
import {
  Chip,
  Disclosure,
  EmptyState,
  ErrorState,
  Loading,
  Panel,
  Readout,
  UrgencyChip,
  fmt,
  useAsync,
} from "../components/ui";
import { IconDownload } from "../components/icons";
import { DistributionBars } from "../components/charts";

type Filter = "all" | "flagged" | "unassessed" | "disengaged";

export default function Clinician() {
  const navigate = useNavigate();
  const actAsPatient = useSession((s) => s.actAsPatient);
  const toast = useSession((s) => s.toast);

  const caseload = useAsync(() => api.clinician.caseload(), []);
  const alerts = useAsync(() => api.clinician.alerts(true), []);
  const cohort = useAsync(() => api.clinician.cohort(), []);
  const [exporting, setExporting] = useState(false);

  /**
   * The extract is clinician-scoped and token-authenticated, so it is fetched
   * with the auth header and saved as a blob. The previous plain `<a href>`
   * reconstructed the URL by string-splitting another endpoint's URL and then
   * hit the API unauthenticated — it always returned 401.
   */
  async function exportExtract() {
    setExporting(true);
    try {
      const filename = await api.reports.downloadResearchExtract();
      toast(`Downloaded ${filename}`, "ok");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not build the extract.", "crit");
    } finally {
      setExporting(false);
    }
  }
  const appointments = useAsync(() => api.clinician.appointments(true), []);

  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    let list = caseload.data ?? [];
    if (filter === "flagged") list = list.filter((r) => r.highest_urgency !== "routine" || r.open_alerts > 0);
    if (filter === "unassessed") list = list.filter((r) => !r.last_assessment);
    if (filter === "disengaged") list = list.filter((r) => r.diary_days_14 === 0 || (r.adherence_pct ?? 100) < 40);
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      list = list.filter((r) => r.full_name.toLowerCase().includes(q) || r.mrn.toLowerCase().includes(q));
    }
    return list;
  }, [caseload.data, filter, query]);

  function openPatient(row: CaseloadRow) {
    actAsPatient(row.patient_id, row.full_name);
    navigate(`/clinic/patient/${row.patient_id}`);
  }

  async function acknowledge(alertId: number) {
    try {
      await api.clinician.acknowledge(alertId);
      await Promise.all([alerts.reload(), caseload.reload()]);
      toast("Alert acknowledged.", "ok");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not acknowledge.", "crit");
    }
  }

  if (caseload.loading) return <Loading label="Loading caseload" rows={5} />;
  if (caseload.error) return <ErrorState error={caseload.error} retry={caseload.reload} />;

  const urgent = (alerts.data ?? []).filter(
    (a) => a.severity === "critical" || (a.evidence?.urgency && ["urgent", "emergency"].includes(a.evidence.urgency))
  );

  return (
    <div className="stack stack-6">
      <header className="row row--between">
        <div className="stack stack-1">
          <span className="label label--signal">Clinician console</span>
          <h1>Caseload</h1>
          <p className="meta">
            {caseload.data?.length ?? 0} patients · {alerts.data?.length ?? 0} open alerts · ranked by clinical
            priority
          </p>
        </div>
        <div className="row row--tight">
          <button
            type="button"
            className="btn btn--sm btn--ghost"
            onClick={exportExtract}
            disabled={exporting}
          >
            <IconDownload size={15} />
            {exporting ? "Preparing…" : "Research extract"}
          </button>
        </div>
      </header>

      {/* -- urgent strip ---------------------------------------------------- */}
      {urgent.length > 0 && (
        <Panel tone="crit" title={`${urgent.length} alert${urgent.length > 1 ? "s" : ""} needing action today`} bracketed>
          <div className="stack stack-3">
            {urgent.slice(0, 5).map((alert) => (
              <div key={alert.id} className="row row--between row--top">
                <div className="stack stack-1" style={{ minWidth: 0, flex: 1 }}>
                  <div className="row row--tight">
                    <UrgencyChip urgency={alert.evidence?.urgency ?? "urgent"} />
                    <strong style={{ fontSize: "var(--fs-small)" }}>{alert.title}</strong>
                    <Chip tone="ghost">{alert.patient_name}</Chip>
                    <Chip tone="ghost">{alert.patient_mrn}</Chip>
                  </div>
                  <p className="meta">{alert.detail}</p>
                </div>
                <div className="row row--tight">
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => {
                      const row = caseload.data?.find((r) => r.patient_id === alert.patient_id);
                      if (row) openPatient(row);
                    }}
                  >
                    Open record
                  </button>
                  <button type="button" className="btn btn--sm btn--ghost" onClick={() => acknowledge(alert.id)}>
                    Acknowledge
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* -- service summary ------------------------------------------------- */}
      <div className="grid grid-4">
        <Panel tight>
          <Readout label="Patients" value={cohort.data?.n_patients ?? "—"} size="md" />
        </Panel>
        <Panel tight>
          <Readout
            label="Open alerts"
            value={cohort.data?.open_alerts ?? "—"}
            size="md"
            tone={(cohort.data?.open_alerts ?? 0) > 0 ? "warn" : "ok"}
          />
        </Panel>
        <Panel tight>
          <Readout label="Mean THI" value={fmt.num(cohort.data?.thi?.mean, 1)} unit="/100" size="md" tone="data" />
        </Panel>
        <Panel tight>
          <Readout
            label="Next appointment"
            value={appointments.data?.[0] ? fmt.dateTime(appointments.data[0].scheduled_for) : "none"}
            size="sm"
            note={appointments.data?.[0]?.patient_name}
          />
        </Panel>
      </div>

      {/* -- filters --------------------------------------------------------- */}
      <div className="row row--between">
        <div className="btn-group">
          {(
            [
              ["all", "All"],
              ["flagged", "Flagged"],
              ["unassessed", "Never assessed"],
              ["disengaged", "Disengaged"],
            ] as [Filter, string][]
          ).map(([key, label]) => (
            <button key={key} type="button" className="btn btn--sm" aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {label}
            </button>
          ))}
        </div>
        <input
          className="input"
          style={{ maxWidth: 260 }}
          placeholder="Search name or MRN"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {/* -- caseload table -------------------------------------------------- */}
      <Panel flush bracketed>
        {rows.length === 0 ? (
          <EmptyState title="No patients match" body="Try a different filter or clear the search." />
        ) : (
          <div className="scroll-x">
            <table className="table">
              <thead>
                <tr>
                  <th className="num">Priority</th>
                  <th>Patient</th>
                  <th>Flags</th>
                  <th className="num">THI</th>
                  <th className="num">Δ THI</th>
                  <th className="num">TRI</th>
                  <th className="num">Risk</th>
                  <th className="num">Adherence</th>
                  <th>Diary (14d)</th>
                  <th className="num">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.patient_id} data-clickable="true" onClick={() => openPatient(row)}>
                    <td className="num">
                      <span
                        className="mono"
                        style={{
                          fontWeight: 700,
                          color:
                            row.triage_score >= 60
                              ? "var(--crit)"
                              : row.triage_score >= 30
                                ? "var(--warn)"
                                : "var(--ink-3)",
                        }}
                      >
                        {row.triage_score.toFixed(0)}
                      </span>
                    </td>
                    <td>
                      <div className="stack stack-1">
                        <strong>{row.full_name}</strong>
                        <span className="meta mono">
                          {row.mrn}
                          {row.age ? ` · ${row.age}y` : ""}
                          {row.laterality ? ` · ${row.laterality}` : ""}
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className="row row--tight">
                        {row.highest_urgency !== "routine" && <UrgencyChip urgency={row.highest_urgency} />}
                        {row.open_alerts > 0 && <Chip tone="warn">{row.open_alerts}</Chip>}
                        {row.highest_urgency === "routine" && row.open_alerts === 0 && (
                          <span className="dim">—</span>
                        )}
                      </div>
                    </td>
                    <td className="num">
                      {row.thi_score ?? "—"}
                      {row.thi_grade && (
                        <span className="meta dim" style={{ display: "block", fontSize: "var(--fs-micro)" }}>
                          {row.thi_grade.replace(/^Grade \d+ - /, "")}
                        </span>
                      )}
                    </td>
                    <td
                      className="num"
                      style={{
                        color:
                          row.thi_change === null
                            ? undefined
                            : row.thi_change >= 7
                              ? "var(--crit)"
                              : row.thi_change <= -7
                                ? "var(--ok)"
                                : undefined,
                        fontWeight: row.thi_change !== null && Math.abs(row.thi_change) >= 7 ? 700 : undefined,
                      }}
                    >
                      {row.thi_change === null ? "—" : fmt.signed(row.thi_change, 0)}
                    </td>
                    <td className="num">{fmt.num(row.tri_score, 0)}</td>
                    <td
                      className="num"
                      style={{
                        color:
                          (row.worsening_risk ?? 0) >= 0.5
                            ? "var(--crit)"
                            : (row.worsening_risk ?? 0) >= 0.25
                              ? "var(--warn)"
                              : undefined,
                      }}
                    >
                      {fmt.pct(row.worsening_risk, 0)}
                    </td>
                    <td
                      className="num"
                      style={{
                        color:
                          (row.adherence_pct ?? 100) < 40
                            ? "var(--crit)"
                            : (row.adherence_pct ?? 100) < 70
                              ? "var(--warn)"
                              : "var(--ok)",
                      }}
                    >
                      {fmt.pct100(row.adherence_pct, 0)}
                    </td>
                    <td>
                      <div className="row row--tight">
                        <span className="mono meta">{row.diary_days_14}d</span>
                        {row.diary_trend !== null && (
                          <span
                            className="mono"
                            style={{
                              fontSize: "var(--fs-micro)",
                              color: row.diary_trend >= 1 ? "var(--crit)" : row.diary_trend <= -0.5 ? "var(--ok)" : "var(--ink-4)",
                            }}
                          >
                            {fmt.signed(row.diary_trend, 1)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="num meta">{fmt.ago(row.last_assessment)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* -- triage reasoning ------------------------------------------------ */}
      <Panel title="Why this order" bracketed>
        <div className="stack stack-3">
          <p className="meta">
            Priority is a weighted score, not a black box. Safety flags dominate deliberately: an urgent red flag
            contributes up to 40 points, while a maximal THI contributes 14. That ordering is a clinical judgement
            encoded in the ranking, and it is visible so it can be argued with.
          </p>
          {rows.slice(0, 6).map((row) => (
            <div key={row.patient_id} className="row row--top row--tight">
              <span
                className="mono"
                style={{ minWidth: 34, fontWeight: 700, color: row.triage_score >= 60 ? "var(--crit)" : "var(--ink-3)" }}
              >
                {row.triage_score.toFixed(0)}
              </span>
              <strong style={{ fontSize: "var(--fs-tiny)", minWidth: 130 }}>{row.full_name}</strong>
              <span className="meta" style={{ flex: 1 }}>
                {row.triage_reasons.length ? row.triage_reasons.join(" · ") : "No priority drivers — routine review."}
              </span>
            </div>
          ))}
        </div>
      </Panel>

      {/* -- cohort ---------------------------------------------------------- */}
      {cohort.data && cohort.data.n_assessed > 0 && (
        <Panel title="Service analytics" bracketed>
          <div className="grid grid-3">
            <div className="stack stack-2">
              <span className="label">THI distribution</span>
              <DistributionBars data={cohort.data.thi.distribution} tone="signal" />
            </div>
            <div className="stack stack-2">
              <span className="label">Tinnitus pitch</span>
              <DistributionBars data={cohort.data.pitch_hz.distribution} tone="data" />
              <span className="meta dim">median {fmt.hzFull(cohort.data.pitch_hz.median)}</span>
            </div>
            <div className="stack stack-2">
              <span className="label">Hearing grade</span>
              <DistributionBars data={cohort.data.hearing.distribution} tone="data" />
            </div>
          </div>
          <p className="meta" style={{ marginTop: "var(--s4)" }}>
            {cohort.data.research_note}
          </p>
        </Panel>
      )}

      {/* -- alerts + appointments ------------------------------------------ */}
      <div className="grid grid-2">
        <Panel title="All open alerts" bracketed>
          {alerts.loading ? (
            <Loading rows={3} />
          ) : (alerts.data ?? []).length === 0 ? (
            <EmptyState title="No open alerts" body="Nothing needs your attention right now." />
          ) : (
            <div className="stack stack-3">
              {(alerts.data ?? []).map((alert) => (
                <div key={alert.id} className="stack stack-1">
                  <div className="row row--between">
                    <div className="row row--tight" style={{ minWidth: 0 }}>
                      <Chip tone={alert.severity === "critical" ? "crit" : alert.severity === "warning" ? "warn" : "info"} dot>
                        {alert.severity}
                      </Chip>
                      <strong style={{ fontSize: "var(--fs-tiny)" }}>{alert.title}</strong>
                    </div>
                    <button type="button" className="btn btn--sm btn--ghost" onClick={() => acknowledge(alert.id)}>
                      ✓
                    </button>
                  </div>
                  <span className="meta">
                    {alert.patient_name} · {fmt.ago(alert.created_at)} · {alert.kind}
                  </span>
                  <Disclosure summary="Detail">
                    <p className="meta">{alert.detail}</p>
                  </Disclosure>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Upcoming appointments" bracketed>
          {(appointments.data ?? []).length === 0 ? (
            <EmptyState title="Nothing scheduled" />
          ) : (
            <div className="stack stack-2">
              {(appointments.data ?? []).slice(0, 8).map((appointment) => (
                <div key={appointment.id} className="row row--between">
                  <div className="stack stack-1" style={{ minWidth: 0 }}>
                    <strong style={{ fontSize: "var(--fs-tiny)" }}>{appointment.patient_name}</strong>
                    <span className="meta">
                      {fmt.titleCase(appointment.kind)} · {fmt.titleCase(appointment.modality)}
                    </span>
                  </div>
                  <span className="mono meta nowrap">{fmt.dateTime(appointment.scheduled_for)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
