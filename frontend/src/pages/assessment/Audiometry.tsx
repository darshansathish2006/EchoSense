/**
 * Pure-tone audiometry step.
 *
 * Drives `ThresholdTracker` (modified Hughson-Westlake) across a frequency
 * sequence for each ear. Three details separate this from a "click if you hear a
 * beep" toy:
 *
 *  - **Randomised presentation timing.** The patient must not be able to predict
 *    when the tone arrives, or they will respond to the rhythm.
 *  - **Catch trials.** Every seventh presentation is silent. Responding to
 *    silence means the patient is guessing, and the whole audiogram is flagged.
 *  - **1 kHz retest.** The standard reliability check — the sequence starts and
 *    ends at 1 kHz and the two thresholds must agree within 10 dB.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { engine } from "../../audio/engine";
import { ThresholdTracker, shouldInsertCatchTrial, type Ear, type TrackerResult } from "../../audio/procedures";
import { Audiogram } from "../../components/charts";
import { Chip, Kbd, Panel, Readout, useHotkey } from "../../components/ui";
import { IconCheck } from "../../components/icons";

/**
 * Octave frequencies, 1 kHz first because it is the most reliably matched and
 * gives the patient a clear reference for what they are listening for. 1 kHz is
 * repeated at the end as the reliability retest.
 *
 * 3 kHz and 6 kHz are **not** in this list. Per the BSA recommended procedure they
 * are tested only when adjacent octaves differ by 20 dB or more — which is where a
 * notch could otherwise be missed. Testing them unconditionally would add four
 * threshold searches per patient for information the octave set usually already
 * determines.
 */
const CORE_SEQUENCE = [1000, 2000, 4000, 8000, 500, 250, 1000];
const INTER_OCTAVE_TRIGGERS: [number, number, number][] = [
  // [inter-octave frequency, lower octave, upper octave]
  [3000, 2000, 4000],
  [6000, 4000, 8000],
];
const INTER_OCTAVE_GAP_DB = 20;

/** Which inter-octave frequencies this ear's measured thresholds indicate. */
function interOctaveNeeded(thresholds: Record<string, number>): number[] {
  const needed: number[] = [];
  for (const [freq, low, high] of INTER_OCTAVE_TRIGGERS) {
    const a = thresholds[String(low)];
    const b = thresholds[String(high)];
    if (a === undefined || b === undefined) continue;
    if (Math.abs(b - a) >= INTER_OCTAVE_GAP_DB) needed.push(freq);
  }
  return needed;
}

type Phase = "idle" | "presenting" | "gap" | "done";

export interface AudiometryResult {
  audiogram: Record<Ear, Record<string, number>>;
  results: TrackerResult[];
  falsePositives: number;
  catchTrials: number;
  retestAgreementDb: number | null;
  reliable: boolean;
  notes: string[];
  interOctaveTested: Record<Ear, number[]>;
}

