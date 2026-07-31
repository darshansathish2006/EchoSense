/**
 * Clinician view of one patient.
 *
 * The trajectory chart comes first, because the question a clinician actually has
 * at follow-up is "is this working?", and the answer is a direction, not a number.
 * The AI note draft is explicitly a draft: it is offered pre-filled into an
 * editable field with a signature step, never filed automatically.
 */

import { Suspense, lazy, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { useSession } from "../state/session";
import {
  Chip,
  Disclosure,
  EmptyState,
  ErrorState,
  Field,
  Loading,
  Modal,
  Panel,
  Readout,
  UrgencyChip,
  fmt,
  useAsync,
} from "../components/ui";
import { Audiogram, ChartLegend, ShapWaterfall, TrendChart } from "../components/charts";

// Three.js only loads when a clinician actually opens a record.
const EarModel = lazy(() => import("../components/EarModel"));

export default function PatientRecord() {
  const { id } = useParams<{ id: string }>();
  const patientId = Number(id);
  const navigate = useNavigate();
  const actAsPatient = useSession((s) => s.actAsPatient);
  const toast = useSession((s) => s.toast);

  const overview = useAsync(() => api.clinician.overview(patientId), [patientId]);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteBody, setNoteBody] = useState("");
  const [noteCodes, setNoteCodes] = useState<any[]>([]);
  const [savingNote, setSavingNote] = useState(false);
  const [apptOpen, setApptOpen] = useState(false);
  const [apptWhen, setApptWhen] = useState("");
  const [apptKind, setApptKind] = useState("follow_up");

  // Scope the API client to this patient so the assessment/therapy endpoints work.
  useEffect(() => {
    if (overview.data?.patient) {
      actAsPatient(patientId, overview.data.patient.full_name);
    }
  }, [overview.data, patientId, actAsPatient]);

  const latestId = overview.data?.latest_assessment_id ?? null;
  const analysis = useAsync(
    () => (latestId ? api.assessments.analysis(latestId) : Promise.resolve(null)),
    [latestId]
  );

  async function draftNote() {
    if (!latestId) return;
    try {
      const draft = await api.reports.noteDraft(latestId);
      setNoteBody(
        `SUBJECTIVE\n${draft.subjective}\n\nOBJECTIVE\n${draft.objective}\n\nASSESSMENT\n${draft.assessment}\n\nPLAN\n${draft.plan}`
      );
      setNoteCodes(draft.icd11_codes ?? []);
      setNoteOpen(true);
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not draft a note.", "crit");
    }
  }

  async function saveNote() {
    setSavingNote(true);
    try {
      await api.clinician.createNote({
        patient_id: patientId,
        body: noteBody,
        icd11_codes: noteCodes,
        ai_draft: false,
      });
      await overview.reload();
      setNoteOpen(false);
      toast("Note signed and filed.", "ok");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not save the note.", "crit");
    } finally {
      setSavingNote(false);
    }
  }

  async function bookAppointment() {
    if (!apptWhen) return;
    try {
      await api.clinician.createAppointment({
        patient_id: patientId,
        scheduled_for: new Date(apptWhen).toISOString(),
        kind: apptKind,
        modality: "teleaudiology",
        notes: "Booked from the patient record.",
      });
      setApptOpen(false);
      toast("Appointment booked.", "ok");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not book.", "crit");
    }
  }

  async function approvePlan(prescriptionId: number) {
    try {
      await api.therapy.approve(prescriptionId);
      await overview.reload();
      toast("Plan approved — it is no longer flagged as an AI draft.", "ok");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not approve.", "crit");
    }
  }

  if (overview.loading) return <Loading label="Loading patient record" rows={5} />;
  if (overview.error) return <ErrorState error={overview.error} retry={overview.reload} />;
  if (!overview.data) return null;

  const { patient, trajectory, thi_change, prescriptions, alerts, notes } = overview.data;
  const detail = analysis.data?.analysis;
  const prediction = detail?.prediction;
  const openAlerts = alerts.filter((a: any) => !a.acknowledged_at);
  const activePlan = prescriptions.find((p: any) => p.active);

  return (
    <div className="stack stack-6">
      <header className="row row--between row--top">
        <div className="stack stack-2">
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => navigate("/clinic")}>
            ← Caseload
          </button>
          <div className="stack stack-1">
            <span className="label label--signal">Patient record</span>
            <h1>{patient.full_name}</h1>
            <div className="row row--tight">
              <Chip tone="ghost">{patient.mrn}</Chip>
              {patient.age && <Chip tone="ghost">{patient.age} y</Chip>}
              {patient.sex && <Chip tone="ghost">{patient.sex}</Chip>}
              {patient.laterality && <Chip tone="ghost">{patient.laterality}</Chip>}
              {patient.duration_months && <Chip tone="ghost">{fmt.months(patient.duration_months)}</Chip>}
              {patient.pulsatile && <Chip tone="crit">pulsatile</Chip>}
              {patient.hyperacusis && <Chip tone="warn">hyperacusis</Chip>}
              {patient.somatic_modulation && <Chip tone="info">somatic</Chip>}
              {patient.consent_research && <Chip tone="ok">research consent</Chip>}
            </div>
          </div>
        </div>
        <div className="row row--tight">
          <button type="button" className="btn btn--sm" onClick={() => setApptOpen(true)}>
            Book follow-up
          </button>
          <button type="button" className="btn btn--sm" onClick={draftNote} disabled={!latestId}>
            Draft note
          </button>
          <button type="button" className="btn btn--sm btn--primary" onClick={() => navigate("/results")}>
            Full report
          </button>
        </div>
      </header>

      {/* -- alerts ---------------------------------------------------------- */}
      {openAlerts.length > 0 && (
        <Panel tone="crit" title={`${openAlerts.length} open alert${openAlerts.length > 1 ? "s" : ""}`} bracketed>
          <div className="stack stack-3">
            {openAlerts.map((alert: any) => (
              <div key={alert.id} className="stack stack-1">
                <div className="row row--tight">
                  <UrgencyChip urgency={alert.evidence?.urgency ?? (alert.severity === "critical" ? "urgent" : "soon")} />
                  <strong style={{ fontSize: "var(--fs-small)" }}>{alert.title}</strong>
                  <span className="meta">{fmt.ago(alert.created_at)}</span>
                </div>
                <p className="meta">{alert.detail}</p>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* -- headline metrics ------------------------------------------------ */}
      <div className="grid grid-4">
        <Panel tight>
          <Readout
            label="Current THI"
            value={trajectory.at(-1)?.thi ?? "—"}
            unit="/100"
            size="md"
            tone={(trajectory.at(-1)?.thi ?? 0) >= 58 ? "crit" : (trajectory.at(-1)?.thi ?? 0) >= 38 ? "warn" : "ok"}
            note={trajectory.at(-1)?.thi_grade}
          />
        </Panel>
        <Panel tight>
          <Readout
            label="Change from baseline"
            value={thi_change ? fmt.signed(thi_change.delta, 0) : "—"}
            unit="pts"
            size="md"
            tone={
              thi_change?.direction === "improved" ? "ok" : thi_change?.direction === "worsened" ? "crit" : undefined
            }
            note={thi_change ? `${thi_change.direction}${thi_change.clinically_significant ? " (significant)" : ""}` : undefined}
          />
        </Panel>
        <Panel tight>
          <Readout
            label="Worsening risk"
            value={fmt.pct(prediction?.outputs?.worsening_risk, 0)}
            size="md"
            tone={
              (prediction?.outputs?.worsening_risk ?? 0) >= 0.5
                ? "crit"
                : (prediction?.outputs?.worsening_risk ?? 0) >= 0.25
                  ? "warn"
                  : "ok"
            }
            note={fmt.titleCase(prediction?.outputs?.risk_band)}
          />
        </Panel>
        <Panel tight>
          <Readout
            label="Assessments"
            value={overview.data.assessment_count}
            size="md"
            note={`last ${fmt.ago(trajectory.at(-1)?.date)}`}
          />
        </Panel>
      </div>

      {thi_change && (
        <Panel tone={thi_change.direction === "improved" ? "ok" : thi_change.direction === "worsened" ? "crit" : "info"} tight>
          <p style={{ fontSize: "var(--fs-small)" }}>
            THI has moved from <strong>{thi_change.baseline}</strong> to <strong>{thi_change.current}</strong> (
            {fmt.signed(thi_change.delta, 0)} points). {thi_change.note}
          </p>
        </Panel>
      )}

      {/* -- trajectory ------------------------------------------------------ */}
      <Panel title="Trajectory" bracketed>
        {trajectory.length < 2 ? (
          <EmptyState title="Only one assessment on record" body="A second assessment is needed before change can be measured." />
        ) : (
          <div className="stack stack-3">
            <TrendChart
              points={trajectory}
              height={260}
              yMax={100}
              yLabel="score"
              series={[
                { key: "thi", label: "THI", color: "var(--signal)", width: 2.6, dots: true },
                { key: "tri", label: "TRI", color: "var(--data)", width: 2, dots: true },
                { key: "psqi", label: "PSQI", color: "var(--warn)", width: 1.3, dashed: true, dots: true },
                { key: "gad7", label: "GAD-7", color: "var(--info)", width: 1.3, dashed: true, dots: true },
              ]}
            />
            <ChartLegend
              items={[
                { label: "THI /100", color: "var(--signal)" },
                { label: "TRI /100", color: "var(--data)" },
                { label: "PSQI /21", color: "var(--warn)", dashed: true },
                { label: "GAD-7 /21", color: "var(--info)", dashed: true },
              ]}
            />
            <div className="scroll-x">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th className="num">THI</th>
                    <th className="num">TRI</th>
                    <th className="num">PSQI</th>
                    <th className="num">GAD-7</th>
                    <th className="num">PSS-10</th>
                    <th className="num">Pitch</th>
                    <th className="num">MML</th>
                    <th className="num">PTA</th>
                  </tr>
                </thead>
                <tbody>
                  {trajectory.map((point: any) => (
                    <tr key={point.assessment_id}>
                      <td>{fmt.date(point.date)}</td>
                      <td className="num">{point.thi ?? "—"}</td>
                      <td className="num">{fmt.num(point.tri, 0)}</td>
                      <td className="num">{point.psqi ?? "—"}</td>
                      <td className="num">{point.gad7 ?? "—"}</td>
                      <td className="num">{point.pss10 ?? "—"}</td>
                      <td className="num">{point.pitch_hz ? fmt.hz(point.pitch_hz) : "—"}</td>
                      <td className="num">{fmt.db(point.mml_db_sl, 1)}</td>
                      <td className="num">{fmt.db(point.pta_better, 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Panel>

      {/* -- audiogram + XAI ------------------------------------------------- */}
      <div className="grid grid-sidebar" style={{ ["--aside" as string]: "380px" }}>
        <div className="stack stack-5">
          {analysis.data?.assessment && (
            <Panel title="Latest audiogram" bracketed>
              <Audiogram
                audiogram={analysis.data.assessment.audiogram}
                pitchHz={analysis.data.assessment.pitch_match_hz}
                notchHz={analysis.data.assessment.audiometric_notch_hz}
                height={310}
              />
              <div className="grid grid-4" style={{ marginTop: "var(--s4)" }}>
                <Readout label="Pitch" value={fmt.hz(analysis.data.assessment.pitch_match_hz)} unit="Hz" size="sm" tone="signal" />
                <Readout label="Loudness" value={fmt.db(analysis.data.assessment.loudness_match_db_sl, 1)} unit="dB SL" size="sm" />
                <Readout label="MML" value={fmt.db(analysis.data.assessment.mml_db_sl, 1)} unit="dB SL" size="sm" tone="data" />
                <Readout
                  label="RI"
                  value={analysis.data.assessment.ri_category ?? "—"}
                  size="sm"
                  tone={analysis.data.assessment.ri_category === "Rebound" ? "crit" : undefined}
                />
              </div>
            </Panel>
          )}

          {prediction && Object.keys(prediction.explanations ?? {}).length > 0 && (
            <Panel title="Model attribution" bracketed>
              <div className="stack stack-5">
                {["worsening_risk", "therapy_response"].map((target) => {
                  const explanation = prediction.explanations[target];
                  if (!explanation) return null;
                  return (
                    <div key={target} className="stack stack-2">
                      <span className="label label--signal">
                        {target === "worsening_risk" ? "Risk of worsening (6 months)" : "Sound therapy response"}
                      </span>
                      <ShapWaterfall
                        drivers={explanation.drivers.slice(0, 7)}
                        baseline={explanation.baseline}
                        prediction={explanation.prediction}
                        asPercent
                      />
                      {prediction.narratives?.[target] && <p className="meta">{prediction.narratives[target]}</p>}
                    </div>
                  );
                })}
                <p className="meta dim">
                  {prediction.explanations[Object.keys(prediction.explanations)[0]]?.method}
                </p>
              </div>
            </Panel>
          )}

          {/* -- notes -------------------------------------------------------- */}
          <Panel title="Clinical notes" bracketed>
            {notes.length === 0 ? (
              <EmptyState title="No notes yet" action={<button type="button" className="btn btn--sm" onClick={draftNote}>Draft one</button>} />
            ) : (
              <div className="stack stack-4">
                {notes.map((note: any) => (
                  <div key={note.id} className="stack stack-1">
                    <div className="row row--tight">
                      <span className="mono meta">{fmt.dateTime(note.created_at)}</span>
                      {note.ai_draft && <Chip tone="warn">AI draft</Chip>}
                    </div>
                    <p style={{ fontSize: "var(--fs-small)", whiteSpace: "pre-wrap" }}>{note.body}</p>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>

        {/* -- sidebar -------------------------------------------------------- */}
        <div className="stack stack-5">
          <Panel title="History" headPlain tight>
            <div className="stack stack-2">
              <Readout label="Character" value={patient.tinnitus_character ?? "—"} size="sm" />
              <Readout label="Onset" value={fmt.date(patient.onset_date)} size="sm" note={fmt.months(patient.duration_months)} />
              <Readout label="Noise exposure" value={patient.noise_exposure_years ?? "—"} unit="years" size="sm" />
              <Readout label="Hearing aids" value={patient.hearing_aid_use ? "Yes" : "No"} size="sm" />
              {patient.comorbidities?.length > 0 && (
                <div className="stack stack-1">
                  <span className="label">Comorbidities</span>
                  <div className="row row--tight">
                    {patient.comorbidities.map((c: string) => (
                      <Chip key={c} tone="ghost">
                        {c}
                      </Chip>
                    ))}
                  </div>
                </div>
              )}
              {patient.medications?.length > 0 && (
                <div className="stack stack-1">
                  <span className="label">Medication</span>
                  {patient.medications.map((m: string) => (
                    <span key={m} className="meta">
                      {m}
                    </span>
                  ))}
                </div>
              )}
              {patient.etiology_notes && (
                <Disclosure summary="History notes">
                  <p className="meta">{patient.etiology_notes}</p>
                </Disclosure>
              )}
            </div>
          </Panel>

          <Panel
            title="Therapy plan"
            headPlain
            tight
            aside={
              activePlan ? (
                <Chip tone={activePlan.approved_by_id ? "ok" : "warn"} dot>
                  {activePlan.approved_by_id ? "approved" : "AI draft"}
                </Chip>
              ) : undefined
            }
          >
            {!activePlan ? (
              <EmptyState title="No active plan" />
            ) : (
              <div className="stack stack-3">
                <Readout
                  label={`Revision ${activePlan.revision}`}
                  value={activePlan.daily_minutes_target}
                  unit="min/day"
                  size="sm"
                  tone="signal"
                  note={`${activePlan.blocks} blocks · ${fmt.ago(activePlan.created_at)}`}
                />
                <Disclosure summary="Clinical reasoning" count={activePlan.rationale?.length}>
                  <ol className="stack stack-1" style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-tiny)" }}>
                    {(activePlan.rationale ?? []).map((reason: string, i: number) => (
                      <li key={i}>{reason}</li>
                    ))}
                  </ol>
                </Disclosure>
                {!activePlan.approved_by_id && (
                  <button
                    type="button"
                    className="btn btn--primary btn--sm btn--block"
                    onClick={() => approvePlan(activePlan.id)}
                  >
                    Approve this plan
                  </button>
                )}
                <button type="button" className="btn btn--sm btn--block btn--ghost" onClick={() => navigate("/therapy")}>
                  Open the player as this patient
                </button>
              </div>
            )}
          </Panel>

          <Panel title="Plan history" headPlain tight>
            <div className="stack stack-1">
              {prescriptions.map((p: any) => (
                <div key={p.id} className="row row--between">
                  <span className="meta">
                    Rev {p.revision} · {fmt.date(p.created_at)}
                  </span>
                  <span className="mono meta">{p.daily_minutes_target}m</span>
                </div>
              ))}
            </div>
          </Panel>

          {/* The cochlea belongs on the record, not one click away: the point of
              it is to be on screen while the clinician is talking the patient
              through their own thresholds. */}
          <Panel title="Their cochlea" headPlain tight>
            <Suspense fallback={<Loading label="Loading 3D model" rows={2} />}>
              <EarModel
                thresholds={overview.data.ear_model?.thresholds}
                pitchHz={overview.data.ear_model?.pitch_match_hz}
                ear={overview.data.ear_model?.ear}
                height={260}
              />
            </Suspense>
            <p className="meta" style={{ marginTop: "var(--s2)" }}>
              Drag to rotate. Hair cells are placed by the Greenwood function and coloured by this
              patient's own thresholds; the marker is their matched percept.
            </p>
          </Panel>

          <Panel title="Patient screens" headPlain tight>
            <div className="stack stack-2">
              <p className="meta">
                Open the patient-facing app scoped to this record — useful for walking a patient through their own
                plan on a call.
              </p>
              {[
                ["/", "Overview"],
                ["/therapy", "Therapy"],
                ["/support", "Support chat"],
                ["/consultation", "Doctor consultation"],
              ].map(([to, label]) => (
                <button key={to} type="button" className="btn btn--sm btn--block btn--ghost" onClick={() => navigate(to)}>
                  {label}
                </button>
              ))}
            </div>
          </Panel>
        </div>
      </div>

      {/* -- modals ---------------------------------------------------------- */}
      <Modal
        open={noteOpen}
        onClose={() => setNoteOpen(false)}
        title="Clinical note"
        footer={
          <>
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setNoteOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn--sm btn--primary" onClick={saveNote} disabled={savingNote || !noteBody.trim()}>
              {savingNote ? "Filing…" : "Sign and file"}
            </button>
          </>
        }
      >
        <div className="stack stack-3">
          <Panel tone="warn" tight>
            <p className="meta">
              This is an AI-generated draft in SOAP format. Edit it, verify every code marked{" "}
              <strong>verify</strong>, and sign. It is not filed until you do.
            </p>
          </Panel>
          {noteCodes.length > 0 && (
            <div className="row row--tight">
              {noteCodes.map((code: any) => (
                <Chip key={code.code} tone={code.verify ? "warn" : "ghost"}>
                  {code.code} {code.verify ? "· verify" : ""}
                </Chip>
              ))}
            </div>
          )}
          <textarea
            className="textarea mono"
            style={{ minHeight: 320, fontSize: "var(--fs-tiny)" }}
            value={noteBody}
            onChange={(e) => setNoteBody(e.target.value)}
          />
        </div>
      </Modal>

      <Modal
        open={apptOpen}
        onClose={() => setApptOpen(false)}
        title="Book a follow-up"
        footer={
          <button type="button" className="btn btn--sm btn--primary" onClick={bookAppointment} disabled={!apptWhen}>
            Book
          </button>
        }
      >
        <div className="stack stack-3">
          <Field label="When">
            <input className="input" type="datetime-local" value={apptWhen} onChange={(e) => setApptWhen(e.target.value)} />
          </Field>
          <Field label="Kind">
            <select className="select" value={apptKind} onChange={(e) => setApptKind(e.target.value)}>
              <option value="follow_up">Follow-up</option>
              <option value="review">Therapy review</option>
              <option value="reassessment">Reassessment</option>
              <option value="counselling">Counselling</option>
            </select>
          </Field>
          {activePlan && (
            <p className="meta">
              The current plan suggests review in {activePlan.review_after_days ?? 28} days.
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
