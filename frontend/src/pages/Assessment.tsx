/**
 * Assessment orchestrator.
 *
 * **Three required steps, not six.** The previous flow front-loaded every
 * measurement audiology can perform, which is not what guidelines ask for and is
 * not what patients complete:
 *
 *  1. **About you** — history, and the only place character and laterality are
 *     asked (they used to be asked twice).
 *  2. **Hearing check** — calibration and audiometry as one continuous step,
 *     with calibration skipped entirely for returning patients on the same
 *     headphones.
 *  3. **How it affects you** — the stepped questionnaire battery.
 *
 * **Tinnitus pitch and loudness matching is offered afterwards as optional**,
 * because the AAO-HNSF clinical practice guideline states routine psychoacoustic
 * testing is not required for initial tinnitus assessment. It is offered rather
 * than dropped because it is what makes a therapy notch possible — so the choice
 * is presented with that trade-off stated, not hidden.
 *
 * Every step is saved to the server as it completes, so a dropped connection or a
 * refresh loses at most one step.
 */

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError, type Analysis, type Assessment as AssessmentRow } from "../api/client";
import { useSession } from "../state/session";
import { engine } from "../audio/engine";
import { CHARACTER_OPTIONS } from "../audio/procedures";
import {
  Chip,
  Disclosure,
  ErrorState,
  Field,
  Loading,
  OptionGroup,
  Panel,
  Readout,
  StepRail,
  UrgencyChip,
  fmt,
  useAsync,
} from "../components/ui";
import { Audiogram, Fingerprint, RadialGauge } from "../components/charts";
import Calibration, { type CalibrationResult } from "./assessment/Calibration";
import Audiometry, { type AudiometryResult } from "./assessment/Audiometry";
import TinnitusMatch, { type MatchResult } from "./assessment/TinnitusMatch";
import Questionnaires, { type QuestionnaireResult } from "./assessment/Questionnaires";

const STEPS = [
  { key: "intake", label: "About you", minutes: 2 },
  { key: "hearing", label: "Hearing check", minutes: 5 },
  { key: "questionnaires", label: "How it affects you", minutes: 3 },
  { key: "results", label: "Your results", minutes: 0 },
];

const COMORBIDITY_OPTIONS = [
  "Hypertension", "Type 2 diabetes", "Migraine", "Anxiety disorder", "Depression",
  "Vertigo", "Neck pain", "Jaw pain / TMJ", "Hypothyroidism", "Head injury",
  "Ear infection history", "Headache", "Visual disturbance",
];

type HearingPhase = "calibration" | "audiometry";

