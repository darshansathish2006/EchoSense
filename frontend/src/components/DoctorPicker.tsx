/**
 * Choose a doctor, then a time.
 *
 * Nobody is assigned a clinician silently any more. Booking starts with every
 * accepting doctor side by side — qualification, specialisation, experience,
 * working pattern and the soonest times they have free — because "who should I
 * see?" is a real question and answering it for the patient is how people end up
 * with an appointment they do not understand the point of.
 *
 * Two steps rather than one screen: comparing four doctors and picking a Tuesday
 * morning are different decisions, and a page that asks both at once gets neither
 * read. Selecting a doctor loads only their slots, and the patient can go back
 * without losing anything.
 *
 * Availability shown on a card is a *preview*, deliberately not the full grid —
 * the whole directory carrying every slot for every doctor would be tens of
 * kilobytes to render four cards, and the patient narrows to one before they need
 * the detail.
 */

import { useState } from "react";
import { api, ApiError, type DoctorCard, type SlotDay } from "../api/client";
import { Chip, EmptyState, ErrorState, Field, Loading, fmt, useAsync } from "./ui";
import {
  IconArrowRight,
  IconCalendar,
  IconCheck,
  IconClipboard,
  IconUser,
} from "./icons";

export const MODALITY_LABEL: Record<string, string> = {
  teleaudiology: "Video call",
  in_person: "In person",
  telephone: "Telephone",
};

function experienceLabel(years: number | null): string | null {
  if (years === null || years === undefined) return null;
  return `${years} year${years === 1 ? "" : "s"} in practice`;
}

