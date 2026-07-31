/**
 * First-run guidance.
 *
 * A short pointer tour that names each screen and what it is for, and hands off
 * to the full guide at `/guide` for anything longer than two sentences. Nobody
 * reads a manual inside a popover, so this does not try to be one.
 *
 * Progress is stored per role, so a patient and a clinician get different tours
 * and neither is asked twice. The `?` in the header brings it back at any time.
 */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  IconArrowRight,
  IconCalendar,
  IconChart,
  IconChat,
  IconClipboard,
  IconClose,
  IconEar,
  IconHeadphones,
  IconHelp,
  IconShield,
  IconSpark,
  IconTrend,
  IconUser,
  IconWave,
} from "./icons";

interface Step {
  icon: ReactNode;
  title: string;
  body: string;
  go?: { to: string; label: string };
}

const PATIENT_STEPS: Step[] = [
  {
    icon: <IconClipboard size={20} />,
    title: "1. Do the assessment first",
    body: "Three steps, about 10 minutes: a few questions about you, a hearing test, then questionnaires. Everything else is built from it.",
    go: { to: "/assessment", label: "Open it" },
  },
  {
    icon: <IconHeadphones size={20} />,
    title: "You need headphones",
    body: "Tones are played to each ear separately, so speakers will not work. Find the quietest room you can.",
  },
  {
    icon: <IconWave size={20} />,
    title: "2. Then your therapy plan",
    body: "Sounds chosen from your own results. Press play, set the level so your tinnitus is still just audible, and listen.",
    go: { to: "/therapy", label: "See it" },
  },
  {
    icon: <IconChat size={20} />,
    title: "3. Ask anything, any hour",
    body: "The Everyday Assistant Companion knows your results and answers in six languages. It is there at 3am, which is usually when this is hardest.",
    go: { to: "/support", label: "Try it" },
  },
  {
    icon: <IconCalendar size={20} />,
    title: "Your clinician, in one place",
    body: "Who is looking after you, when you next see them, what they wrote last time, and a form to request an appointment.",
    go: { to: "/consultation", label: "Open it" },
  },
  {
    icon: <IconHelp size={20} />,
    title: "Everything is explained",
    body: "The full guide covers every screen, every number and every measurement, in plain language.",
    go: { to: "/guide", label: "Open the guide" },
  },
];

const CLINICIAN_STEPS: Step[] = [
  {
    icon: <IconUser size={20} />,
    title: "The caseload is triage-ranked",
    body: "Sorted by clinical priority, not alphabetically. The score is transparent and every row shows the reasons behind its position.",
    go: { to: "/clinic", label: "Open caseload" },
  },
  {
    icon: <IconShield size={20} />,
    title: "Safety findings outrank scores",
    body: "Nine rule-based red flags run before and independently of the models. An urgent flag is worth up to 40 points; a maximal THI is worth 14.",
  },
  {
    icon: <IconTrend size={20} />,
    title: "Every prediction is attributable",
    body: "Open a patient for a per-patient Shapley decomposition — which of their values drove the risk, and by how much.",
  },
  {
    icon: <IconEar size={20} />,
    title: "The cochlea is inside the report",
    body: "Quick view on any case, and the patient record, both render that patient's own hair cells with their matched tinnitus frequency marked. No separate screen to navigate to.",
  },
  {
    icon: <IconSpark size={20} />,
    title: "Every prediction carries its interval",
    body: "Predicted values are shown with an 80% interval and the drivers behind them, on the patient's report. Held-out metrics remain published on /api/ml/model-card.",
  },
  {
    icon: <IconHelp size={20} />,
    title: "Full clinical documentation",
    body: "Methods, cut-points, guideline basis and limitations for every measurement in the platform.",
    go: { to: "/guide", label: "Open the guide" },
  },
];

const storageKey = (role: string) => `echosense.tour.${role}`;

export interface TourState {
  open: boolean;
  step: number;
  welcomed: boolean;
  setStep(n: number): void;
  begin(): void;
  finish(): void;
  restart(): void;
}

