/**
 * The patient's view of a booked consultation, and the door into it.
 *
 * Shared between the overview and the consultation screen so there is exactly
 * one implementation of "can I join yet?". The answer comes from the server as
 * `can_join` — the client never compares the appointment time against its own
 * clock, because a laptop whose clock has drifted five minutes would either hide
 * the button during the appointment or open it early, and both look like the app
 * is broken rather than the clock.
 *
 * The button has three states and each says something different:
 *
 *   live         → join, styled as the primary action on the page
 *   too early    → disabled, with the time it opens
 *   no link yet  → disabled, and says the clinician has not issued one
 *
 * A single disabled button with no explanation is the version people call
 * support about.
 */

import { Link } from "react-router-dom";
import type { ConsultationAppointment } from "../api/client";
import { Chip, Panel, fmt } from "./ui";
import { IconAlert, IconCalendar, IconCheck, IconUser, IconWave } from "./icons";

export const MODALITY_LABEL: Record<string, string> = {
  teleaudiology: "Video call",
  in_person: "In person",
  telephone: "Telephone",
};

export const APPOINTMENT_STATUS_TONE: Record<string, "ok" | "warn" | "ghost" | "crit"> = {
  scheduled: "ok",
  requested: "warn",
  completed: "ghost",
  cancelled: "crit",
  no_show: "crit",
};

/** Minutes until `iso`, negative once it has passed. */
function minutesUntil(iso: string): number {
  return Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
}

/**
 * Human "when": today and tomorrow are worth saying in words, anything further
 * out is a date. "In 43,200 minutes" is technically the answer to a question
 * nobody asked.
 */
function whenLabel(iso: string): string {
  const minutes = minutesUntil(iso);
  if (minutes < 0) return "now";
  if (minutes < 60) return `in ${minutes} min`;
  const start = new Date(iso);
  const today = new Date();
  const sameDay = start.toDateString() === today.toDateString();
  const tomorrow = new Date(today.getTime() + 86_400_000).toDateString() === start.toDateString();
  const time = start.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `today at ${time}`;
  if (tomorrow) return `tomorrow at ${time}`;
  return fmt.dateTime(iso);
}

export function JoinButton({
  appointment,
  block = false,
}: {
  appointment: ConsultationAppointment;
  block?: boolean;
}) {
  const size = `btn btn--sm${block ? " btn--block" : ""}`;

  if (appointment.can_join) {
    return (
      <a
        className={`${size} btn--primary`}
        href={appointment.meeting_link}
        target="_blank"
        rel="noreferrer"
      >
        <IconWave size={15} />
        Join meeting
      </a>
    );
  }

  if (!appointment.has_meeting_link) {
    return (
      <button type="button" className={size} disabled>
        Link not issued yet
      </button>
    );
  }

  return (
    <button type="button" className={size} disabled>
      Opens {appointment.join_opens_at ? whenLabel(appointment.join_opens_at) : "shortly"}
    </button>
  );
}

/**
 * Full appointment card, with the join affordance if it is an online booking.
 *
 * `compact` drops the secondary lines for the overview, where this sits beside
 * three other cards and does not need to repeat the clinician's job title.
 */
export function AppointmentCard({
  appointment,
  clinicianName,
  specialization,
  compact = false,
  action,
}: {
  appointment: ConsultationAppointment;
  clinicianName?: string | null;
  specialization?: string | null;
  compact?: boolean;
  action?: React.ReactNode;
}) {
  const online = appointment.is_online;
  const live = appointment.can_join;
  const waiting = online && !live && appointment.status === "scheduled";

  return (
    <Panel tight tone={live ? "ok" : "default"} className="appointment">
      <div className="row row--between row--nowrap" style={{ marginBottom: "var(--s3)" }}>
        <span className="row row--tight row--nowrap">
          <span className={`iconbadge iconbadge--sm${live ? " iconbadge--ok" : ""}`}>
            <IconCalendar size={15} />
          </span>
          <span className="label">{live ? "Consultation in progress" : "Next appointment"}</span>
        </span>
        <Chip tone={live ? "ok" : APPOINTMENT_STATUS_TONE[appointment.status] ?? "ghost"} dot={live}>
          {live ? "live now" : fmt.titleCase(appointment.status)}
        </Chip>
      </div>

      <div className="stack stack-2">
        <strong style={{ fontSize: "var(--fs-body)", lineHeight: 1.2 }}>
          {whenLabel(appointment.scheduled_for)}
        </strong>
        <span className="meta">
          {fmt.dateTime(appointment.scheduled_for)} · {appointment.duration_minutes} min ·{" "}
          {MODALITY_LABEL[appointment.modality] ?? fmt.titleCase(appointment.modality)}
        </span>

        {!compact && clinicianName && (
          <span className="row row--tight row--nowrap meta">
            <IconUser size={14} />
            {clinicianName}
            {specialization ? ` · ${specialization}` : ""}
          </span>
        )}

        {appointment.status === "requested" && (
          <p className="meta">
            <IconAlert size={13} style={{ color: "var(--warn-ink)", verticalAlign: "-2px" }} /> Awaiting
            confirmation. Your clinician will confirm this time or offer another.
          </p>
        )}

        {!compact && appointment.notes && <p className="meta">{appointment.notes}</p>}
      </div>

      {(online || action) && (
        <>
          <hr className="rule rule--tight" />
          <div className="row row--tight">
            {online && <JoinButton appointment={appointment} />}
            {action}
          </div>
          {waiting && (
            <p className="meta dim" style={{ marginTop: "var(--s2)", fontSize: "var(--fs-micro)" }}>
              {appointment.has_meeting_link
                ? "The join button turns on ten minutes before your appointment. Nothing to install — it opens in your browser."
                : "Your clinician has not issued a meeting link yet. It will appear here before your appointment."}
            </p>
          )}
          {live && (
            <p className="meta dim" style={{ marginTop: "var(--s2)", fontSize: "var(--fs-micro)" }}>
              <IconCheck size={12} style={{ verticalAlign: "-1px" }} /> Opens in a new tab. Headphones are
              worth using — your clinician may play sounds.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

/** The one-line version for the overview's quick-access row. */
export function AppointmentStrip({ appointment }: { appointment: ConsultationAppointment }) {
  return (
    <div className={`apptstrip${appointment.can_join ? " apptstrip--live" : ""}`}>
      <span className="row row--tight row--nowrap" style={{ minWidth: 0 }}>
        <IconCalendar size={16} style={{ flex: "none" }} />
        <span style={{ minWidth: 0 }}>
          <strong className="apptstrip__title">
            {appointment.can_join ? "Your consultation is live" : "Next consultation"}
          </strong>
          <span className="apptstrip__sub">
            {whenLabel(appointment.scheduled_for)}
            {appointment.clinician_name ? ` · ${appointment.clinician_name}` : ""}
          </span>
        </span>
      </span>
      <span className="row row--tight row--nowrap">
        {appointment.is_online && <JoinButton appointment={appointment} />}
        <Link className="btn btn--sm btn--ghost" to="/consultation">
          Details
        </Link>
      </span>
    </div>
  );
}