export default function Audiometry({
  onComplete,
  initialAudiogram,
}: {
  onComplete(result: AudiometryResult): void;
  initialAudiogram?: Record<string, Record<string, number>>;
}) {
  const [ear, setEar] = useState<Ear>("right");
  const [stepIndex, setStepIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [audiogram, setAudiogram] = useState<Record<Ear, Record<string, number>>>(() => ({
    left: { ...(initialAudiogram?.left ?? {}) },
    right: { ...(initialAudiogram?.right ?? {}) },
  }));
  const [results, setResults] = useState<TrackerResult[]>([]);
  const [isCatchTrial, setIsCatchTrial] = useState(false);
  const [falsePositives, setFalsePositives] = useState(0);
  const [catchTrials, setCatchTrials] = useState(0);
  const [responded, setResponded] = useState(false);
  const [presentations, setPresentations] = useState(0);
  const [retest, setRetest] = useState<{ first: number | null; second: number | null }>({ first: null, second: null });

  // Extra frequencies added mid-test when the 20 dB inter-octave rule fires.
  const [extraFreqs, setExtraFreqs] = useState<Record<Ear, number[]>>({ left: [], right: [] });

  const tracker = useRef<ThresholdTracker | null>(null);
  const timers = useRef<number[]>([]);
  const respondedRef = useRef(false);

  // The sequence for the current ear: core octaves, then any inter-octave
  // frequencies the measured thresholds turned out to indicate.
  const sequence = [...CORE_SEQUENCE, ...extraFreqs[ear]];
  const freq = sequence[Math.min(stepIndex, sequence.length - 1)];
  const isRetestStep = stepIndex === CORE_SEQUENCE.length - 1;
  const isInterOctave = stepIndex >= CORE_SEQUENCE.length;

  const clearTimers = useCallback(() => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  /** Fresh tracker whenever the ear or frequency changes. */
  useEffect(() => {
    tracker.current = new ThresholdTracker(freq, ear, { startDbHl: 40, maxDbHl: Math.min(90, engine.maxReachableHl(freq)) });
    setPhase("idle");
  }, [freq, ear]);

  const finishFrequency = useCallback(() => {
    const current = tracker.current;
    if (!current) return;
    const result = current.result();
    setResults((prev) => [...prev, result]);

    // Compute the next sequence from the thresholds *including* the one just
    // measured, so the inter-octave decision uses complete information.
    let sideThresholds = audiogram[ear];
    if (result.thresholdDbHl !== null) {
      sideThresholds = { ...sideThresholds, [String(freq)]: result.thresholdDbHl };
      setAudiogram((prev) => ({ ...prev, [ear]: sideThresholds }));
      if (freq === 1000) {
        setRetest((prev) =>
          prev.first === null
            ? { ...prev, first: result.thresholdDbHl }
            : { ...prev, second: result.thresholdDbHl }
        );
      }
    }

    const lastCoreIndex = CORE_SEQUENCE.length - 1;
    let extras = extraFreqs[ear];

    // Once the octave set is done, decide which inter-octave frequencies the BSA
    // 20 dB rule calls for on this ear.
    if (stepIndex === lastCoreIndex) {
      extras = interOctaveNeeded(sideThresholds);
      setExtraFreqs((prev) => ({ ...prev, [ear]: extras }));
    }

    const totalForEar = CORE_SEQUENCE.length + extras.length;
    if (stepIndex < totalForEar - 1) {
      setStepIndex((i) => i + 1);
    } else if (ear === "right") {
      setEar("left");
      setStepIndex(0);
    } else {
      setPhase("done");
    }
  }, [audiogram, ear, extraFreqs, freq, stepIndex]);

  /** Present one stimulus (or a silent catch trial) and open the response window. */
  const present = useCallback(async () => {
    const current = tracker.current;
    if (!current) return;
    await engine.resume();

    const catchTrial = shouldInsertCatchTrial(presentations);
    setIsCatchTrial(catchTrial);
    setResponded(false);
    respondedRef.current = false;
    setPhase("presenting");

    if (!catchTrial) {
      engine.playTone({ freq, dbHL: current.currentLevel, ear, durationMs: 1000, rampMs: 25, warble: false });
    } else {
      setCatchTrials((n) => n + 1);
    }

    // Response window: 1 s tone + 900 ms afterwards.
    const windowTimer = window.setTimeout(() => {
      const heard = respondedRef.current;
      setPresentations((n) => n + 1);

      if (catchTrial) {
        if (heard) setFalsePositives((n) => n + 1);
        setPhase("gap");
        const next = window.setTimeout(() => void present(), 700);
        timers.current.push(next);
        return;
      }

      const state = current.record(heard);
      setPhase("gap");
      if (state === "converged" || state === "ceiling") {
        const done = window.setTimeout(() => finishFrequency(), 500);
        timers.current.push(done);
      } else {
        const next = window.setTimeout(() => void present(), current.nextDelayMs());
        timers.current.push(next);
      }
    }, 1900);
    timers.current.push(windowTimer);
  }, [ear, freq, finishFrequency, presentations]);

  const respond = useCallback(() => {
    if (phase !== "presenting" || respondedRef.current) return;
    respondedRef.current = true;
    setResponded(true);
  }, [phase]);

  useHotkey(" ", respond, "I heard it", phase === "presenting");
  useHotkey("enter", respond, "I heard it", phase === "presenting");

  function start() {
    clearTimers();
    void present();
  }

  function stop() {
    clearTimers();
    engine.stopAll(0.05);
    setPhase("idle");
  }

  function skipFrequency() {
    clearTimers();
    engine.stopAll(0.05);
    finishFrequency();
  }

  function complete() {
    const agreement =
      retest.first !== null && retest.second !== null ? Math.abs(retest.first - retest.second) : null;
    const notes: string[] = [];
    if (falsePositives > 0) {
      notes.push(
        `${falsePositives} false-positive response${falsePositives > 1 ? "s" : ""} on ${catchTrials} silent catch trials — the patient responded when no tone was presented.`
      );
    }
    if (agreement !== null && agreement > 10) {
      notes.push(`1 kHz retest differed by ${agreement} dB (limit 10 dB) — thresholds are not reproducible.`);
    }
    const unreliable = results.filter((r) => !r.reliable);
    if (unreliable.length) {
      notes.push(`${unreliable.length} frequenc${unreliable.length > 1 ? "ies" : "y"} did not converge normally.`);
    }
    if (!notes.length) notes.push("Catch trials clean and 1 kHz retest within 10 dB — thresholds are reproducible.");

    const extras = extraFreqs.left.length + extraFreqs.right.length;
    notes.push(
      extras
        ? `${extras} inter-octave frequenc${extras > 1 ? "ies" : "y"} added because adjacent octaves `
          + `differed by ${INTER_OCTAVE_GAP_DB} dB or more (BSA recommended procedure).`
        : "No inter-octave testing indicated — adjacent octaves were within "
          + `${INTER_OCTAVE_GAP_DB} dB throughout.`
    );

    onComplete({
      audiogram,
      results,
      falsePositives,
      catchTrials,
      retestAgreementDb: agreement,
      reliable: falsePositives === 0 && (agreement === null || agreement <= 10) && unreliable.length === 0,
      notes,
      interOctaveTested: extraFreqs,
    });
  }

  const totalSteps = CORE_SEQUENCE.length * 2 + extraFreqs.left.length + extraFreqs.right.length;
  const doneSteps = (ear === "left" ? CORE_SEQUENCE.length + extraFreqs.right.length : 0) + stepIndex;
  const progress = Math.round((doneSteps / Math.max(1, totalSteps)) * 100);

  return (
    <div className="stack stack-5">
      <div className="grid grid-sidebar" style={{ ["--aside" as string]: "300px" }}>
        {/* -- test panel ----------------------------------------------------- */}
        <Panel bracketed>
          <div className="row row--between" style={{ marginBottom: "var(--s5)" }}>
            <div className="row row--tight">
              <Chip tone={ear === "right" ? "crit" : "info"} dot>
                {ear} ear
              </Chip>
              <Chip tone="ghost">
                {isRetestStep ? "1 kHz recheck" : `${doneSteps + 1} of ${totalSteps}`}
              </Chip>
              {isInterOctave && (
                <Chip tone="warn" title="Added because adjacent octaves differed by 20 dB or more">
                  extra frequency
                </Chip>
              )}
              {phase === "presenting" && !isCatchTrial && <Chip tone="signal" live>tone playing</Chip>}
              {phase === "presenting" && isCatchTrial && <Chip tone="ghost">listening…</Chip>}
            </div>
            <span className="mono meta">{progress}%</span>
          </div>

          <div className="center stack stack-5" style={{ paddingBlock: "var(--s6)" }}>
            <Readout
              label="Test frequency"
              value={freq >= 1000 ? `${freq / 1000}` : freq}
              unit={freq >= 1000 ? "kHz" : "Hz"}
              size="lg"
              tone="data"
            />

            <div>
              <span className="label center" style={{ marginBottom: "var(--s2)" }}>
                Presenting at
              </span>
              <Readout
                label=""
                value={tracker.current?.currentLevel ?? "—"}
                unit="dB HL"
                size="md"
                tone="signal"
              />
            </div>

            {phase === "idle" && (
              <div className="stack stack-3" style={{ maxWidth: "44ch", marginInline: "auto" }}>
                <p style={{ fontSize: "var(--fs-small)" }}>
                  Press the button <strong>every time you hear a tone</strong>, however faint — even if you are
                  not completely sure. The tones will come at unpredictable intervals and some will be very quiet.
                </p>
                <button type="button" className="btn btn--primary btn--lg" onClick={start}>
                  Start {ear} ear at {freq >= 1000 ? `${freq / 1000} kHz` : `${freq} Hz`}
                </button>
              </div>
            )}

            {(phase === "presenting" || phase === "gap") && (
              <div className="stack stack-3">
                <button
                  type="button"
                  className={`btn btn--lg ${responded ? "btn--ink" : "btn--primary"}`}
                  style={{ minWidth: 240, minHeight: 78, fontSize: "1.125rem" }}
                  onClick={respond}
                  disabled={phase !== "presenting"}
                >
                  {responded ? <><IconCheck size={15} />Response recorded</> : "I hear it"}
                </button>
                <p className="meta">
                  or press <Kbd>Space</Kbd>
                </p>
                <div className="row" style={{ justifyContent: "center" }}>
                  <button type="button" className="btn btn--sm btn--ghost" onClick={stop}>
                    Pause
                  </button>
                  <button type="button" className="btn btn--sm btn--ghost" onClick={skipFrequency}>
                    Skip this frequency
                  </button>
                </div>
              </div>
            )}

            {phase === "done" && (
              <div className="stack stack-3">
                <Chip tone="ok" dot>
                  both ears complete
                </Chip>
                <button type="button" className="btn btn--primary btn--lg" onClick={complete}>
                  Save audiogram and continue
                </button>
              </div>
            )}
          </div>

          {phase !== "idle" && phase !== "done" && (
            <>
              <hr className="rule" />
              <div className="row row--between">
                <span className="meta">
                  Presentation {(tracker.current?.presentationCount ?? 0) + 1} at this frequency
                </span>
                <span className="meta">
                  Catch trials: {catchTrials}
                  {falsePositives > 0 && (
                    <span style={{ color: "var(--crit-ink)" }}> · {falsePositives} false positive</span>
                  )}
                </span>
              </div>
            </>
          )}
        </Panel>

        {/* -- live audiogram + reliability ----------------------------------- */}
        <div className="stack stack-4">
          <Panel title="Live audiogram" tight headPlain>
            <Audiogram audiogram={audiogram} height={280} showLegend />
          </Panel>

          <Panel title="Reliability" tight headPlain>
            <div className="stack stack-2">
              <div className="row row--between">
                <span className="meta">Catch trials</span>
                <span className="mono" style={{ fontSize: "var(--fs-small)" }}>
                  {falsePositives}/{catchTrials} false
                </span>
              </div>
              <div className="row row--between">
                <span className="meta">1 kHz retest</span>
                <span className="mono" style={{ fontSize: "var(--fs-small)" }}>
                  {retest.first !== null && retest.second !== null
                    ? `${Math.abs(retest.first - retest.second)} dB`
                    : retest.first !== null
                      ? "pending"
                      : "—"}
                </span>
              </div>
              <div className="row row--between">
                <span className="meta">Frequencies done</span>
                <span className="mono" style={{ fontSize: "var(--fs-small)" }}>
                  {results.length}/{totalSteps}
                </span>
              </div>
              <div className="row row--between">
                <span className="meta">Extra frequencies</span>
                <span className="mono" style={{ fontSize: "var(--fs-small)" }}>
                  {extraFreqs.right.length + extraFreqs.left.length || "none"}
                </span>
              </div>
              <p className="meta dim" style={{ marginTop: "var(--s2)" }}>
                Silent catch trials are inserted periodically. A response to silence means guessing, and the
                report will say so.
              </p>
              <p className="meta dim">
                We test octave frequencies as standard and only add 3 or 6 kHz if your thresholds jump by
                20 dB or more between neighbours — the point where a dip could otherwise be missed.
              </p>
            </div>
          </Panel>

          {phase === "done" && results.some((r) => !r.reliable) && (
            <Panel tone="warn" tight>
              <span className="label">Frequencies to repeat</span>
              <ul style={{ margin: "var(--s2) 0 0", paddingLeft: "var(--s5)", fontSize: "var(--fs-tiny)" }}>
                {results
                  .filter((r) => !r.reliable)
                  .map((r, i) => (
                    <li key={i}>
                      {r.ear} {r.freq} Hz — {r.note}
                    </li>
                  ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