export default function Assessment() {
  const toast = useSession((s) => s.toast);
  const navigate = useNavigate();

  const [step, setStep] = useState(0);
  const [completed, setCompleted] = useState<Set<string>>(new Set());
  const [assessment, setAssessment] = useState<AssessmentRow | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [saving, setSaving] = useState(false);
  const [fatal, setFatal] = useState<unknown>(null);

  const [hearingPhase, setHearingPhase] = useState<HearingPhase>("calibration");
  const [offerOptional, setOfferOptional] = useState(false);
  const [doingOptional, setDoingOptional] = useState(false);

  const profile = useAsync(() => api.patients.me(), []);
  const instruments = useAsync(() => api.assessments.instruments(), []);

  // Intake
  const [character, setCharacter] = useState<string>(CHARACTER_OPTIONS[0]);
  const [laterality, setLaterality] = useState<"left" | "right" | "both" | "central">("both");
  const [onsetMonths, setOnsetMonths] = useState(12);
  const [pulsatile, setPulsatile] = useState(false);
  const [somatic, setSomatic] = useState(false);
  const [hyperacusis, setHyperacusis] = useState(false);
  const [hearingAids, setHearingAids] = useState(false);
  const [noiseYears, setNoiseYears] = useState(0);
  const [comorbidities, setComorbidities] = useState<string[]>([]);
  const [medications, setMedications] = useState("");
  const [consent, setConsent] = useState(false);

  useEffect(() => {
    const p = profile.data;
    if (!p) return;
    if (p.tinnitus_character) setCharacter(p.tinnitus_character);
    if (p.laterality) setLaterality(p.laterality as typeof laterality);
    if (p.duration_months) setOnsetMonths(Math.round(p.duration_months));
    setPulsatile(p.pulsatile);
    setSomatic(p.somatic_modulation);
    setHyperacusis(p.hyperacusis);
    setHearingAids(p.hearing_aid_use);
    setNoiseYears(p.noise_exposure_years ?? 0);
    setComorbidities(p.comorbidities ?? []);
    setMedications((p.medications ?? []).join(", "));
    setConsent(p.consent_research);
  }, [profile.data]);

  useEffect(() => () => engine.stopAll(0.2), []);

  function markDone(key: string, next: number) {
    setCompleted((prev) => new Set(prev).add(key));
    setStep(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveModule(body: Record<string, unknown>, modules: string[]) {
    let row = assessment;
    if (!row) {
      row = await api.assessments.create();
      setAssessment(row);
    }
    const updated = await api.assessments.save(row.id, { ...body, modules_done: modules });
    setAssessment(updated);
    return updated;
  }

  /* -- step handlers ------------------------------------------------------- */
  async function submitIntake() {
    setSaving(true);
    try {
      const onsetDate = new Date();
      onsetDate.setMonth(onsetDate.getMonth() - onsetMonths);
      await api.patients.updateMe({
        tinnitus_character: character,
        laterality,
        onset_date: onsetDate.toISOString().slice(0, 10),
        pulsatile,
        somatic_modulation: somatic,
        hyperacusis,
        hearing_aid_use: hearingAids,
        noise_exposure_years: noiseYears,
        comorbidities,
        medications: medications.split(",").map((m) => m.trim()).filter(Boolean),
        consent_research: consent,
      });
      await profile.reload();
      await saveModule({}, ["intake"]);
      setHearingPhase(profile.data?.has_saved_calibration ? "calibration" : "calibration");
      markDone("intake", 1);
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not save your details.", "crit");
    } finally {
      setSaving(false);
    }
  }

  /** Reuse the stored headphone calibration instead of repeating it. */
  async function reuseCalibration() {
    const saved = profile.data?.saved_device_profile;
    if (!saved) return;
    setSaving(true);
    try {
      engine.setCalibration({
        transducer: saved.transducer ?? "unknown",
        referenceDbfs: saved.output_gain_db ?? -22,
        referenceSplDb: saved.reference_spl_db ?? 65,
        ambientNoiseDb: saved.ambient_noise_db ?? null,
        calibratedAt: new Date().toISOString(),
      });
      await saveModule({ device_profile: { ...saved, reused: true } }, ["calibration"]);
      setHearingPhase("audiometry");
      toast("Using your saved headphone setup.", "ok");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not load your saved setup.", "crit");
    } finally {
      setSaving(false);
    }
  }

  async function submitCalibration(result: CalibrationResult) {
    setSaving(true);
    try {
      await saveModule({ device_profile: result, save_calibration: true }, ["calibration"]);
      setHearingPhase("audiometry");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not save calibration.", "crit");
    } finally {
      setSaving(false);
    }
  }

  async function submitAudiometry(result: AudiometryResult) {
    setSaving(true);
    try {
      await saveModule({ audiogram: result.audiogram }, ["audiometry"]);
      if (!result.reliable) toast("Hearing test flagged for review — see the notes in your report.", "crit");
      markDone("hearing", 2);
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not save the hearing test.", "crit");
    } finally {
      setSaving(false);
    }
  }

  async function submitQuestionnaires(result: QuestionnaireResult) {
    setSaving(true);
    try {
      await saveModule(
        {
          thi_items: result.thi_items,
          vas: result.vas,
          gad2_items: result.gad2_items,
          phq2_items: result.phq2_items,
          pss4_items: result.pss4_items,
          sleep_screen_items: result.sleep_screen_items,
          gad7_items: result.gad7_items,
          pss10_items: result.pss10_items,
          psqi_items: result.psqi_items,
          escalated_instruments: result.escalated,
          // A long form that was indicated but declined is recorded, not
          // dropped: the clinician needs to see an outstanding recommendation,
          // and "not asked" must never be confused with "asked and negative".
          deferred_instruments: result.deferred,
        },
        ["thi", "vas", "gad2", "phq2", "pss4", "sleep_screen", ...result.escalated]
      );
      if (result.deferred.length > 0) {
        toast("Saved. The questionnaires you skipped are flagged for your clinician.", "info");
      }
      setCompleted((prev) => new Set(prev).add("questionnaires"));
      // Offer the optional psychoacoustic battery rather than finalising straight
      // away — the patient chooses, having been told what it buys them.
      setOfferOptional(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      setFatal(error);
      toast(error instanceof ApiError ? error.message : "Could not save your answers.", "crit");
    } finally {
      setSaving(false);
    }
  }

  async function submitMatch(result: MatchResult) {
    setSaving(true);
    try {
      await saveModule(
        {
          tinnitus_bandwidth: result.tinnitus_bandwidth,
          pitch_match_hz: result.pitch_match_hz,
          pitch_match_confidence: result.pitch_match_confidence,
          pitch_match_ear: result.pitch_match_ear,
          octave_confusion: result.octave_confusion,
          pitch_match_trace: result.pitch_match_trace,
          loudness_match_db_hl: result.loudness_match_db_hl,
          loudness_match_db_sl: result.loudness_match_db_sl,
          mml_db_sl: result.mml_db_sl,
          ldl_left: result.ldl_left,
          ldl_right: result.ldl_right,
          ri_depth_pct: result.ri_depth_pct,
          ri_duration_s: result.ri_duration_s,
          ri_trace: result.ri_trace,
        },
        ["pitch_match", "loudness_match", "mml", "residual_inhibition"]
      );
      setDoingOptional(false);
      await finalise();
    } catch (error) {
      setFatal(error);
      toast(error instanceof ApiError ? error.message : "Could not save the tinnitus profile.", "crit");
    } finally {
      setSaving(false);
    }
  }

  async function finalise() {
    if (!assessment) return;
    setSaving(true);
    try {
      const finalised = await api.assessments.finalise(assessment.id);
      setAssessment(finalised.assessment);
      setAnalysis(finalised.analysis);
      setOfferOptional(false);
      if (finalised.analysis.red_flags.requires_human_review) {
        toast("Safety findings detected — your clinician has been alerted.", "crit");
      } else {
        toast("All done. Your therapy plan is ready.", "ok");
      }
      markDone("questionnaires", 3);
    } catch (error) {
      setFatal(error);
      toast(error instanceof ApiError ? error.message : "Could not finish the assessment.", "crit");
    } finally {
      setSaving(false);
    }
  }

  if (profile.loading) return <Loading label="Loading your record" rows={4} />;
  if (profile.error) return <ErrorState error={profile.error} retry={profile.reload} />;

  const totalMinutes = STEPS.reduce((sum, s) => sum + s.minutes, 0);

  return (
    <div className="stack stack-6">
      <header className="stack stack-2">
        <div className="row row--between">
          <div className="stack stack-1">
            <span className="label label--signal">Assessment</span>
            <h1>Tinnitus assessment</h1>
          </div>
          <div className="row row--tight">
            {assessment && <Chip tone="ghost">record #{assessment.id}</Chip>}
            {saving && <Chip tone="signal" live>saving</Chip>}
          </div>
        </div>
        <p className="lead">
          Three steps, about {totalMinutes} minutes. Everything saves as you go, so you can stop and come
          back whenever you like.
        </p>
      </header>

      <StepRail
        steps={STEPS}
        current={step}
        completed={completed}
        onJump={(i) => (i < step || completed.has(STEPS[i].key) ? setStep(i) : undefined)}
      />

      {fatal ? <ErrorState error={fatal} retry={() => setFatal(null)} /> : null}

      {/* ==================================================== 0 · intake === */}
      {step === 0 && (
        <div className="grid grid-sidebar" style={{ ["--aside" as string]: "300px" }}>
          <Panel title="Tell us about your tinnitus" bracketed>
            <div className="stack stack-5">
              <div className="stack stack-2">
                <span className="label">What does it sound like?</span>
                <OptionGroup<string>
                  options={CHARACTER_OPTIONS.map((c) => ({ value: c, label: c }))}
                  value={character}
                  onChange={setCharacter}
                  columns={3}
                />
              </div>

              <div className="stack stack-2">
                <span className="label">Where do you hear it?</span>
                <OptionGroup<"left" | "right" | "both" | "central">
                  options={[
                    { value: "both", label: "Both ears" },
                    { value: "left", label: "Left ear only" },
                    { value: "right", label: "Right ear only" },
                    { value: "central", label: "Inside my head" },
                  ]}
                  value={laterality}
                  onChange={setLaterality}
                  columns={2}
                />
                {(laterality === "left" || laterality === "right") && (
                  <Panel tone="info" tight>
                    <p className="meta">
                      A strictly one-sided percept is checked against your hearing thresholds. If the two
                      ears differ by 15 dB or more, imaging is recommended to rule out a cause on that
                      side — this is routine, and finding it early is the point.
                    </p>
                  </Panel>
                )}
              </div>

              <Field
                label={`How long have you had it? — ${fmt.months(onsetMonths)}`}
                hint="Tinnitus in the first year has the best chance of settling on its own."
              >
                <input
                  className="fader"
                  type="range"
                  min={1}
                  max={240}
                  value={onsetMonths}
                  onChange={(e) => setOnsetMonths(Number(e.target.value))}
                />
              </Field>

              <div className="stack stack-2">
                <span className="label">Does any of this apply?</span>
                <div className="stack stack-2">
                  {(
                    [
                      [pulsatile, setPulsatile, "It pulses in time with my heartbeat", "This changes the pathway — it needs a vascular assessment."],
                      [somatic, setSomatic, "It changes if I clench my jaw or turn my neck", "Points to a somatic component, which physiotherapy or dental work can treat."],
                      [hyperacusis, setHyperacusis, "Everyday sounds are uncomfortably loud", "Caps your therapy level and switches to a gentler protocol."],
                      [hearingAids, setHearingAids, "I wear hearing aids", ""],
                    ] as const
                  ).map(([value, setter, label, help], i) => (
                    <label key={i} className="option" style={{ cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={value as boolean}
                        onChange={(e) => (setter as (v: boolean) => void)(e.target.checked)}
                        style={{ accentColor: "var(--signal)", width: 16, height: 16 }}
                      />
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: "block" }}>{label}</span>
                        {help && <span className="meta" style={{ display: "block" }}>{help}</span>}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <Field
                label={`Years working around loud noise — ${noiseYears}`}
                hint="Machinery, music, power tools, firearms, aviation. Leave at zero if none."
              >
                <input
                  className="fader fader--data"
                  type="range"
                  min={0}
                  max={45}
                  value={noiseYears}
                  onChange={(e) => setNoiseYears(Number(e.target.value))}
                />
              </Field>

              <Disclosure summary="Medical history and medication (optional)" count={comorbidities.length}>
                <div className="stack stack-3">
                  <div className="row row--tight">
                    {COMORBIDITY_OPTIONS.map((option) => (
                      <button
                        key={option}
                        type="button"
                        className={`chip ${comorbidities.includes(option) ? "chip--signal" : "chip--ghost"}`}
                        style={{ cursor: "pointer" }}
                        onClick={() =>
                          setComorbidities((prev) =>
                            prev.includes(option) ? prev.filter((c) => c !== option) : [...prev, option]
                          )
                        }
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                  <Field label="Current medication" hint="Comma separated, with doses if you know them.">
                    <textarea
                      className="textarea"
                      value={medications}
                      onChange={(e) => setMedications(e.target.value)}
                      placeholder="e.g. Amitriptyline 10 mg at night, Vitamin D"
                    />
                  </Field>
                </div>
              </Disclosure>

              <label className="option" style={{ cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  style={{ accentColor: "var(--signal)", width: 16, height: 16 }}
                />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block" }}>Allow my anonymised data to be used for research</span>
                  <span className="meta" style={{ display: "block" }}>
                    Optional, and it changes nothing about your care. Only de-identified values ever leave
                    the platform.
                  </span>
                </span>
              </label>

              <div className="row row--end">
                <button type="button" className="btn btn--primary btn--lg" onClick={submitIntake} disabled={saving}>
                  Continue to the hearing check
                </button>
              </div>
            </div>
          </Panel>

          <Panel title="What happens" tight headPlain>
            <ol className="stack stack-3" style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-tiny)" }}>
              {STEPS.filter((s) => s.minutes > 0).map((s) => (
                <li key={s.key}>
                  <strong>{s.label}</strong>
                  <span className="meta" style={{ display: "block" }}>
                    about {s.minutes} min
                  </span>
                </li>
              ))}
            </ol>
            <hr className="rule" />
            <p className="meta">
              You will need headphones and a reasonably quiet room. There is an optional 5-minute
              pitch-matching test at the end — we will explain it and you can decide then.
            </p>
          </Panel>
        </div>
      )}

      {/* =================================================== 1 · hearing === */}
      {step === 1 && (
        <div className="stack stack-5">
          <div className="row row--tight">
            <Chip tone={hearingPhase === "calibration" ? "signal" : "ok"} dot>
              1 · Set up your headphones
            </Chip>
            <Chip tone={hearingPhase === "audiometry" ? "signal" : "ghost"} dot>
              2 · Hearing test
            </Chip>
          </div>

          {hearingPhase === "calibration" ? (
            <>
              {profile.data?.has_saved_calibration && (
                <Panel tone="ok" title="You have done this before" bracketed>
                  <div className="row row--between row--top">
                    <p className="meta" style={{ maxWidth: "60ch" }}>
                      We saved your headphone setup from last time
                      {profile.data.saved_device_profile?.model
                        ? ` (${profile.data.saved_device_profile.model})`
                        : ""}
                      . If you are using the same headphones at the same volume, you can skip straight to
                      the test.
                    </p>
                    <div className="row row--tight">
                      <button type="button" className="btn btn--primary" onClick={reuseCalibration} disabled={saving}>
                        Use my saved setup
                      </button>
                    </div>
                  </div>
                </Panel>
              )}
              <Calibration
                onComplete={submitCalibration}
                initial={assessment?.device_profile as Partial<CalibrationResult> | undefined}
              />
            </>
          ) : (
            <Audiometry onComplete={submitAudiometry} initialAudiogram={assessment?.audiogram} />
          )}
        </div>
      )}

      {/* ============================================ 2 · questionnaires === */}
      {step === 2 && !offerOptional && !doingOptional && (
        <Questionnaires
          instruments={instruments.data?.instruments ?? null}
          onComplete={submitQuestionnaires}
        />
      )}

      {/* -- optional psychoacoustics offer ---------------------------------- */}
      {step === 2 && offerOptional && !doingOptional && (
        <div className="grid grid-sidebar" style={{ ["--aside" as string]: "300px" }}>
          <Panel title="One optional extra — 5 minutes" bracketed tone="signal">
            <div className="stack stack-5">
              <p className="lead" style={{ fontSize: "var(--fs-body)" }}>
                We can measure the actual pitch and loudness of your tinnitus by playing tones and asking
                you to compare them.
              </p>

              <div className="grid grid-2">
                <Panel tone="sunken" tight>
                  <span className="label" style={{ color: "var(--ok-ink)" }}>
                    What it gives you
                  </span>
                  <ul className="stack stack-1" style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-small)", marginTop: "var(--s2)" }}>
                    <li>A therapy sound with a notch cut at <em>your</em> frequency</li>
                    <li>A test of whether masking is likely to help you</li>
                    <li>The number your clinician tracks the percept by</li>
                  </ul>
                </Panel>
                <Panel tone="sunken" tight>
                  <span className="label">If you skip it</span>
                  <ul className="stack stack-1" style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-small)", marginTop: "var(--s2)" }}>
                    <li>You still get a full assessment and a therapy plan</li>
                    <li>Your plan uses broadband sound instead of a notch</li>
                    <li>You can do this any time later</li>
                  </ul>
                </Panel>
              </div>

              <Panel tone="info" tight>
                <p className="meta">
                  This is genuinely optional. Clinical guidelines do not require pitch and loudness
                  matching for an initial tinnitus assessment — it is offered because it is the only thing
                  that makes a targeted notch possible, not because your assessment is incomplete without it.
                </p>
              </Panel>

              <div className="row">
                <button
                  type="button"
                  className="btn btn--primary btn--lg"
                  onClick={() => {
                    setDoingOptional(true);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  Yes, measure my tinnitus (5 min)
                </button>
                <button type="button" className="btn btn--lg" onClick={finalise} disabled={saving}>
                  Skip — show my results
                </button>
              </div>
            </div>
          </Panel>

          <Panel title="Why it is optional" tight headPlain>
            <p className="meta">
              The AAO-HNSF clinical practice guideline for tinnitus states that routine psychoacoustic
              testing is not required for initial assessment. Most services perform it selectively, when it
              will change management.
            </p>
            <hr className="rule" />
            <p className="meta">
              Your assessment already contains everything guidelines require: history, hearing thresholds,
              and a validated handicap measure.
            </p>
          </Panel>
        </div>
      )}

      {step === 2 && doingOptional && (
        <TinnitusMatch
          audiogram={assessment?.audiogram ?? {}}
          laterality={laterality}
          onComplete={submitMatch}
          onSkip={() => {
            setDoingOptional(false);
            void finalise();
          }}
        />
      )}

      {/* ==================================================== 3 · results === */}
      {step === 3 && (
        <ReviewStep assessment={assessment} analysis={analysis} onGoToTherapy={() => navigate("/therapy")} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------- */
function ReviewStep({
  assessment,
  analysis,
  onGoToTherapy,
}: {
  assessment: AssessmentRow | null;
  analysis: Analysis | null;
  onGoToTherapy(): void;
}) {
  const navigate = useNavigate();
  if (!assessment || !analysis) return <Loading label="Working out your results" />;

  const tri = analysis.derived?.tri ?? {};
  const outputs = analysis.prediction?.outputs ?? {};
  const flags = analysis.red_flags.flags;
  const escalations = (analysis as any).escalations ?? [];

  return (
    <div className="stack stack-6">
      {flags.length > 0 && (
        <Panel
          tone={analysis.red_flags.highest_urgency === "routine" ? "info" : "crit"}
          title="Please read this first"
          aside={<UrgencyChip urgency={analysis.red_flags.highest_urgency} />}
          bracketed
        >
          <div className="stack stack-3">
            {flags.map((flag) => (
              <div key={flag.code} className="stack stack-1">
                <div className="row row--tight">
                  <UrgencyChip urgency={flag.urgency} />
                  <strong style={{ fontSize: "var(--fs-small)" }}>{flag.title}</strong>
                </div>
                <p className="meta">{flag.evidence}</p>
                <p style={{ fontSize: "var(--fs-small)" }}>{flag.action}</p>
              </div>
            ))}
            <p className="meta">Your clinician has been alerted automatically.</p>
          </div>
        </Panel>
      )}

      <div className="grid grid-4">
        <Panel tight>
          <Readout
            label="Tinnitus handicap"
            value={assessment.thi_score}
            unit="/ 100"
            size="md"
            tone={(assessment.thi_score ?? 0) >= 58 ? "crit" : (assessment.thi_score ?? 0) >= 38 ? "warn" : "ok"}
            note={assessment.thi_grade}
          />
        </Panel>
        <Panel tight>
          <Readout
            label="Your pitch"
            value={assessment.pitch_match_hz ? fmt.hz(assessment.pitch_match_hz) : "not measured"}
            unit={assessment.pitch_match_hz ? "Hz" : ""}
            size="md"
            tone="data"
            note={assessment.pitch_match_hz ? "matched" : "optional test skipped"}
          />
        </Panel>
        <Panel tight>
          <Readout
            label="Hearing"
            value={assessment.hearing_grade ?? "—"}
            size="sm"
            note={`better ear ${fmt.db(analysis.audiogram?.better_ear_pta)} dB HL`}
          />
        </Panel>
        <Panel tight>
          <Readout
            label="Sleep"
            value={assessment.psqi_score ?? assessment.sleep_screen_score ?? "—"}
            unit={assessment.psqi_score !== null ? "/ 21" : "/ 3"}
            size="sm"
            note={assessment.psqi_grade || "screening question only"}
          />
        </Panel>
      </div>

      {escalations.length > 0 && (
        <Panel tone="info" title="Extra questions you were asked, and why" tight>
          <div className="stack stack-2">
            {escalations.map((e: any) => (
              <div key={e.instrument} className="row row--tight">
                <Chip tone="info">{String(e.instrument).toUpperCase()}</Chip>
                <span className="meta">{e.because}</span>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <div className="grid grid-sidebar" style={{ ["--aside" as string]: "340px" }}>
        <div className="stack stack-5">
          <Panel title="Your hearing" headPlain>
            <Audiogram audiogram={assessment.audiogram} pitchHz={assessment.pitch_match_hz} height={320} />
            {(analysis as any).audiometry_plan && (
              <p className="meta" style={{ marginTop: "var(--s3)" }}>
                {(analysis as any).audiometry_plan.basis}
              </p>
            )}
          </Panel>

          <Panel title="What we found" headPlain>
            <div className="stack stack-2">
              <p className="lead" style={{ fontSize: "var(--fs-body)" }}>
                {analysis.summary.headline}
              </p>
              <ul style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-small)" }} className="stack stack-1">
                {analysis.summary.findings.map((finding, i) => (
                  <li key={i}>{finding}</li>
                ))}
              </ul>
            </div>
          </Panel>

          {analysis.prediction && (
            <Panel title="What to expect" headPlain>
              <div className="stack stack-4">
                <div className="grid grid-3">
                  <Readout
                    label="Risk of worsening"
                    value={fmt.pct(outputs.worsening_risk, 0)}
                    size="sm"
                    tone={(outputs.worsening_risk ?? 0) >= 0.5 ? "crit" : (outputs.worsening_risk ?? 0) >= 0.25 ? "warn" : "ok"}
                    note="next 6 months"
                  />
                  <Readout
                    label="Therapy should help"
                    value={fmt.pct(outputs.therapy_response, 0)}
                    size="sm"
                    tone={(outputs.therapy_response ?? 0) >= 0.5 ? "ok" : "warn"}
                    note="likelihood"
                  />
                  <Readout
                    label="Projected handicap"
                    value={fmt.int(outputs.thi_6mo)}
                    unit="/ 100"
                    size="sm"
                    note="in 6 months"
                  />
                </div>
                {analysis.prediction.narratives?.worsening_risk && (
                  <p className="meta">{analysis.prediction.narratives.worsening_risk}</p>
                )}
              </div>
            </Panel>
          )}
        </div>

        <div className="stack stack-5">
          <Panel title="Reactivity index" headPlain tight>
            <div className="center stack stack-3">
              <RadialGauge
                value={tri.score ?? null}
                label="TRI"
                sublabel={tri.band}
                tone={(tri.score ?? 0) >= 60 ? "crit" : (tri.score ?? 0) >= 40 ? "warn" : "data"}
              />
              <p className="meta">{tri.recommended_intensity}</p>
            </div>
          </Panel>

          {assessment.pitch_match_hz && (
            <Panel title="Your signature" headPlain tight>
              <div className="center">
                <Fingerprint
                  signature={analysis.derived?.spectral_signature}
                  pitchHz={assessment.pitch_match_hz}
                  size={200}
                />
              </div>
            </Panel>
          )}

          {analysis.therapy && (
            <Panel title="Your plan is ready" tone="signal" tight>
              <div className="stack stack-3">
                <Readout
                  label="Daily target"
                  value={analysis.therapy.daily_minutes_target}
                  unit="min"
                  size="sm"
                  tone="signal"
                  note={`${analysis.therapy.program.length} sound blocks`}
                />
                <button type="button" className="btn btn--primary btn--block" onClick={onGoToTherapy}>
                  Start your therapy →
                </button>
                <button type="button" className="btn btn--ghost btn--block btn--sm" onClick={() => navigate("/results")}>
                  See the full report
                </button>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