/* ------------------------------------------------------------------------- */
export default function DoctorPicker({
  kinds,
  modalities,
  onBooked,
  onError,
}: {
  kinds: string[];
  modalities: string[];
  onBooked(): void;
  onError(message: string): void;
}) {
  const directory = useAsync(() => api.consultation.doctors(), []);
  const [chosen, setChosen] = useState<DoctorCard | null>(null);

  if (directory.loading) return <Loading label="Finding available doctors" rows={3} />;
  if (directory.error) return <ErrorState error={directory.error} retry={directory.reload} />;

  const doctors = directory.data?.doctors ?? [];
  const currentId = directory.data?.current_clinician_id ?? null;

  if (doctors.length === 0) {
    return (
      <EmptyState
        title="No doctors are accepting bookings"
        body="Nobody has published consultation hours yet. Your clinic will be in touch to arrange a time directly."
      />
    );
  }

  if (chosen) {
    return (
      <SlotStep
        doctor={chosen}
        kinds={kinds}
        modalities={modalities}
        onBack={() => setChosen(null)}
        onBooked={onBooked}
        onError={onError}
      />
    );
  }

  return (
    <div className="stack stack-4">
      <div className="stack stack-1">
        <span className="label">Step 1 of 2 · Choose a doctor</span>
        <p className="meta">
          Compare who is available and pick whoever suits you. You are not assigned one automatically.
        </p>
      </div>

      <div className="doctorgrid">
        {doctors.map((doctor) => (
          <article key={doctor.clinician_id} className="doctorcard">
            <div className="row row--tight row--top row--nowrap">
              <span className="iconbadge iconbadge--lg iconbadge--solid">
                <IconUser size={22} />
              </span>
              <div className="stack stack-1" style={{ minWidth: 0, flex: 1 }}>
                <div className="row row--tight row--nowrap">
                  <strong className="doctorcard__name">{doctor.name}</strong>
                  {doctor.clinician_id === currentId && <Chip tone="ok">Your clinician</Chip>}
                </div>
                <span className="meta">{doctor.specialization}</span>
                {doctor.qualifications && (
                  <span className="row row--tight row--nowrap meta dim">
                    <IconClipboard size={13} />
                    {doctor.qualifications}
                  </span>
                )}
                {experienceLabel(doctor.years_experience) && (
                  <span className="meta dim">{experienceLabel(doctor.years_experience)}</span>
                )}
              </div>
            </div>

            {doctor.bio && <p className="doctorcard__bio">{doctor.bio}</p>}

            <dl className="factlist">
              <div>
                <dt>Working days</dt>
                <dd>{doctor.working_days_label}</dd>
              </div>
              <div>
                <dt>Hours</dt>
                <dd>
                  {doctor.working_hours.map((w) => `${w.start}–${w.end}`).join(" · ")}
                  <span className="factlist__note">{doctor.slot_minutes}-minute consultations</span>
                </dd>
              </div>
              <div>
                <dt>Soonest</dt>
                <dd>
                  {doctor.next_available_date ? (
                    <>
                      {doctor.next_available_weekday} {fmt.date(doctor.next_available_date)}
                      <span className="factlist__note">
                        {doctor.open_slots_soon} slot{doctor.open_slots_soon === 1 ? "" : "s"} free in the
                        next two weeks
                      </span>
                    </>
                  ) : (
                    <>
                      No availability
                      <span className="factlist__note">Nothing free in the next two weeks</span>
                    </>
                  )}
                </dd>
              </div>
            </dl>

            {doctor.next_slots.length > 0 && (
              <div className="stack stack-2">
                <span className="label">Next available times</span>
                <div className="row row--tight">
                  {doctor.next_slots.map((time) => (
                    <Chip key={time} tone="ghost">
                      {time}
                    </Chip>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              className="btn btn--primary btn--block"
              onClick={() => setChosen(doctor)}
              disabled={!doctor.next_available_date}
            >
              {doctor.next_available_date ? `See ${doctor.name.split(" ").slice(-1)[0]}'s times` : "No times available"}
              <IconArrowRight size={15} />
            </button>
          </article>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/**
 * Step two: the chosen doctor's slots.
 *
 * Taken slots render disabled rather than being omitted. A Tuesday showing
 * "10:00, 15:30" reads as a doctor with almost no availability; the same
 * Tuesday showing four struck-through times and two live ones reads as a busy
 * morning, which is what it is.
 */
function SlotStep({
  doctor,
  kinds,
  modalities,
  onBack,
  onBooked,
  onError,
}: {
  doctor: DoctorCard;
  kinds: string[];
  modalities: string[];
  onBack(): void;
  onBooked(): void;
  onError(message: string): void;
}) {
  const slots = useAsync(() => api.consultation.slots(doctor.clinician_id), [doctor.clinician_id]);
  const [day, setDay] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [kind, setKind] = useState(kinds[0] ?? "follow_up");
  const [modality, setModality] = useState(modalities[0] ?? "teleaudiology");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const days = (slots.data?.days ?? []).filter((d: SlotDay) => d.working);
  const activeDay = days.find((d) => d.date === day) ?? days.find((d) => d.open_count > 0) ?? null;

  async function book() {
    if (!chosen || busy) return;
    setBusy(true);
    try {
      await api.consultation.request({
        scheduled_for: chosen,
        clinician_id: doctor.clinician_id,
        kind,
        modality,
        notes: notes.trim(),
      });
      onBooked();
    } catch (error) {
      onError(error instanceof ApiError ? error.message : "Could not book that slot.");
      // Most likely somebody took the slot between render and click, so the grid
      // on screen is stale whatever went wrong.
      void slots.reload();
      setChosen(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack stack-4">
      <div className="row row--between row--nowrap">
        <div className="stack stack-1" style={{ minWidth: 0 }}>
          <span className="label">Step 2 of 2 · Choose a time</span>
          <strong style={{ fontSize: "var(--fs-small)" }}>{doctor.name}</strong>
          <span className="meta">
            {doctor.specialization} · {doctor.slot_minutes}-minute consultation
          </span>
        </div>
        <button type="button" className="btn btn--sm btn--ghost nowrap" onClick={onBack}>
          Change doctor
        </button>
      </div>

      {slots.loading ? (
        <Loading label="Loading availability" rows={3} />
      ) : slots.error ? (
        <ErrorState error={slots.error} retry={slots.reload} />
      ) : days.length === 0 ? (
        <EmptyState
          title="No published availability"
          body="This doctor has not opened any consultation slots. Choose someone else, or email the clinic."
        />
      ) : (
        <>
          <div className="stack stack-2">
            <span className="label">Choose a day</span>
            <div className="dayscroll" role="group" aria-label="Available days">
              {days.slice(0, 21).map((d) => {
                // Midday, not midnight: a bare date parses as UTC and renders a
                // day early anywhere west of Greenwich.
                const date = new Date(`${d.date}T12:00`);
                const active = activeDay?.date === d.date;
                const full = d.open_count === 0;
                return (
                  <button
                    key={d.date}
                    type="button"
                    className={`daychip${active ? " daychip--on" : ""}${full ? " daychip--full" : ""}`}
                    aria-pressed={active}
                    disabled={full}
                    onClick={() => {
                      setDay(d.date);
                      setChosen(null);
                    }}
                  >
                    <span className="daychip__dow">{d.weekday.slice(0, 3)}</span>
                    <span className="daychip__num">{date.getDate()}</span>
                    <span className="daychip__slots">{full ? "full" : `${d.open_count} free`}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="stack stack-2">
            <div className="row row--between row--nowrap">
              <span className="label">Available times</span>
              {activeDay && (
                <span className="meta">
                  {activeDay.weekday} {fmt.date(activeDay.date)}
                </span>
              )}
            </div>
            {!activeDay || activeDay.slots.length === 0 ? (
              <p className="meta">No consultation slots left on this day.</p>
            ) : (
              <div className="slotgrid" role="group" aria-label="Available times">
                {activeDay.slots.map((slot) => (
                  <button
                    key={slot.start}
                    type="button"
                    className={`slot${chosen === slot.start ? " slot--on" : ""}`}
                    disabled={!slot.available}
                    aria-pressed={chosen === slot.start}
                    aria-label={
                      slot.available
                        ? `${slot.label}, ${slot.minutes} minutes`
                        : `${slot.label}, unavailable — ${slot.reason}`
                    }
                    title={slot.available ? `${slot.minutes} minutes` : `Unavailable — ${slot.reason}`}
                    onClick={() => setChosen(slot.start)}
                  >
                    {slot.label}
                  </button>
                ))}
              </div>
            )}
            {activeDay && activeDay.open_count === 0 && activeDay.slots.length > 0 && (
              <p className="meta">Fully booked. Try another day.</p>
            )}
          </div>

          <Field label="Reason">
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
              {kinds.map((option) => (
                <option key={option} value={option}>
                  {fmt.titleCase(option)}
                </option>
              ))}
            </select>
          </Field>

          <Field label="How would you like to be seen?">
            <select className="select" value={modality} onChange={(e) => setModality(e.target.value)}>
              {modalities.map((option) => (
                <option key={option} value={option}>
                  {MODALITY_LABEL[option] ?? fmt.titleCase(option)}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Anything your doctor should know?" hint="Optional">
            <textarea
              className="input"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="What you would like to talk about…"
            />
          </Field>

          <button
            type="button"
            className="btn btn--primary btn--block"
            onClick={() => void book()}
            disabled={busy || !chosen}
          >
            {chosen ? <IconCheck size={15} /> : <IconCalendar size={15} />}
            {busy ? "Booking…" : chosen ? `Confirm ${fmt.dateTime(chosen)}` : "Choose a time"}
          </button>
          <p className="meta dim" style={{ fontSize: "var(--fs-micro)" }}>
            The slot is held for you the moment you confirm, so nobody else can take it. Your doctor then
            confirms the booking. If you chose a video call, the meeting link appears here beforehand.
          </p>
        </>
      )}
    </div>
  );
}