export function useTour(role: string): TourState {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [welcomed, setWelcomed] = useState(true);

  useEffect(() => {
    // Role can change once the session hydrates, so re-evaluate rather than
    // running only on mount.
    try {
      if (!localStorage.getItem(storageKey(role))) {
        setWelcomed(false);
        setStep(0);
        setOpen(true);
      } else {
        setOpen(false);
      }
    } catch {
      /* private mode — skip the tour rather than breaking the app */
    }
  }, [role]);

  /** Leave the welcome screen and start the step cards. */
  const begin = useCallback(() => {
    setWelcomed(true);
    setStep(0);
    setOpen(true);
  }, []);

  const finish = useCallback(() => {
    setOpen(false);
    setWelcomed(true);
    try {
      localStorage.setItem(storageKey(role), "1");
    } catch {
      /* nothing to persist to */
    }
  }, [role]);

  const restart = useCallback(() => {
    setWelcomed(true);
    setStep(0);
    setOpen(true);
  }, []);

  return { open, step, welcomed, setStep, begin, finish, restart };
}

export function Tour({ role, state }: { role: string; state: TourState }) {
  const navigate = useNavigate();
  const steps = role === "patient" ? PATIENT_STEPS : CLINICIAN_STEPS;
  const { open, step, welcomed, setStep, begin, finish } = state;

  if (!open) return null;

  /* -- first-run welcome -------------------------------------------------- */
  if (!welcomed) {
    return (
      <div className="overlay" role="presentation">
        <div
          className="modal fade-in"
          role="dialog"
          aria-modal="true"
          aria-label="Welcome"
          style={{ maxWidth: 500 }}
        >
          <div className="stack stack-4">
            <span className="iconbadge iconbadge--lg iconbadge--solid">
              {role === "patient" ? <IconEar size={24} /> : <IconUser size={24} />}
            </span>
            <div className="stack stack-2">
              <span className="tickrule" />
              <h2 style={{ fontSize: "var(--fs-h2)" }}>
                {role === "patient" ? "Welcome to EchoSense" : "Welcome, clinician"}
              </h2>
              <p className="lead" style={{ fontSize: "var(--fs-small)" }}>
                {role === "patient"
                  ? "A quick tour of what is here and the order to do it in. Takes about twenty seconds."
                  : "A quick tour of the console: how the caseload is ranked, where the explanations are, and what the models can and cannot do."}
              </p>
            </div>
            <div className="row">
              <button type="button" className="btn btn--primary" onClick={begin}>
                Show me around
                <IconArrowRight size={16} />
              </button>
              <Link className="btn" to="/guide" onClick={finish}>
                Read the full guide
              </Link>
              <button type="button" className="btn btn--ghost" onClick={finish}>
                Skip
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  /* -- step card ---------------------------------------------------------- */
  const current = steps[Math.min(step, steps.length - 1)];
  const isLast = step >= steps.length - 1;

  return (
    <aside className="tour no-print" role="dialog" aria-label="Getting started">
      <div className="stack stack-3">
        <div className="row row--between row--top row--nowrap">
          <div className="row row--tight row--nowrap" style={{ minWidth: 0 }}>
            <span className="iconbadge">{current.icon}</span>
            <div style={{ minWidth: 0 }}>
              <strong style={{ fontSize: "var(--fs-small)", display: "block", lineHeight: 1.25 }}>
                {current.title}
              </strong>
              <span className="meta">
                Step {step + 1} of {steps.length}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="btn btn--sm btn--ghost btn--icon"
            onClick={finish}
            aria-label="Close guide"
          >
            <IconClose size={15} />
          </button>
        </div>

        <p style={{ fontSize: "var(--fs-small)", lineHeight: 1.5 }}>{current.body}</p>

        <div className="row row--between">
          <div className="tour__dots" aria-hidden="true">
            {steps.map((_, i) => (
              <span key={i} className={`tour__dot${i === step ? " tour__dot--on" : ""}`} />
            ))}
          </div>
          <div className="row row--tight">
            {step > 0 && (
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setStep(step - 1)}>
                Back
              </button>
            )}
            {current.go && (
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  navigate(current.go!.to);
                  if (isLast) finish();
                  else setStep(step + 1);
                }}
              >
                {current.go.label}
              </button>
            )}
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => (isLast ? finish() : setStep(step + 1))}
            >
              {isLast ? "Done" : "Next"}
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}

/** Header button that brings the guide back. */
export function TourButton({ onClick }: { onClick(): void }) {
  return (
    <button
      type="button"
      className="btn btn--sm btn--ghost btn--icon"
      onClick={onClick}
      title="Show the getting-started tour"
      aria-label="Show the getting-started tour"
    >
      <IconHelp size={18} />
    </button>
  );
}

export { IconChart };
