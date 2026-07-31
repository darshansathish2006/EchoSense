/**
 * Patient overview.
 *
 * A calm daily landing screen, not an analytics dashboard. The charts, trend
 * lines and rolling means that used to live here were answering a question
 * patients were not asking: someone opening this at 7am wants to know what to do
 * today and whether things are moving in the right direction, in a sentence.
 * The analysis still exists in full on the Results screen, one click away, where
 * someone who wants it is deliberately looking for it.
 *
 * Three things carry the screen now:
 *
 *  - **A wellness check.** One question, five answers, answered in a second. It
 *    is stored locally rather than posted, because a check-in that silently
 *    becomes clinical data is not the same promise as one that does not — see
 *    `wellnessKey`.
 *  - **A quote that changes daily.** Deterministic from the date, so it is
 *    stable all day and different tomorrow, with no backend and no storage.
 *  - **A comparison against the previous assessment.** The one number-shaped
 *    thing worth showing, phrased as a sentence rather than a chart.
 */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError, type Assessment } from "../api/client";
import { useSession } from "../state/session";
import { Chip, ErrorState, Loading, Panel, fmt, useAsync } from "../components/ui";
import { AppointmentStrip } from "../components/Appointment";
import {
  IconArrowRight,
  IconChat,
  IconCheck,
  IconClipboard,
  IconEar,
  IconMoodSmile,
  IconSpark,
  IconTrend,
  IconUser,
  IconWave,
} from "../components/icons";

/* ------------------------------------------------------------------------- */
/* Daily quote                                                                */
/* ------------------------------------------------------------------------- */
/**
 * Rotates once per day without a backend, storage or a random seed.
 *
 * Indexed by days-since-epoch so every device shows the same line on the same
 * day and a new one at midnight — `Math.random()` would change it on every
 * re-render, which reads as a glitch rather than a rotation.
 *
 * Written to be true rather than inspirational. Tinnitus advice that overpromises
 * ("stay positive and it will fade") is the fastest way to lose someone who has
 * had it for ten years.
 */
const DAILY_QUOTES: { line: string; source: string }[] = [
  {
    line: "The goal is not silence. It is getting to the point where the sound is there and you are not listening to it.",
    source: "Tinnitus retraining principle",
  },
  {
    line: "A bad night does not undo a good month. Trajectories are measured in weeks, not evenings.",
    source: "On tracking progress",
  },
  {
    line: "Most people who improve do not notice the day it happened. They notice they have stopped checking.",
    source: "Habituation, in practice",
  },
  {
    line: "Sound therapy works by giving your brain something else to encode. Quiet rooms make tinnitus louder for exactly that reason.",
    source: "Why the masker helps",
  },
  {
    line: "Sleep is usually the highest-yield thing to fix. Everything else gets easier once it is fixed.",
    source: "Clinical priority order",
  },
  {
    line: "Stress does not cause tinnitus, but it reliably turns the volume up. That is a lever you can actually pull.",
    source: "On the stress link",
  },
  {
    line: "You are allowed to have a day where you do none of this. Consistency over a month beats perfection over a week.",
    source: "On adherence",
  },
  {
    line: "Asking 'is it still there?' is how you keep it in the foreground. The question itself is part of the loop.",
    source: "Attention and tinnitus",
  },
  {
    line: "Hearing loss and tinnitus travel together. Treating the loss is often the single biggest thing that helps.",
    source: "On hearing aids",
  },
  {
    line: "Nothing about this is imaginary. There is a measurable region of your cochlea that stopped sending signal.",
    source: "The mechanism",
  },
];

function quoteOfTheDay(): { line: string; source: string } {
  const daysSinceEpoch = Math.floor(Date.now() / 86_400_000);
  return DAILY_QUOTES[daysSinceEpoch % DAILY_QUOTES.length];
}

