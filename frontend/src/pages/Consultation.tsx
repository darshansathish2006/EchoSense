/**
 * Doctor consultation.
 *
 * The screen a patient opens when the question is "what is happening with my
 * care?" rather than "what are my numbers?". Everything here is about the
 * relationship with a human clinician: who they are, when you next see them,
 * what they wrote last time, and what you are supposed to do before then.
 *
 * It reads `/api/consultation`, which assembles the payload server-side from the
 * same `Appointment` and `ClinicalNote` rows the clinician console writes. The
 * two views deriving "your next appointment" independently is exactly how they
 * end up disagreeing, so only one of them derives it.
 *
 * Video consultations are real: an appointment carries a meeting link the
 * clinician sets, and the *server* decides whether the join button is live. See
 * `components/Appointment.tsx` for why that decision is not made here.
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
  Panel,
  Readout,
  UrgencyChip,
  fmt,
  useAsync,
} from "../components/ui";
import {
  AppointmentCard,
  APPOINTMENT_STATUS_TONE as STATUS_TONE,
  JoinButton,
  MODALITY_LABEL,
} from "../components/Appointment";
import DoctorPicker from "../components/DoctorPicker";
import {
  IconAlert,
  IconArrowRight,
  IconChat,
  IconCheck,
  IconClipboard,
  IconFile,
  IconPhone,
  IconTarget,
  IconUser,
  IconWave,
} from "../components/icons";

export default function Consultation() {
  const toast = useSession((s) => s.toast);
  const data = useAsync(() => api.consultation.get(), []);
  const [cancelling, setCancelling] = useState(false);

  async function cancel(appointmentId: number) {
    setCancelling(true);
    try {
      await api.consultation.cancel(appointmentId);
      toast("Appointment cancelled. The slot is free for someone else.", "info");
      await data.reload();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not cancel that appointment.", "crit");
    } finally {
      setCancelling(false);
    }
  }

  if (data.loading) return <Loading label="Loading your care record" rows={4} />;
  if (data.error) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return null;

  const consultation = data.data;
  const { clinician, upcoming, history, notes, recommendations, summary } = consultation;
  const next = upcoming[0] ?? null;

  return (
    <div className="stack stack-5">
      {/* -- page head ------------------------------------------------------ */}
      <header className="pagehead">
        <div className="pagehead__title">
          <span className="label label--signal">Your care</span>
          <h1 style={{ fontSize: "clamp(1.9rem, 4.5vw, 2.9rem)" }}>Doctor consultation</h1>
          <p className="meta">
            {clinician.assigned
              ? `Under the care of ${clinician.name}`
              : "Choose a doctor below to book your first consultation"}
          </p>
        </div>
        <Link className="btn btn--sm" to="/results">
          <IconFile size={15} />
          My report
        </Link>
      </header>

      {/* -- clinician + next appointment ----------------------------------- */}
      <div className="grid grid-2">
        <Panel tight>
          <div className="row row--tight row--top row--nowrap">
            <span className="iconbadge iconbadge--lg iconbadge--solid">
              <IconUser size={22} />
            </span>
            <div className="stack stack-1" style={{ minWidth: 0, flex: 1 }}>
              <span className="label">Your clinician</span>
              <strong style={{ fontSize: "var(--fs-body)", lineHeight: 1.2 }}>
                {clinician.name ?? "Not yet assigned"}
              </strong>
              <span className="meta">
                {clinician.assigned
                  ? clinician.specialization ?? "Audiology"
                  : "Book a consultation below and the doctor you choose becomes your clinician."}
              </span>
              {clinician.qualifications && <span className="meta dim">{clinician.qualifications}</span>}
            </div>
          </div>

          {clinician.assigned && (
            <>
              <hr className="rule rule--tight" />
              <dl className="factlist">
                <div>
                  <dt>Working days</dt>
                  <dd>{clinician.working_days_label ?? "—"}</dd>
                </div>
                <div>
                  <dt>Consultation hours</dt>
                  <dd>
                    {(clinician.working_hours ?? []).map((w) => `${w.start}–${w.end}`).join(" · ") || "—"}
                    <span className="factlist__note">{clinician.slot_minutes} minutes per consultation</span>
                  </dd>
                </div>
                <div>
                  <dt>Free today</dt>
                  <dd>
                    {clinician.works_today ? (
                      <>
                        {clinician.slots_remaining_today ?? 0}
                        <span className="factlist__unit">
                          {" "}
                          of {clinician.slots_today_total ?? 0} slots
                        </span>
                      </>
                    ) : (
                      "Not working today"
                    )}
                  </dd>
                </div>
              </dl>
              <hr className="rule rule--tight" />
              <div className="row row--tight">
                {clinician.email && (
                  <a className="btn btn--sm" href={`mailto:${clinician.email}`}>
                    <IconPhone size={14} />
                    Email {clinician.name?.split(" ").slice(-1)[0]}
                  </a>
                )}
                <Link className="btn btn--sm btn--ghost" to="/support">
                  <IconChat size={14} />
                  Ask the assistant
                </Link>
              </div>
              <p className="meta dim" style={{ marginTop: "var(--s2)", fontSize: "var(--fs-micro)" }}>
                Email is not monitored out of hours. If something is urgent, use the crisis lines on the
                Support screen.
              </p>
            </>
          )}
        </Panel>

        {next ? (
          <AppointmentCard
            appointment={next}
            clinicianName={clinician.name}
            specialization={clinician.specialization}
            action={
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                onClick={() => void cancel(next.id)}
                disabled={cancelling}
              >
                {cancelling ? "Cancelling…" : "Cancel"}
              </button>
            }
          />
        ) : (
          <Panel tight tone="sunken">
            <div className="row row--between row--nowrap" style={{ marginBottom: "var(--s3)" }}>
              <span className="label">Next appointment</span>
            </div>
            <p className="meta">
              Nothing booked. Choose a doctor below and pick a time that suits you.
            </p>
          </Panel>
        )}
      </div>

      {/* -- quick summary of where treatment stands ------------------------- */}
      <Panel title="Clinical summary" bracketed>
        <div className="grid grid-4">
          <Readout
            label="Tinnitus handicap"
            value={summary.thi_score ?? "—"}
            unit={summary.thi_score !== null ? "/100" : undefined}
            note={summary.thi_grade ?? "Not assessed"}
            size="md"
          />
          <Readout
            label="Hearing"
            value={summary.hearing_grade ?? "—"}
            note={summary.laterality ? `${fmt.titleCase(summary.laterality)} tinnitus` : "Not graded"}
            size="md"
          />
          <Readout
            label="Therapy plan"
            value={summary.plan_active ? "Active" : "None"}
            note={
              summary.plan_active
                ? `${summary.plan_blocks} sounds · ${summary.daily_minutes_target} min/day`
                : "Complete an assessment"
            }
            size="md"
          />
          <Readout
            label="Last assessed"
            value={summary.assessment_date ? fmt.date(summary.assessment_date) : "—"}
            note={summary.assessment_date ? fmt.ago(summary.assessment_date) : "No assessment on file"}
            size="md"
          />
        </div>
        <hr className="rule rule--tight" />
        <div className="row row--tight no-print">
          <Link className="btn btn--sm btn--ghost" to="/results">
            Full report
            <IconArrowRight size={14} />
          </Link>
          <Link className="btn btn--sm btn--ghost" to="/assessment">
            <IconClipboard size={14} />
            New assessment
          </Link>
        </div>
      </Panel>

      <div className="grid grid-sidebar" style={{ ["--aside" as string]: "340px" }}>
        <div className="stack stack-5">
          {/* -- treatment recommendations --------------------------------- */}
          <Panel title="Treatment recommendations" bracketed>
            {consultation.treatment_recommendations.length > 0 ? (
              <ul className="stack stack-3" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {consultation.treatment_recommendations.map((line, i) => (
                  <li key={i} className="row row--tight row--top row--nowrap">
                    <IconCheck
                      size={15}
                      style={{ color: "var(--ok-ink)", marginTop: 3, flex: "none" }}
                    />
                    <span style={{ fontSize: "var(--fs-small)", lineHeight: 1.6 }}>{line}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="meta">
                Your therapy plan has not been written yet. It is generated from your assessment
                measurements — <Link to="/assessment">start an assessment</Link> and the reasoning appears
                here.
              </p>
            )}
          </Panel>

          {/* -- consultation notes ---------------------------------------- */}
          <Panel title="Consultation notes" bracketed aside={<Chip tone="ghost">{notes.length}</Chip>}>
            {notes.length === 0 ? (
              <p className="meta">
                Nothing written yet. Notes your clinician records after an appointment appear here.
              </p>
            ) : (
              <div className="stack stack-3">
                {notes.map((note) => (
                  <article key={note.id} className="notecard">
                    <div className="row row--between row--nowrap notecard__head">
                      <span className="notecard__author">{note.clinician_name ?? "Clinical team"}</span>
                      <span className="meta nowrap">{fmt.date(note.created_at)}</span>
                    </div>
                    <p className="notecard__body">{note.body}</p>
                    {note.ai_draft && (
                      <span className="meta dim" style={{ fontSize: "var(--fs-micro)" }}>
                        Drafted with assistance, reviewed and signed by your clinician.
                      </span>
                    )}
                  </article>
                ))}
              </div>
            )}
          </Panel>

          {/* -- history --------------------------------------------------- */}
          <Panel
            title="Consultation history"
            bracketed
            aside={<Chip tone="ghost">{history.length}</Chip>}
          >
            {history.length === 0 ? (
              <EmptyState
                title="No past appointments"
                body="Once you have been seen, every appointment stays listed here with its type and outcome."
              />
            ) : (
              <div className="scroll-x">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th>How</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((appointment) => (
                      <tr key={appointment.id}>
                        <td className="mono nowrap">{fmt.date(appointment.scheduled_for)}</td>
                        <td>{fmt.titleCase(appointment.kind)}</td>
                        <td className="meta">
                          {MODALITY_LABEL[appointment.modality] ?? fmt.titleCase(appointment.modality)}
                        </td>
                        <td>
                          <Chip tone={STATUS_TONE[appointment.status] ?? "ghost"}>
                            {fmt.titleCase(appointment.status)}
                          </Chip>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>

        {/* -- aside: booking, follow-up ------------------------------------ */}
        <aside className="stack stack-4" aria-label="Appointments and follow-up">
          <Panel title="Book a consultation" bracketed>
            {next ? (
              <p className="meta">
                You already have an upcoming appointment. Cancel it first if you need a different time —
                that also frees the slot for somebody else.
              </p>
            ) : (
              <DoctorPicker
                kinds={consultation.options.kinds}
                modalities={consultation.options.modalities}
                onBooked={() => {
                  toast("Appointment confirmed. Your doctor will approve the time.", "ok");
                  void data.reload();
                }}
                onError={(message) => toast(message, "crit")}
              />
            )}
          </Panel>

          <Panel title="Follow-up" tight headPlain>
            {recommendations.length === 0 ? (
              <p className="meta">Nothing outstanding.</p>
            ) : (
              <div className="stack stack-3">
                {recommendations.map((item, i) => (
                  <div key={i} className="stack stack-1">
                    <div className="row row--tight row--nowrap">
                      {item.urgency !== "routine" && (
                        <IconAlert size={14} style={{ color: "var(--warn-ink)", flex: "none" }} />
                      )}
                      <strong style={{ fontSize: "var(--fs-tiny)" }}>{item.title}</strong>
                      {item.urgency !== "routine" && <UrgencyChip urgency={item.urgency} />}
                    </div>
                    <p className="meta">{item.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel tight tone="sunken">
            <div className="row row--tight row--top row--nowrap">
              <span className="iconbadge iconbadge--sm">
                <IconWave size={16} />
              </span>
              <div className="stack stack-1" style={{ minWidth: 0 }}>
                <span className="label">Video consultations</span>
                <p className="meta">
                  {next?.is_online
                    ? next.has_meeting_link
                      ? "Your next appointment is a video call. The Join button above turns on ten minutes before the start."
                      : "Your next appointment is a video call. Your clinician has not issued the link yet — it appears here automatically."
                    : "Book a video call and the meeting link appears on this screen and on your overview when it is time."}
                </p>
              </div>
            </div>
            {next?.is_online && (
              <div style={{ marginTop: "var(--s3)" }}>
                <JoinButton appointment={next} block />
              </div>
            )}
            <p className="meta dim" style={{ marginTop: "var(--s2)", fontSize: "var(--fs-micro)" }}>
              Nothing to install — the call opens in your browser. Use headphones if you have them.
            </p>
          </Panel>

          <Panel tight>
            <div className="row row--tight row--nowrap" style={{ marginBottom: "var(--s2)" }}>
              <IconTarget size={15} style={{ color: "var(--signal-ink)", flex: "none" }} />
              <span className="label">Before your appointment</span>
            </div>
            <Disclosure summary="What to bring">
              <ul className="stack stack-2" style={{ margin: 0, paddingLeft: "var(--s5)" }}>
                <li className="meta">Your current medications, including anything bought over the counter.</li>
                <li className="meta">The headphones you use for therapy — fit changes the levels.</li>
                <li className="meta">
                  A recent assessment. If yours is older than three months,{" "}
                  <Link to="/assessment">run a new one</Link> first so the conversation is about current
                  numbers.
                </li>
              </ul>
            </Disclosure>
          </Panel>
        </aside>
      </div>
    </div>
  );
}
