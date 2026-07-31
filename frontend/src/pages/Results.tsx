/**
 * Full clinical report, print-ready.
 *
 * Also the home of the explainability panel. The Shapley waterfall is the reason
 * this page exists: a clinician asked to act on a "62% worsening risk" needs to
 * see which of *this* patient's values produced it, and to be able to disagree
 * with the reasoning. Global feature importance cannot support that conversation.
 */

import { useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { useSession } from "../state/session";
import {
  Chip,
  Disclosure,
  EmptyState,
  ErrorState,
  Loading,
  Meter,
  Modal,
  Panel,
  Readout,
  UrgencyChip,
  fmt,
  useAsync,
} from "../components/ui";
import { Audiogram, Fingerprint, RadialGauge, RiCurve, ShapWaterfall, TrendChart } from "../components/charts";

const TARGET_LABELS: Record<string, { label: string; asPercent: boolean; unit: string }> = {
  worsening_risk: { label: "Risk of worsening within 6 months", asPercent: true, unit: "" },
  therapy_response: { label: "Likelihood of responding to sound therapy", asPercent: true, unit: "" },
  thi_6mo: { label: "Projected THI at 6 months", asPercent: false, unit: " pts" },
  distress_class: { label: "Current distress band", asPercent: true, unit: "" },
  dominant_hz: { label: "Predicted dominant frequency", asPercent: false, unit: " oct" },
  loudness_db_sl: { label: "Predicted perceived loudness", asPercent: false, unit: " dB" },
};

export default function Results() {
  const session = useSession((s) => s.session);
  const toast = useSession((s) => s.toast);
  const isClinician = session?.role !== "patient";

  const assessments = useAsync(() => api.assessments.list(), []);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const completed = (assessments.data ?? []).filter((a) => a.status === "complete");
  const activeId = selectedId ?? completed[0]?.id ?? null;

  const report = useAsync(
    () => (activeId ? api.reports.clinical(activeId) : Promise.resolve(null)),
    [activeId]
  );
  const analysis = useAsync(
    () => (activeId ? api.assessments.analysis(activeId) : Promise.resolve(null)),
    [activeId]
  );

  const [explainTarget, setExplainTarget] = useState<string | null>(null);
  const [fhirOpen, setFhirOpen] = useState(false);
  const [whatIf, setWhatIf] = useState<Record<string, number>>({});
  const [whatIfResult, setWhatIfResult] = useState<any>(null);
  const [whatIfBusy, setWhatIfBusy] = useState(false);

  if (assessments.loading) return <Loading label="Loading your assessments" rows={4} />;
  if (assessments.error) return <ErrorState error={assessments.error} retry={assessments.reload} />;

  if (!completed.length) {
    return (
      <Panel bracketed>
        <EmptyState
          title="No completed assessment yet"
          body="Finish an assessment and your full report, projections and explanations appear here."
          action={
            <Link className="btn btn--primary" to="/assessment">
              Start an assessment
            </Link>
          }
        />
      </Panel>
    );
  }

  const data = report.data;
  const detail = analysis.data?.analysis;
  const prediction = detail?.prediction;
  const outputs = prediction?.outputs ?? {};
  const tri = detail?.derived?.tri;

  // Trajectory across all completed assessments.
  const trajectory = completed
    .slice()
    .reverse()
    .map((a) => ({
      date: a.created_at,
      thi: a.thi_score,
      psqi: a.psqi_score,
      gad7: a.gad7_score,
      tri: a.derived?.tri?.score ?? null,
    }));

  async function runWhatIf() {
    if (!activeId || Object.keys(whatIf).length === 0) return;
    setWhatIfBusy(true);
    try {
      setWhatIfResult(await api.ml.whatIf(whatIf, activeId));
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Counterfactual failed.", "crit");
    } finally {
      setWhatIfBusy(false);
    }
  }

  return (
    <div className="stack stack-6">
      <header className="row row--between no-print">
        <div className="stack stack-1">
          <span className="label label--signal">Report</span>
          <h1>Assessment report</h1>
          <p className="meta">
            {completed.length} completed assessment{completed.length > 1 ? "s" : ""} on record
          </p>
        </div>
        <div className="row row--tight">
          {completed.length > 1 && (
            <select
              className="select"
              style={{ width: "auto" }}
              value={activeId ?? ""}
              onChange={(e) => setSelectedId(Number(e.target.value))}
            >
              {completed.map((a) => (
                <option key={a.id} value={a.id}>
                  {fmt.date(a.created_at)} — THI {a.thi_score ?? "—"}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn btn--sm" onClick={() => setFhirOpen(true)}>
            FHIR export
          </button>
          <button type="button" className="btn btn--sm btn--primary" onClick={() => window.print()}>
            Print / PDF
          </button>
        </div>
      </header>

      {report.loading || analysis.loading ? (
        <Loading label="Assembling report" rows={5} />
      ) : report.error ? (
        <ErrorState error={report.error} retry={report.reload} />
      ) : !data || !detail ? null : (
        <>
          {/* -- document header ------------------------------------------- */}
          <Panel bracketed>
            <div className="row row--between row--top">
              <div className="stack stack-2">
                <h2 className="serif" style={{ fontFamily: "var(--font-serif)" }}>
                  {data.meta.title}
                </h2>
                <div className="row row--tight">
                  <Chip tone="ghost">{data.patient.mrn}</Chip>
                  <Chip tone="ghost">
                    {data.patient.age ? `${data.patient.age} y` : "age unknown"} · {data.patient.sex ?? "—"}
                  </Chip>
                  <Chip tone="ghost">assessed {fmt.date(data.meta.assessment_date)}</Chip>
                  {data.meta.model_version && <Chip tone="ghost">{data.meta.model_version}</Chip>}
                </div>
              </div>
              <div className="stack stack-1 right">
                <span className="label">Generated</span>
                <span className="mono meta">{fmt.dateTime(data.meta.generated_at)}</span>
              </div>
            </div>

            <hr className="rule" />

            <p className="lead" style={{ fontSize: "var(--fs-body)" }}>
              {data.summary.headline}
            </p>

            <div className="grid grid-2" style={{ marginTop: "var(--s4)" }}>
              <div className="stack stack-2">
                <span className="label">Findings</span>
                <ul className="stack stack-1" style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-small)" }}>
                  {data.summary.findings.map((finding: string, i: number) => (
                    <li key={i}>{finding}</li>
                  ))}
                </ul>
              </div>
              <div className="stack stack-2">
                <span className="label">Recommended actions</span>
                <ul className="stack stack-1" style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-small)" }}>
                  {data.summary.actions.map((action: string, i: number) => (
                    <li key={i}>{action}</li>
                  ))}
                </ul>
              </div>
            </div>
          </Panel>

          {/* -- safety ---------------------------------------------------- */}
          <Panel
            title="Safety screening"
            tone={data.safety.count === 0 ? "ok" : data.safety.highest_urgency === "routine" ? "info" : "crit"}
            aside={<UrgencyChip urgency={data.safety.highest_urgency} />}
            bracketed
          >
            {data.safety.count === 0 ? (
              <p style={{ fontSize: "var(--fs-small)" }}>{data.safety.summary}</p>
            ) : (
              <div className="stack stack-4">
                {data.safety.flags.map((flag: any) => (
                  <div key={flag.code} className="stack stack-1">
                    <div className="row row--tight">
                      <UrgencyChip urgency={flag.urgency} />
                      <strong style={{ fontSize: "var(--fs-small)" }}>{flag.title}</strong>
                      <Chip tone="ghost">{flag.pathway}</Chip>
                    </div>
                    <p className="meta">{flag.evidence}</p>
                    <p style={{ fontSize: "var(--fs-small)" }}>{flag.action}</p>
                  </div>
                ))}
                <p className="meta dim">
                  These checks are rule-based and run before and independently of the prediction models, so a
                  referral never depends on an ML artifact being available.
                </p>
              </div>
            )}
          </Panel>

          {/* -- measurements --------------------------------------------- */}
          <div className="grid grid-sidebar" style={{ ["--aside" as string]: "330px" }}>
            <div className="stack stack-5">
              <Panel title="Audiometry" bracketed>
                <Audiogram
                  audiogram={data.audiometry.raw}
                  pitchHz={data.psychoacoustics.pitch_match_hz}
                  notchHz={data.audiometry.audiometric_notch_hz}
                  height={330}
                />
                <div className="grid grid-4" style={{ marginTop: "var(--s4)" }}>
                  <Readout label="PTA right" value={fmt.db(data.audiometry.pta_right, 1)} unit="dB HL" size="sm" />
                  <Readout label="PTA left" value={fmt.db(data.audiometry.pta_left, 1)} unit="dB HL" size="sm" />
                  <Readout label="Asymmetry" value={fmt.db(data.audiometry.asymmetry_db, 1)} unit="dB" size="sm"
                    tone={(data.audiometry.asymmetry_db ?? 0) >= 15 ? "crit" : undefined} />
                  <Readout label="WHO grade" value={data.audiometry.who_grade ?? "—"} size="sm" />
                </div>
                <div className="grid grid-2" style={{ marginTop: "var(--s3)" }}>
                  <Readout label="Configuration (R)" value={data.audiometry.configuration_right ?? "—"} size="sm" />
                  <Readout label="Configuration (L)" value={data.audiometry.configuration_left ?? "—"} size="sm" />
                </div>
                {data.audiometry.notch && (
                  <Panel tone="warn" tight style={{ marginTop: "var(--s3)" }}>
                    <p className="meta">
                      Audiometric notch at {data.audiometry.notch.centre_hz} Hz, {data.audiometry.notch.depth_db} dB
                      deep with {data.audiometry.notch.recovery_db} dB recovery — the pattern associated with noise
                      exposure (Coles criteria).
                    </p>
                  </Panel>
                )}
                <Disclosure summary="Calibration provenance">
                  <div className="grid grid-2">
                    {Object.entries(data.audiometry.device_profile ?? {}).map(([key, value]) => (
                      <div key={key} className="row row--between">
                        <span className="meta">{fmt.titleCase(key)}</span>
                        <span className="mono dim" style={{ fontSize: "var(--fs-micro)" }}>
                          {String(value).slice(0, 40)}
                        </span>
                      </div>
                    ))}
                  </div>
                  <p className="meta" style={{ marginTop: "var(--s2)" }}>
                    Browser-based thresholds are screening estimates. They are comparable across sessions on the
                    same hardware but are not calibrated clinical audiometry.
                  </p>
                </Disclosure>
              </Panel>

              <Panel title="Psychoacoustic characterisation" bracketed>
                <div className="grid grid-4">
                  <Readout
                    label="Matched pitch"
                    value={fmt.hz(data.psychoacoustics.pitch_match_hz)}
                    unit="Hz"
                    size="md"
                    tone="signal"
                    note={
                      data.psychoacoustics.pitch_match_confidence !== null
                        ? `confidence ${fmt.pct(data.psychoacoustics.pitch_match_confidence, 0)}`
                        : undefined
                    }
                  />
                  <Readout
                    label="Loudness"
                    value={fmt.db(data.psychoacoustics.loudness_match_db_sl, 1)}
                    unit="dB SL"
                    size="md"
                  />
                  <Readout label="MML" value={fmt.db(data.psychoacoustics.mml_db_sl, 1)} unit="dB SL" size="md" tone="data" />
                  <Readout
                    label="Bandwidth"
                    value={fmt.titleCase(data.psychoacoustics.bandwidth)}
                    size="sm"
                  />
                </div>

                <hr className="rule" />

                <div className="grid grid-2">
                  <div className="stack stack-2">
                    <span className="label">Maskability</span>
                    <Readout
                      label=""
                      value={data.psychoacoustics.maskability?.category ?? "—"}
                      size="sm"
                      note={
                        data.psychoacoustics.maskability?.index !== null
                          ? `index ${fmt.num(data.psychoacoustics.maskability?.index, 2)}`
                          : undefined
                      }
                    />
                  </div>
                  <div className="stack stack-2">
                    <span className="label">Residual inhibition</span>
                    <Readout
                      label=""
                      value={data.psychoacoustics.residual_inhibition?.category ?? "—"}
                      size="sm"
                      tone={
                        data.psychoacoustics.residual_inhibition?.category === "Rebound"
                          ? "crit"
                          : ["Complete", "Partial"].includes(data.psychoacoustics.residual_inhibition?.category)
                            ? "ok"
                            : undefined
                      }
                    />
                  </div>
                </div>

                {data.psychoacoustics.residual_inhibition?.note && (
                  <p className="meta" style={{ marginTop: "var(--s3)" }}>
                    {data.psychoacoustics.residual_inhibition.note}
                  </p>
                )}

                {detail.derived?.residual_inhibition && analysis.data?.assessment && (
                  <div style={{ marginTop: "var(--s4)" }}>
                    <RiCurve
                      trace={(analysis.data.assessment as any).ri_trace ?? []}
                      depthPct={analysis.data.assessment.ri_depth_pct}
                      durationS={analysis.data.assessment.ri_duration_s}
                    />
                  </div>
                )}

                {(data.psychoacoustics.ldl_left !== null || data.psychoacoustics.ldl_right !== null) && (
                  <div className="grid grid-2" style={{ marginTop: "var(--s3)" }}>
                    <Readout label="LDL right" value={data.psychoacoustics.ldl_right ?? "—"} unit="dB HL" size="sm" />
                    <Readout label="LDL left" value={data.psychoacoustics.ldl_left ?? "—"} unit="dB HL" size="sm" />
                  </div>
                )}
              </Panel>

              {/* -- questionnaires ---------------------------------------- */}
              <Panel title="Validated instruments" bracketed>
                <div className="scroll-x">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Instrument</th>
                        <th className="num">Score</th>
                        <th>Grade</th>
                        <th>Interpretation</th>
                      </tr>
                    </thead>
                    <tbody>
                      {["thi", "psqi", "pss10", "gad7", "phq2"].map((key) => {
                        const score = data.questionnaires[key];
                        if (!score) return null;
                        return (
                          <tr key={key}>
                            <td>
                              <strong>{score.instrument}</strong>
                              {score.prorated && (
                                <span className="meta dim"> · prorated</span>
                              )}
                            </td>
                            <td className="num">
                              {score.score ?? "—"}
                              <span className="dim">/{score.max_score}</span>
                            </td>
                            <td>{score.grade ?? "—"}</td>
                            <td className="meta" style={{ maxWidth: 380 }}>
                              {score.interpretation}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {data.questionnaires.thi?.subscales && (
                  <div className="grid grid-3" style={{ marginTop: "var(--s4)" }}>
                    {["functional", "emotional", "catastrophic"].map((sub) => {
                      const value = data.questionnaires.thi.subscales[sub];
                      if (!value) return null;
                      return (
                        <div key={sub} className="stack stack-1">
                          <div className="row row--between">
                            <span className="label">{sub}</span>
                            <span className="mono meta">
                              {value.score ?? "—"}/{value.max}
                            </span>
                          </div>
                          <Meter
                            value={value.percent ?? 0}
                            tone={(value.percent ?? 0) >= 60 ? "crit" : (value.percent ?? 0) >= 35 ? "warn" : "ok"}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}

                {data.questionnaires.vas && (
                  <div className="grid grid-4" style={{ marginTop: "var(--s4)" }}>
                    {Object.entries(data.questionnaires.vas).map(([key, value]) => (
                      <Readout
                        key={key}
                        label={fmt.titleCase(key.replace("vas_", ""))}
                        value={value === null ? "—" : fmt.num(value as number, 1)}
                        unit="/10"
                        size="sm"
                      />
                    ))}
                  </div>
                )}

                {(data.questionnaires.thi?.flags ?? []).length > 0 && (
                  <Panel tone="crit" tight style={{ marginTop: "var(--s3)" }}>
                    <span className="label" style={{ color: "var(--crit)" }}>
                      Item-level flags
                    </span>
                    <p className="meta" style={{ marginTop: "var(--s1)" }}>
                      {data.questionnaires.thi.flags.join(", ").replace(/_/g, " ")} — maximal responses on the
                      hopelessness cluster warrant a psychological pathway independently of the total score.
                    </p>
                  </Panel>
                )}
              </Panel>

              {/* -- explainability ---------------------------------------- */}
              {prediction && Object.keys(prediction.explanations ?? {}).length > 0 && (
                <Panel title="Why the model says this" bracketed>
                  <div className="stack stack-5">
                    <p className="meta">
                      {prediction.explanations[Object.keys(prediction.explanations)[0]]?.method}. Attributions sum
                      exactly to the difference between the cohort baseline and this patient's prediction — the
                      chart cannot hide a contribution.
                    </p>

                    {["worsening_risk", "therapy_response", "thi_6mo"].map((target) => {
                      const explanation = prediction.explanations[target];
                      if (!explanation) return null;
                      const meta = TARGET_LABELS[target];
                      return (
                        <div key={target} className="stack stack-3">
                          <div className="row row--between row--baseline">
                            <span className="label label--signal">{meta?.label ?? target}</span>
                            <button
                              type="button"
                              className="btn btn--sm btn--ghost no-print"
                              onClick={() => setExplainTarget(target)}
                            >
                              Full attribution
                            </button>
                          </div>
                          <ShapWaterfall
                            drivers={explanation.drivers.slice(0, 6)}
                            baseline={explanation.baseline}
                            prediction={explanation.prediction}
                            asPercent={meta?.asPercent ?? false}
                            unit={meta?.unit ?? ""}
                          />
                          {prediction.narratives?.[target] && (
                            <p className="meta">{prediction.narratives[target]}</p>
                          )}
                        </div>
                      );
                    })}

                    <hr className="rule" />

                    <div className="stack stack-2">
                      <span className="label">Consistency checks</span>
                      {(prediction.consistency_checks ?? []).map((check) => (
                        <div key={check.check} className="row row--top row--tight">
                          <Chip tone={check.passed ? "ok" : "warn"} dot>
                            {check.passed ? "pass" : "review"}
                          </Chip>
                          <span className="meta" style={{ flex: 1 }}>
                            {check.detail}
                          </span>
                        </div>
                      ))}
                      <p className="meta dim">
                        Scored on {prediction.features_measured} of {prediction.features_total} features — missing
                        values are handled natively by the models rather than imputed.
                      </p>
                    </div>
                  </div>
                </Panel>
              )}

              {/* -- what-if (clinician only) ------------------------------ */}
              {isClinician && prediction && (
                <Panel title="Counterfactual" bracketed className="no-print">
                  <div className="stack stack-4">
                    <p className="meta">
                      Ask what the projection would be if a modifiable factor changed. This shows which lever
                      actually moves the number — a more useful question than the risk figure alone.
                    </p>
                    <div className="grid grid-3">
                      {[
                        { key: "pss10_score", label: "PSS-10", max: 40 },
                        { key: "psqi_score", label: "PSQI", max: 21 },
                        { key: "gad7_score", label: "GAD-7", max: 21 },
                      ].map((field) => (
                        <div key={field.key} className="stack stack-1">
                          <div className="row row--between">
                            <span className="label">{field.label}</span>
                            <span className="mono meta">
                              {whatIf[field.key] ?? (analysis.data?.assessment as any)?.[field.key] ?? "—"}
                            </span>
                          </div>
                          <input
                            className="fader fader--data"
                            type="range"
                            min={0}
                            max={field.max}
                            value={whatIf[field.key] ?? (analysis.data?.assessment as any)?.[field.key] ?? 0}
                            onChange={(e) =>
                              setWhatIf((prev) => ({ ...prev, [field.key]: Number(e.target.value) }))
                            }
                          />
                        </div>
                      ))}
                    </div>
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn--sm btn--primary"
                        onClick={runWhatIf}
                        disabled={whatIfBusy || Object.keys(whatIf).length === 0}
                      >
                        {whatIfBusy ? "Scoring…" : "Recompute"}
                      </button>
                      {whatIfResult && (
                        <button
                          type="button"
                          className="btn btn--sm btn--ghost"
                          onClick={() => {
                            setWhatIf({});
                            setWhatIfResult(null);
                          }}
                        >
                          Reset
                        </button>
                      )}
                    </div>

                    {whatIfResult && (
                      <div className="grid grid-3">
                        {["worsening_risk", "therapy_response", "thi_6mo"].map((key) => {
                          const before = whatIfResult.before[key];
                          const after = whatIfResult.after[key];
                          if (typeof before !== "number" || typeof after !== "number") return null;
                          const isPct = key !== "thi_6mo";
                          const improved = key === "therapy_response" ? after > before : after < before;
                          return (
                            <Readout
                              key={key}
                              label={TARGET_LABELS[key]?.label ?? key}
                              value={`${isPct ? fmt.pct(before, 0) : fmt.int(before)} → ${isPct ? fmt.pct(after, 0) : fmt.int(after)}`}
                              size="sm"
                              tone={Math.abs(after - before) < 1e-6 ? undefined : improved ? "ok" : "crit"}
                            />
                          );
                        })}
                        <p className="meta span-full">{whatIfResult.note}</p>
                      </div>
                    )}
                  </div>
                </Panel>
              )}
            </div>

            {/* -- sidebar ------------------------------------------------- */}
            <div className="stack stack-5">
              <Panel title="Composite index" headPlain tight>
                <div className="center stack stack-3">
                  <RadialGauge
                    value={tri?.score ?? null}
                    label="TRI"
                    sublabel={tri?.band}
                    tone={(tri?.score ?? 0) >= 60 ? "crit" : (tri?.score ?? 0) >= 40 ? "warn" : "data"}
                  />
                  <p className="meta">{tri?.recommended_intensity}</p>
                </div>
                {tri?.components && (
                  <Disclosure summary="Component breakdown">
                    <div className="stack stack-1">
                      {tri.components.map((component: any) => (
                        <div key={component.key} className="row row--between">
                          <span className="meta" style={{ minWidth: 0, flex: 1 }}>
                            {component.label}
                          </span>
                          <span className="mono dim" style={{ fontSize: "var(--fs-micro)" }}>
                            w{component.weight} ·{" "}
                            {component.contribution === null ? "n/a" : component.contribution.toFixed(1)}
                          </span>
                        </div>
                      ))}
                      <p className="meta dim" style={{ marginTop: "var(--s2)", fontSize: "var(--fs-micro)" }}>
                        Coverage {fmt.pct(tri.coverage, 0)} — the index is renormalised over the components that
                        were actually measured, so a missing questionnaire does not silently score as zero.
                      </p>
                    </div>
                  </Disclosure>
                )}
              </Panel>

              <Panel title="Spectral signature" headPlain tight>
                <div className="center">
                  <Fingerprint
                    signature={detail.derived?.spectral_signature}
                    pitchHz={data.psychoacoustics.pitch_match_hz}
                    size={215}
                  />
                </div>
              </Panel>

              {Object.keys(outputs).length > 0 && (
                <Panel title="Projections" headPlain tight>
                  <div className="stack stack-3">
                    <Readout
                      label="Predicted dominant frequency"
                      value={fmt.hz(outputs.dominant_hz)}
                      unit="Hz"
                      size="sm"
                      tone="data"
                      note="from the hearing profile alone"
                    />
                    <Readout
                      label="Predicted loudness"
                      value={fmt.db(outputs.loudness_db_sl, 1)}
                      unit="dB SL"
                      size="sm"
                    />
                    <Readout
                      label="Distress band"
                      value={fmt.titleCase(outputs.distress_class)}
                      size="sm"
                      note={
                        outputs.distress_class_confidence
                          ? `confidence ${fmt.pct(outputs.distress_class_confidence, 0)}`
                          : undefined
                      }
                    />
                    <hr className="rule rule--tight" />
                    <Readout
                      label="Worsening risk, 6 months"
                      value={fmt.pct(outputs.worsening_risk, 0)}
                      size="md"
                      tone={
                        (outputs.worsening_risk ?? 0) >= 0.5 ? "crit" : (outputs.worsening_risk ?? 0) >= 0.25 ? "warn" : "ok"
                      }
                      note={outputs.risk_action}
                    />
                    <Readout
                      label="Therapy response"
                      value={fmt.pct(outputs.therapy_response, 0)}
                      size="md"
                      tone={(outputs.therapy_response ?? 0) >= 0.5 ? "ok" : "warn"}
                    />
                    <Readout
                      label="Projected THI at 6 months"
                      value={fmt.int(outputs.thi_6mo)}
                      unit="/100"
                      size="md"
                      note={
                        prediction?.intervals?.thi_6mo
                          ? `80% interval ${fmt.int(prediction.intervals.thi_6mo.low)}–${fmt.int(prediction.intervals.thi_6mo.high)}`
                          : undefined
                      }
                    />
                    <Link className="btn btn--sm btn--block btn--ghost no-print" to="/model">
                      How good are these models?
                    </Link>
                  </div>
                </Panel>
              )}

              {/* -- coding ------------------------------------------------ */}
              <Panel title="Coding" headPlain tight>
                <div className="stack stack-2">
                  {data.coding.icd11.map((code: any) => (
                    <div key={code.code} className="stack stack-1">
                      <div className="row row--tight">
                        <span className="mono" style={{ fontSize: "var(--fs-small)", fontWeight: 700 }}>
                          {code.code}
                        </span>
                        {code.primary && <Chip tone="signal">primary</Chip>}
                        {code.verify && <Chip tone="warn">verify</Chip>}
                      </div>
                      <span className="meta">{code.title}</span>
                      <span className="meta dim" style={{ fontSize: "var(--fs-micro)" }}>
                        {code.rationale}
                      </span>
                    </div>
                  ))}
                  <p className="meta dim" style={{ fontSize: "var(--fs-micro)", marginTop: "var(--s2)" }}>
                    {data.coding.disclaimer}
                  </p>
                </div>
              </Panel>
            </div>
          </div>

          {/* -- trajectory ------------------------------------------------ */}
          {trajectory.length > 1 && (
            <Panel title="Trajectory" bracketed>
              <TrendChart
                points={trajectory}
                height={230}
                yMax={100}
                yLabel="score"
                series={[
                  { key: "thi", label: "THI", color: "var(--signal)", width: 2.4, dots: true },
                  { key: "tri", label: "TRI", color: "var(--data)", width: 1.8, dots: true },
                  { key: "psqi", label: "PSQI", color: "var(--warn)", width: 1.2, dashed: true, dots: true },
                ]}
              />
              <p className="meta" style={{ marginTop: "var(--s3)" }}>
                A change of 7 points or more on the THI is the accepted minimum clinically important difference —
                anything smaller is within measurement noise.
              </p>
            </Panel>
          )}

          {/* -- management plan ------------------------------------------- */}
          {data.management_plan?.program && (
            <Panel
              title="Management plan"
              aside={
                <Chip tone={data.management_plan.approved ? "ok" : "warn"} dot>
                  {data.management_plan.approved ? "clinician approved" : "AI draft"}
                </Chip>
              }
              bracketed
            >
              <div className="stack stack-4">
                <div className="grid grid-4">
                  <Readout label="Strategy" value={fmt.titleCase(data.management_plan.strategy)} size="sm" />
                  <Readout label="Daily target" value={data.management_plan.daily_minutes_target} unit="min" size="sm" tone="signal" />
                  <Readout label="Review in" value={data.management_plan.review_after_days} unit="days" size="sm" />
                  <Readout label="Revision" value={data.management_plan.revision ?? "—"} size="sm" />
                </div>

                <div className="scroll-x">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Block</th>
                        <th>Family</th>
                        <th>Schedule</th>
                        <th className="num">Minutes</th>
                        <th>Mechanism</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.management_plan.program.map((block: any) => (
                        <tr key={block.id}>
                          <td>
                            <strong>{block.title}</strong>
                          </td>
                          <td>{fmt.titleCase(block.family)}</td>
                          <td>{fmt.titleCase(block.schedule)}</td>
                          <td className="num">{block.minutes}</td>
                          <td className="meta" style={{ maxWidth: 340 }}>
                            {block.goal}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="stack stack-2">
                  <span className="label">Clinical reasoning</span>
                  <ol className="stack stack-1" style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-small)" }}>
                    {(data.management_plan.rationale ?? []).map((reason: string, i: number) => (
                      <li key={i}>{reason}</li>
                    ))}
                  </ol>
                </div>
              </div>
            </Panel>
          )}

          <Panel tone="sunken">
            <p className="meta">{data.disclaimer}</p>
          </Panel>
        </>
      )}

      {/* -- modals ---------------------------------------------------------- */}
      <Modal
        open={explainTarget !== null}
        onClose={() => setExplainTarget(null)}
        title={explainTarget ? (TARGET_LABELS[explainTarget]?.label ?? explainTarget) : ""}
      >
        {explainTarget && prediction?.explanations[explainTarget] && (
          <div className="stack stack-4">
            <ShapWaterfall
              drivers={prediction.explanations[explainTarget].drivers}
              baseline={prediction.explanations[explainTarget].baseline}
              prediction={prediction.explanations[explainTarget].prediction}
              asPercent={TARGET_LABELS[explainTarget]?.asPercent ?? false}
              unit={TARGET_LABELS[explainTarget]?.unit ?? ""}
            />
            <hr className="rule" />
            <div className="stack stack-2">
              <span className="label">Contribution by group</span>
              {prediction.explanations[explainTarget].group_contributions.map((group) => (
                <div key={group.group} className="stack stack-1">
                  <div className="row row--between">
                    <span className="meta">{fmt.titleCase(group.group)}</span>
                    <span className="mono meta">{group.share_pct}%</span>
                  </div>
                  <Meter value={group.share_pct} tone={group.contribution > 0 ? "crit" : "ok"} />
                </div>
              ))}
            </div>
            <p className="meta dim">
              {prediction.explanations[explainTarget].method}. Local-accuracy residual{" "}
              {prediction.explanations[explainTarget].local_accuracy_residual.toExponential(1)} — the attributions
              reconstruct the prediction to numerical precision.
            </p>
          </div>
        )}
      </Modal>

      <FhirModal open={fhirOpen} onClose={() => setFhirOpen(false)} assessmentId={activeId} />
    </div>
  );
}

/* ------------------------------------------------------------------------- */
function FhirModal({
  open,
  onClose,
  assessmentId,
}: {
  open: boolean;
  onClose(): void;
  assessmentId: number | null;
}) {
  const bundle = useAsync(
    () => (open && assessmentId ? api.reports.fhir(assessmentId) : Promise.resolve(null)),
    [open, assessmentId]
  );

  const counts: Record<string, number> = {};
  for (const entry of (bundle.data?.entry ?? []) as { resource: { resourceType: string } }[]) {
    const type = entry.resource.resourceType;
    counts[type] = (counts[type] ?? 0) + 1;
  }

  function download() {
    if (!bundle.data) return;
    const blob = new Blob([JSON.stringify(bundle.data, null, 2)], { type: "application/fhir+json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `echosense-fhir-${assessmentId}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="HL7 FHIR R4 export"
      footer={
        <button type="button" className="btn btn--primary btn--sm" onClick={download} disabled={!bundle.data}>
          Download bundle
        </button>
      }
    >
      {bundle.loading ? (
        <Loading label="Building bundle" />
      ) : bundle.error ? (
        <ErrorState error={bundle.error} retry={bundle.reload} />
      ) : bundle.data ? (
        <div className="stack stack-4">
          <p className="meta">
            A FHIR R4 <code>Bundle</code> for this encounter, ready to post to an EHR. Audiometric thresholds
            become one <code>Observation</code> per ear with a component per frequency; the risk model becomes a{" "}
            <code>RiskAssessment</code>; the therapy plan becomes a <code>CarePlan</code>.
          </p>
          <div className="grid grid-3">
            {Object.entries(counts).map(([type, count]) => (
              <Readout key={type} label={type} value={count} size="sm" />
            ))}
          </div>
          <Panel tone="sunken" tight>
            <p className="meta">
              Tinnitus psychoacoustics have no universal LOINC, so they are published under an EchoSense{" "}
              <code>CodeSystem</code> URI — which is what FHIR expects for locally-defined measures, rather than
              guessing at a standard code. ICD-11 codes that could not be verified are marked{" "}
              <code>provisional</code> in <code>verificationStatus</code>.
            </p>
          </Panel>
          <Disclosure summary="Raw JSON (first 2 kB)">
            <pre
              className="mono"
              style={{
                fontSize: "var(--fs-micro)",
                background: "var(--paper-sunken)",
                padding: "var(--s3)",
                borderRadius: "var(--radius)",
                border: "1px solid var(--line)",
                overflowX: "auto",
                maxHeight: 280,
              }}
            >
              {JSON.stringify(bundle.data, null, 2).slice(0, 2000)}…
            </pre>
          </Disclosure>
        </div>
      ) : null}
    </Modal>
  );
}