/* ------------------------------------------------------------------------- */
/* Wellness check                                                             */
/* ------------------------------------------------------------------------- */
const WELLNESS_OPTIONS = [
  { value: 5, label: "Good", tone: "ok" as const, reply: "Good days are worth noticing. They are data too." },
  { value: 4, label: "OK", tone: "ok" as const, reply: "Steady is a perfectly good place to be." },
  { value: 3, label: "Up and down", tone: "warn" as const, reply: "Fluctuation is normal — most people's weeks look like this." },
  { value: 2, label: "Difficult", tone: "warn" as const, reply: "Difficult days are common and they do pass. A therapy block often helps." },
  { value: 1, label: "Struggling", tone: "crit" as const, reply: "Sorry it is a hard one. You do not have to sit with it alone — the assistant is there any hour." },
];

/**
 * Local, per-patient, per-day.
 *
 * Deliberately not sent to the server. The clinical record is built from
 * validated instruments with known psychometrics; a one-tap mood tap is not one
 * of those, and mixing it into the record would give it a weight it has not
 * earned. This is a nudge for the person, not a measurement for the clinician.
 */
function wellnessKey(patientKey: string): string {
  return `echosense.wellness.${patientKey}.${new Date().toISOString().slice(0, 10)}`;
}

function readWellness(patientKey: string): number | null {
  try {
    const stored = window.localStorage.getItem(wellnessKey(patientKey));
    return stored === null ? null : Number(stored);
  } catch {
    // Private browsing and blocked storage both throw here. A check-in that
    // cannot be remembered is still worth offering.
    return null;
  }
}

/* ------------------------------------------------------------------------- */
/* Assessment-to-assessment comparison                                        */
/* ------------------------------------------------------------------------- */
interface Comparison {
  text: string;
  tone: "ok" | "warn" | "ghost";
}

/**
 * Plain-language change since the previous assessment.
 *
 * Only reports a direction where the instrument has a defensible threshold for
 * one: the THI's 7-point MCID, and a full band change on the graded scales.
 * Reporting "your stress improved" off a 1-point PSS move would be reporting
 * noise as progress, which costs trust the first time the next assessment
 * reverses it.
 */
function buildComparisons(current: Assessment, previous: Assessment): Comparison[] {
  const out: Comparison[] = [];

  const thiNow = current.thi_score;
  const thiWas = previous.thi_score;
  if (thiNow !== null && thiWas !== null) {
    const delta = thiNow - thiWas;
    if (delta <= -7) {
      out.push({
        text:
          current.thi_grade && previous.thi_grade && current.thi_grade !== previous.thi_grade
            ? `Your tinnitus severity has dropped from ${previous.thi_grade.toLowerCase()} to ${current.thi_grade.toLowerCase()}.`
            : `Your tinnitus handicap score has improved by ${Math.abs(delta)} points since your last assessment.`,
        tone: "ok",
      });
    } else if (delta >= 7) {
      out.push({
        text: `Your tinnitus handicap score has risen by ${delta} points since your last assessment — worth raising with your clinician.`,
        tone: "warn",
      });
    } else {
      out.push({
        text: "Your tinnitus severity is holding steady since your last assessment.",
        tone: "ghost",
      });
    }
  }

  // Sleep and stress are only scored when the screener escalated, so both
  // assessments having a value is the exception rather than the rule.
  const psqiNow = current.psqi_score;
  const psqiWas = previous.psqi_score;
  if (psqiNow !== null && psqiWas !== null && Math.abs(psqiNow - psqiWas) >= 3) {
    out.push({
      text:
        psqiNow < psqiWas
          ? "Your sleep quality has improved compared to your last assessment."
          : "Your sleep has been more disturbed than at your last assessment.",
      tone: psqiNow < psqiWas ? "ok" : "warn",
    });
  }

  const stressNow = current.pss10_score ?? current.pss4_score;
  const stressWas = previous.pss10_score ?? previous.pss4_score;
  // Only comparable when both came from the same instrument.
  const sameInstrument =
    (current.pss10_score === null) === (previous.pss10_score === null) &&
    stressNow !== null &&
    stressWas !== null;
  if (sameInstrument && stressNow !== null && stressWas !== null) {
    const threshold = current.pss10_score !== null ? 4 : 2;
    if (Math.abs(stressNow - stressWas) >= threshold) {
      out.push({
        text:
          stressNow < stressWas
            ? "Your stress level has improved since your previous assessment."
            : "Your stress level is higher than at your previous assessment.",
        tone: stressNow < stressWas ? "ok" : "warn",
      });
    }
  }

  const anxietyNow = current.gad7_score;
  const anxietyWas = previous.gad7_score;
  if (anxietyNow !== null && anxietyWas !== null && Math.abs(anxietyNow - anxietyWas) >= 4) {
    out.push({
      text:
        anxietyNow < anxietyWas
          ? "Your anxiety score has come down since your previous assessment."
          : "Your anxiety score has risen since your previous assessment.",
      tone: anxietyNow < anxietyWas ? "ok" : "warn",
    });
  }

  return out;
}

/* ------------------------------------------------------------------------- */
export default function PatientHome() {
  const session = useSession((s) => s.session);
  const actingName = useSession((s) => s.actingPatientName);
  const actingPatientId = useSession((s) => s.actingPatientId);

  const profile = useAsync(() => api.patients.me(), []);
  const assessments = useAsync(() => api.assessments.list(), []);
  const prescription = useAsync(async () => {
    try {
      return await api.therapy.current();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }, []);
  const consultation = useAsync(() => api.consultation.get(), []);

  // The check-in is keyed per patient so a clinician stepping through several
  // records does not see the previous patient's answer.
  const patientKey = String(actingPatientId ?? session?.patient_id ?? session?.user_id ?? "self");
  const [wellness, setWellness] = useState<number | null>(null);
  useEffect(() => {
    setWellness(readWellness(patientKey));
  }, [patientKey]);

  function recordWellness(value: number) {
    setWellness(value);
    try {
      window.localStorage.setItem(wellnessKey(patientKey), String(value));
    } catch {
      /* storage unavailable — the answer still shows for this visit */
    }
  }

  if (profile.loading || assessments.loading) return <Loading label="Loading" rows={4} />;
  if (profile.error) return <ErrorState error={profile.error} retry={profile.reload} />;

  const firstName = (actingName ?? session?.full_name ?? "").split(" ")[0];
  const completed = (assessments.data ?? []).filter((row) => row.status === "complete");
  const assessment = completed.length > 0 ? completed[completed.length - 1] : null;
  const previous = completed.length > 1 ? completed[completed.length - 2] : null;
  const nextAppointment = consultation.data?.upcoming[0] ?? null;
  const quote = quoteOfTheDay();

  /* -- nothing on file yet: one screen, one button ------------------------ */
  if (!assessment) {
    return (
      <div className="stack stack-6">
        <section className="hero">
          <svg className="hero__art" viewBox="0 0 800 200" preserveAspectRatio="none" aria-hidden="true">
            <path
              d="M0 100 Q 60 30 120 100 T 240 100 T 360 100 T 480 100 T 600 100 T 720 100 T 840 100"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            />
            <path
              d="M0 130 Q 40 90 80 130 T 160 130 T 240 130 T 320 130 T 400 130 T 480 130 T 560 130 T 640 130 T 720 130 T 800 130"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          </svg>
          <div className="stack stack-3" style={{ position: "relative", maxWidth: "34ch" }}>
            <h1 style={{ fontSize: "clamp(1.8rem, 4vw, 2.5rem)" }}>
              {firstName ? `Hello, ${firstName}` : "Welcome"}
            </h1>
            <p className="lead" style={{ fontSize: "var(--fs-body)" }}>
              Let's find out what your tinnitus actually is. Three steps, about 10 minutes.
            </p>
          </div>
        </section>

        <Link className="action action--primary" to="/assessment">
          <span className="iconbadge iconbadge--lg">
            <IconClipboard size={22} />
          </span>
          <span className="action__body">
            <span className="action__title">Start your assessment</span>
            <span className="action__sub">You will need headphones and a quiet room</span>
          </span>
          <IconArrowRight className="action__go" size={20} />
        </Link>

        <div className="grid grid-3">
          {[
            { icon: <IconEar size={20} />, t: "Hearing check", s: "Measured properly, not guessed" },
            { icon: <IconWave size={20} />, t: "A therapy plan", s: "Built from your own numbers" },
            { icon: <IconChat size={20} />, t: "Support, any hour", s: "Including 3am" },
          ].map((c) => (
            <Panel key={c.t} tight>
              <div className="row row--tight">
                <span className="iconbadge">{c.icon}</span>
                <div style={{ minWidth: 0 }}>
                  <strong style={{ fontSize: "var(--fs-small)", display: "block" }}>{c.t}</strong>
                  <span className="meta">{c.s}</span>
                </div>
              </div>
            </Panel>
          ))}
        </div>
      </div>
    );
  }

  const comparisons = previous ? buildComparisons(assessment, previous) : [];
  const answered = WELLNESS_OPTIONS.find((option) => option.value === wellness) ?? null;

  return (
    <div className="stack stack-5">
      {/* -- page head ------------------------------------------------------ */}
      <header className="pagehead">
        <div className="pagehead__title">
          <span className="label label--signal">Overview</span>
          <h1 style={{ fontSize: "clamp(2rem, 5vw, 3.25rem)" }}>
            {firstName ? firstName : "Your tinnitus"}
          </h1>
          <p className="meta">
            {assessment.thi_grade ?? "Assessed"} · last checked {fmt.ago(assessment.created_at)}
          </p>
        </div>
        <Link className="btn btn--sm" to="/assessment">
          New assessment
        </Link>
      </header>

      {/* -- next consultation ---------------------------------------------- */}
      {/* Above the quick-access row on purpose: on the day of an appointment it
          is the only thing on this screen that is time-critical. It disappears
          entirely when there is nothing booked rather than leaving an empty
          card. */}
      {nextAppointment && <AppointmentStrip appointment={nextAppointment} />}

      {/* -- quick access, pinned to the top -------------------------------- */}
      <nav className="grid grid-3" aria-label="Quick access">
        <Link className="action" to="/therapy">
          <span className="iconbadge">
            <IconWave size={20} />
          </span>
          <span className="action__body">
            <span className="action__title">Therapy</span>
            <span className="action__sub">
              {prescription.data
                ? `${prescription.data.program.length} sounds · ${prescription.data.daily_minutes_target} min/day`
                : "No plan yet"}
            </span>
          </span>
          <IconArrowRight className="action__go" size={18} />
        </Link>

        <Link className="action" to="/support">
          <span className="iconbadge iconbadge--info">
            <IconChat size={20} />
          </span>
          <span className="action__body">
            <span className="action__title">Support</span>
            <span className="action__sub">Everyday Assistant Companion</span>
          </span>
          <IconArrowRight className="action__go" size={18} />
        </Link>

        {/* The 3D cochlea moved into the report, so this slot is the care team
            for everyone — there is no longer a clinician-only destination. */}
        <Link className="action" to="/consultation">
            <span className="iconbadge iconbadge--ok">
              <IconUser size={20} />
            </span>
            <span className="action__body">
              <span className="action__title">Doctor consultation</span>
              <span className="action__sub">
                {nextAppointment
                  ? `Next ${fmt.dateTime(nextAppointment.scheduled_for)}`
                  : profile.data?.clinician_name
                    ? `With ${profile.data.clinician_name}`
                    : "Book an appointment"}
              </span>
            </span>
          <IconArrowRight className="action__go" size={18} />
        </Link>
      </nav>

      {/* -- daily wellness -------------------------------------------------- */}
      <Panel className="wellness" bracketed>
        <div className="wellness__grid">
          {/* check-in */}
          <div className="stack stack-3">
            <div className="row row--tight row--nowrap">
              <span className="iconbadge iconbadge--sm iconbadge--solid">
                <IconMoodSmile size={16} />
              </span>
              <div style={{ minWidth: 0 }}>
                <h2 className="wellness__title">How have you been today?</h2>
                <span className="meta">One tap. Nobody is scoring you.</span>
              </div>
            </div>

            <div className="wellness__options" role="group" aria-label="How have you been today?">
              {WELLNESS_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`wellness__option${wellness === option.value ? " wellness__option--on" : ""}`}
                  aria-pressed={wellness === option.value}
                  onClick={() => recordWellness(option.value)}
                >
                  {wellness === option.value && <IconCheck size={13} />}
                  {option.label}
                </button>
              ))}
            </div>

            {answered && (
              <div className="wellness__reply fade-in">
                <p style={{ fontSize: "var(--fs-small)", lineHeight: 1.55 }}>{answered.reply}</p>
                {answered.value <= 2 && (
                  <div className="row row--tight" style={{ marginTop: "var(--s3)" }}>
                    <Link className="btn btn--sm btn--primary" to="/support">
                      <IconChat size={14} />
                      Talk it through
                    </Link>
                    <Link className="btn btn--sm" to="/therapy">
                      <IconWave size={14} />
                      Start a block
                    </Link>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* quote of the day */}
          <figure className="quote">
            <IconSpark size={16} className="quote__mark" />
            <blockquote className="quote__line">{quote.line}</blockquote>
            <figcaption className="quote__source">{quote.source}</figcaption>
          </figure>
        </div>
      </Panel>

      {/* -- how you compare to last time ------------------------------------ */}
      <Panel
        title="Since your last assessment"
        bracketed
        aside={
          previous ? (
            <Chip tone="ghost">
              {fmt.date(previous.created_at)} → {fmt.date(assessment.created_at)}
            </Chip>
          ) : undefined
        }
      >
        {!previous ? (
          <p className="meta">
            This is your first completed assessment, so there is nothing to compare it against yet. Your
            next one will show what has changed — a fall of 7 points or more on the handicap score is a
            real improvement rather than measurement noise.
          </p>
        ) : comparisons.length === 0 ? (
          <p className="meta">
            Nothing has moved far enough to call it a change. That is a genuine finding, not a gap — small
            swings between assessments are usually measurement noise.
          </p>
        ) : (
          <ul className="stack stack-3" style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {comparisons.map((item, i) => (
              <li key={i} className="row row--tight row--top row--nowrap">
                <span className={`dot dot--${item.tone === "ghost" ? "ghost" : item.tone}`} aria-hidden="true" />
                <span style={{ fontSize: "var(--fs-small)", lineHeight: 1.6 }}>{item.text}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {/* -- where things stand, in words ------------------------------------ */}
      <div className="grid grid-2">
        <Panel title="Your latest assessment" tight headPlain>
          <dl className="factlist">
            <div>
              <dt>Tinnitus handicap</dt>
              <dd>
                {assessment.thi_score ?? "—"}
                {assessment.thi_score !== null && <span className="factlist__unit">/100</span>}
                {assessment.thi_grade && <span className="factlist__note">{assessment.thi_grade}</span>}
              </dd>
            </div>
            <div>
              <dt>Hearing</dt>
              <dd>
                {assessment.hearing_grade ?? "Not graded"}
                {assessment.pitch_match_hz && (
                  <span className="factlist__note">Tinnitus near {fmt.hz(assessment.pitch_match_hz)} Hz</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Therapy plan</dt>
              <dd>
                {prescription.data ? "Active" : "None yet"}
                <span className="factlist__note">
                  {prescription.data
                    ? `Review after ${prescription.data.review_after_days} days`
                    : "Generated from your assessment"}
                </span>
              </dd>
            </div>
          </dl>
        </Panel>

        <Panel title="What to do next" tight headPlain>
          <div className="stack stack-3">
            <p className="meta">
              {prescription.data
                ? `Your programme is ${prescription.data.daily_minutes_target} minutes a day, split across ${prescription.data.program.length} sounds. Doing some of it beats doing none of it.`
                : "Your therapy plan is built from your assessment measurements. Once it exists it will appear here."}
            </p>
            <div className="row row--tight">
              <Link className="btn btn--sm btn--primary" to={prescription.data ? "/therapy" : "/assessment"}>
                {prescription.data ? "Open my programme" : "Start an assessment"}
                <IconArrowRight size={14} />
              </Link>
              <Link className="btn btn--sm btn--ghost" to="/results">
                <IconTrend size={14} />
                Full report
              </Link>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}
