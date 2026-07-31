/**
 * Psychoacoustic tinnitus characterisation.
 *
 * Five measurements, in the order an audiologist takes them, because each depends
 * on the one before:
 *
 *  1. **Character and bandwidth** — decides whether pitch matching is meaningful.
 *  2. **Pitch match** — 2AFC bracketing, then an explicit octave-confusion check.
 *  3. **Loudness match** — reported in dB *sensation level*, referenced to the
 *     patient's own threshold at the matched frequency.
 *  4. **Comfort limits (LDL)** and **minimum masking level**.
 *  5. **Residual inhibition** — a timed masker followed by a sampled recovery curve.
 *
 * The octave check in step 2 is not optional polish. Patients routinely match an
 * octave away from their true percept, and the therapy engine refuses to place a
 * notch on a match that has not passed it.
 */

import { useEffect, useRef, useState } from "react";
import { engine, type Ear as AudioEar } from "../../audio/engine";
import {
  BANDWIDTH_OPTIONS,
  PitchMatcher,
  RI_SAMPLE_TIMES,
  analyseResidualInhibition,
  interpretLoudnessMatch,
  interpretMml,
  toSensationLevel,
  type PitchResult,
  type RiSample,
} from "../../audio/procedures";
import { RiCurve } from "../../components/charts";
import { Chip, Fader, OptionGroup, Panel, Readout, StepRail, fmt } from "../../components/ui";
import { IconPlay, IconStop } from "../../components/icons";

export interface MatchResult {
  tinnitus_bandwidth: "tonal" | "narrowband" | "broadband";
  character: string;
  pitch_match_hz: number | null;
  pitch_match_confidence: number | null;
  octave_confusion: boolean | null;
  pitch_match_trace: unknown[];
  pitch_match_ear: "left" | "right" | "both";
  loudness_match_db_hl: number | null;
  loudness_match_db_sl: number | null;
  mml_db_sl: number | null;
  ldl_left: number | null;
  ldl_right: number | null;
  ri_depth_pct: number | null;
  ri_duration_s: number | null;
  ri_trace: RiSample[];
}

const SUBSTEPS = [
  { key: "character", label: "Type of sound" },
  { key: "pitch", label: "Pitch match" },
  { key: "loudness", label: "Loudness" },
  { key: "limits", label: "Comfort & masking" },
  { key: "ri", label: "Quiet test" },
];

/** Interpolate the audiometric threshold at an arbitrary frequency. */
function thresholdAt(audiogram: Record<string, Record<string, number>>, ear: string, hz: number): number | null {
  const side = audiogram[ear] ?? {};
  const points = Object.entries(side)
    .map(([f, db]) => ({ f: Number(f), db: Number(db) }))
    .filter((p) => Number.isFinite(p.f) && Number.isFinite(p.db))
    .sort((a, b) => a.f - b.f);
  if (!points.length) return null;
  if (hz <= points[0].f) return points[0].db;
  if (hz >= points[points.length - 1].f) return points[points.length - 1].db;
  for (let i = 0; i < points.length - 1; i++) {
    if (hz >= points[i].f && hz <= points[i + 1].f) {
      const t = (Math.log2(hz) - Math.log2(points[i].f)) / (Math.log2(points[i + 1].f) - Math.log2(points[i].f));
      return points[i].db + t * (points[i + 1].db - points[i].db);
    }
  }
  return null;
}

export default function TinnitusMatch({
  audiogram,
  laterality,
  character,
  onComplete,
  onSkip,
}: {
  audiogram: Record<string, Record<string, number>>;
  laterality: string | null;
  /** Already captured at intake — not asked again here. */
  character?: string | null;
  onComplete(result: MatchResult): void;
  onSkip?(): void;
}) {
  const [step, setStep] = useState(0);
  const [done, setDone] = useState<Set<string>>(new Set());

  const [bandwidth, setBandwidth] = useState<"tonal" | "narrowband" | "broadband">("tonal");

  const matcher = useRef(new PitchMatcher());
  const [pair, setPair] = useState(() => matcher.current.pair());
  const [pitchResult, setPitchResult] = useState<PitchResult | null>(null);
  const [pitchPhase, setPitchPhase] = useState<"bracketing" | "retest" | "octave" | "done">("bracketing");
  const [retestPair, setRetestPair] = useState<{ aHz: number; bHz: number } | null>(null);
  const [retestAgreed, setRetestAgreed] = useState<boolean | null>(null);
  const [octaveCandidates, setOctaveCandidates] = useState<number[]>([]);

  const [loudnessDbHl, setLoudnessDbHl] = useState(20);
  const [mmlDbHl, setMmlDbHl] = useState(30);
  const [ldl, setLdl] = useState<{ left: number | null; right: number | null }>({ left: null, right: null });
  const [ldlProbe, setLdlProbe] = useState(70);
  const [ldlEar, setLdlEar] = useState<"left" | "right">("right");

  const [riPhase, setRiPhase] = useState<"idle" | "masking" | "rating" | "done">("idle");
  const [riIndex, setRiIndex] = useState(0);
  const [riTrace, setRiTrace] = useState<RiSample[]>([]);
  const [riCurrent, setRiCurrent] = useState(100);
  const [maskCountdown, setMaskCountdown] = useState(0);

  const handleRef = useRef<{ stop(f?: number): void; setLevelDb(db: number, r?: number): void } | null>(null);
  const timers = useRef<number[]>([]);

  const matchEar: AudioEar = laterality === "left" || laterality === "right" ? (laterality as AudioEar) : "both";
  const referenceEar = laterality === "left" ? "left" : "right";
  const pitchHz = pitchResult?.hz ?? null;
  const thresholdDbHl = pitchHz ? thresholdAt(audiogram, referenceEar, pitchHz) : null;

  useEffect(
    () => () => {
      handleRef.current?.stop(0.1);
      timers.current.forEach((t) => window.clearTimeout(t));
      engine.stopAll(0.1);
    },
    []
  );

  function stopSound() {
    handleRef.current?.stop(0.15);
    handleRef.current = null;
  }

  async function playProbe(hz: number, dbHL: number, ms = 1600) {
    await engine.resume();
    stopSound();
    engine.playTone({ freq: hz, dbHL, ear: matchEar, durationMs: ms, rampMs: 30 });
  }

  function advance(key: string, next: number) {
    setDone((prev) => new Set(prev).add(key));
    stopSound();
    engine.stopAll(0.15);
    setStep(next);
  }

  /* -- pitch matching ----------------------------------------------------- */
  const probeLevel = 35;

  function choose(hz: number) {
    matcher.current.choose(hz);
    const next = matcher.current.pair();
    setPair(next);
    if (next.done) {
      // Reliability check before the octave check: re-present the very first
      // comparison and see whether the same answer comes back.
      setRetestPair(matcher.current.retrialPair());
      setPitchPhase("retest");
    }
  }

  function recordRetest(hz: number) {
    const agreed = matcher.current.recordRetrial(hz);
    setRetestAgreed(agreed);
    setOctaveCandidates(matcher.current.octaveCandidates());
    setPitchPhase("octave");
  }

  function confirmOctave(hz: number) {
    const bracketed = matcher.current.result().hz;
    const confusion = Math.abs(Math.log2(hz / bracketed)) > 0.5;
    setPitchResult(matcher.current.result(hz, confusion));
    setPitchPhase("done");
    // Start the loudness search a little above the threshold at the matched pitch.
    const base = thresholdAt(audiogram, referenceEar, hz);
    setLoudnessDbHl(Math.round(((base ?? 15) + 8) / 5) * 5);
    setMmlDbHl(Math.round(((base ?? 15) + 18) / 5) * 5);
  }

  function skipPitch() {
    setPitchResult(null);
    advance("pitch", 2);
  }

  function restartPitch() {
    matcher.current = new PitchMatcher();
    setPair(matcher.current.pair());
    setPitchResult(null);
    setRetestPair(null);
    setRetestAgreed(null);
    setPitchPhase("bracketing");
  }

  /* -- residual inhibition ------------------------------------------------ */
  async function startRi() {
    if (!pitchHz) return;
    await engine.resume();
    setRiPhase("masking");
    setRiTrace([]);
    setRiIndex(0);

    // Masker 10 dB above the MML for 45 s — the standard RI induction.
    const handle = engine.playBandNoise({
      centreHz: pitchHz,
      bandwidthOctaves: 0.5,
      dbfs: engine.hlToDbfs(mmlDbHl + 10, pitchHz),
      ear: matchEar,
      fadeInS: 1,
    });
    handleRef.current = handle;

    let remaining = 45;
    setMaskCountdown(remaining);
    const tick = window.setInterval(() => {
      remaining -= 1;
      setMaskCountdown(remaining);
      if (remaining <= 0) window.clearInterval(tick);
    }, 1000);

    const stopTimer = window.setTimeout(() => {
      handle.stop(0.3);
      handleRef.current = null;
      window.clearInterval(tick);
      setRiPhase("rating");
      setRiCurrent(100);
    }, 45_000);
    timers.current.push(stopTimer as unknown as number);
  }

  function recordRiSample() {
    const sample = { t: RI_SAMPLE_TIMES[riIndex], loudness_pct: riCurrent };
    const next = [...riTrace, sample];
    setRiTrace(next);
    if (riIndex + 1 >= RI_SAMPLE_TIMES.length) setRiPhase("done");
    else setRiIndex(riIndex + 1);
  }

  const riAnalysis = riTrace.length >= 2 ? analyseResidualInhibition(riTrace) : null;

  /* -- completion --------------------------------------------------------- */
  function finish() {
    stopSound();
    engine.stopAll(0.2);
    const analysis = riTrace.length >= 2 ? analyseResidualInhibition(riTrace) : null;
    onComplete({
      tinnitus_bandwidth: bandwidth,
      character: character ?? "",
      pitch_match_hz: pitchHz,
      pitch_match_confidence: pitchResult?.confidence ?? null,
      octave_confusion: pitchResult ? pitchResult.octaveConfusion : null,
      pitch_match_trace: pitchResult?.trace ?? [],
      pitch_match_ear: matchEar === "both" ? "both" : (matchEar as "left" | "right"),
      loudness_match_db_hl: pitchHz ? loudnessDbHl : null,
      loudness_match_db_sl: pitchHz ? toSensationLevel(loudnessDbHl, thresholdDbHl) : null,
      mml_db_sl: pitchHz ? toSensationLevel(mmlDbHl, thresholdDbHl) : null,
      ldl_left: ldl.left,
      ldl_right: ldl.right,
      ri_depth_pct: analysis?.depthPct ?? null,
      ri_duration_s: analysis?.durationS ?? null,
      ri_trace: riTrace,
    });
  }

  const loudnessSl = toSensationLevel(loudnessDbHl, thresholdDbHl);
  const mmlSl = toSensationLevel(mmlDbHl, thresholdDbHl);

  return (
    <div className="stack stack-5">
      <StepRail steps={SUBSTEPS} current={step} completed={done} onJump={(i) => setStep(i)} />

      {/* ================================================== 1 · character === */}
      {step === 0 && (
        <Panel title="Does your tinnitus have a clear pitch?" bracketed>
          <div className="stack stack-5">
            {character && (
              <p className="meta">
                You told us it sounds like <strong>{character.toLowerCase()}</strong>. One more question
                before we start playing tones.
              </p>
            )}

            <div className="stack stack-2">
              <span className="label">Which is closest?</span>
              <OptionGroup<"tonal" | "narrowband" | "broadband">
                options={BANDWIDTH_OPTIONS}
                value={bandwidth}
                onChange={setBandwidth}
              />
              {bandwidth === "broadband" && (
                <Panel tone="info" tight>
                  <p className="meta">
                    A percept with no identifiable pitch cannot be matched to a frequency, and a notch has nothing
                    to be placed on. You can skip pitch matching — the therapy engine will prescribe broadband
                    enrichment instead, which is the correct approach for this presentation.
                  </p>
                </Panel>
              )}
            </div>

            <div className="row row--between">
              {onSkip ? (
                <button type="button" className="btn btn--ghost btn--sm" onClick={onSkip}>
                  Skip this — show my results
                </button>
              ) : (
                <span />
              )}
              <button type="button" className="btn btn--primary" onClick={() => advance("character", 1)}>
                Continue to pitch matching
              </button>
            </div>
          </div>
        </Panel>
      )}

      {/* ===================================================== 2 · pitch === */}
      {step === 1 && (
        <div className="grid grid-sidebar" style={{ ["--aside" as string]: "290px" }}>
          <Panel title="Pitch matching" bracketed>
            {pitchPhase === "bracketing" && (
              <div className="stack stack-5">
                <p style={{ fontSize: "var(--fs-small)", maxWidth: "62ch" }}>
                  You will hear two tones. Play each as many times as you like, then choose the one that is{" "}
                  <strong>closer to your tinnitus</strong>. Neither will match exactly — just pick the nearer one.
                  The search narrows automatically.
                </p>

                <div className="grid grid-2">
                  {(
                    [
                      { hz: pair.aHz, key: "A" },
                      { hz: pair.bHz, key: "B" },
                    ] as const
                  ).map((option) => (
                    <Panel key={option.key} tone="sunken" tight>
                      <div className="stack stack-3 center">
                        <span className="label">Tone {option.key}</span>
                        <Readout label="" value={fmt.hz(option.hz)} unit="Hz" size="md" tone="data" />
                        <button
                          type="button"
                          className="btn btn--block"
                          onClick={() => playProbe(option.hz, probeLevel)}
                        >
                          <IconPlay size={15} />Play
                        </button>
                        <button
                          type="button"
                          className="btn btn--primary btn--block"
                          onClick={() => choose(option.hz)}
                        >
                          Closer to mine
                        </button>
                      </div>
                    </Panel>
                  ))}
                </div>

                <div className="row row--between">
                  <span className="meta">
                    Trial {pair.step + 1} · bracket {fmt.hz(pair.aHz)}–{fmt.hz(pair.bHz)} Hz
                  </span>
                  <button type="button" className="btn btn--sm btn--ghost" onClick={skipPitch}>
                    I cannot match it — skip
                  </button>
                </div>
              </div>
            )}

            {pitchPhase === "retest" && retestPair && (
              <div className="stack stack-5">
                <Panel tone="info" tight>
                  <span className="label">Reliability check</span>
                  <p className="meta" style={{ marginTop: "var(--s1)" }}>
                    Here is the very first pair again. Choose the one closer to your tinnitus — there is no right
                    answer, we are only checking that the same question gets the same answer. If it does not, a
                    therapy notch will not be placed on this match.
                  </p>
                </Panel>

                <div className="grid grid-2">
                  {(
                    [
                      { hz: retestPair.aHz, key: "A" },
                      { hz: retestPair.bHz, key: "B" },
                    ] as const
                  ).map((option) => (
                    <Panel key={option.key} tone="sunken" tight>
                      <div className="stack stack-3 center">
                        <span className="label">Tone {option.key}</span>
                        <Readout label="" value={fmt.hz(option.hz)} unit="Hz" size="md" tone="data" />
                        <button type="button" className="btn btn--block" onClick={() => playProbe(option.hz, probeLevel)}>
                          <IconPlay size={15} />Play
                        </button>
                        <button
                          type="button"
                          className="btn btn--primary btn--block"
                          onClick={() => recordRetest(option.hz)}
                        >
                          Closer to mine
                        </button>
                      </div>
                    </Panel>
                  ))}
                </div>
              </div>
            )}

            {pitchPhase === "octave" && (
              <div className="stack stack-5">
                {retestAgreed !== null && (
                  <Panel tone={retestAgreed ? "ok" : "crit"} tight>
                    <span className="label">Retest {retestAgreed ? "passed" : "failed"}</span>
                    <p className="meta" style={{ marginTop: "var(--s1)" }}>
                      {retestAgreed
                        ? "The repeated comparison produced the same answer — the match is reproducible."
                        : "The repeated comparison produced a different answer. The match is recorded but flagged as not reproducible, and the therapy engine will withhold the notch."}
                    </p>
                  </Panel>
                )}
                <Panel tone="info" tight>
                  <span className="label">Octave confirmation</span>
                  <p className="meta" style={{ marginTop: "var(--s1)" }}>
                    This step exists because octave confusion is extremely common — patients often match a tone
                    one octave above or below their real percept. Compare all three and choose the true match.
                  </p>
                </Panel>

                <div className="grid grid-3">
                  {octaveCandidates.map((hz, i) => (
                    <Panel key={hz} tone="sunken" tight>
                      <div className="stack stack-3 center">
                        <span className="label">{i === 0 ? "One octave lower" : i === 1 ? "Bracketed match" : "One octave higher"}</span>
                        <Readout label="" value={fmt.hz(hz)} unit="Hz" size="sm" tone="data" />
                        <button type="button" className="btn btn--sm btn--block" onClick={() => playProbe(hz, probeLevel)}>
                          <IconPlay size={15} />Play
                        </button>
                        <button type="button" className="btn btn--primary btn--sm btn--block" onClick={() => confirmOctave(hz)}>
                          This one
                        </button>
                      </div>
                    </Panel>
                  ))}
                </div>
              </div>
            )}

            {pitchResult && (
              <div className="stack stack-4">
                <div className="row" style={{ gap: "var(--s8)" }}>
                  <Readout label="Matched pitch" value={fmt.hz(pitchResult.hz)} unit="Hz" size="lg" tone="signal" />
                  <Readout
                    label="Confidence"
                    value={Math.round(pitchResult.confidence * 100)}
                    unit="%"
                    size="md"
                    tone={pitchResult.confidence >= 0.75 ? "ok" : pitchResult.confidence >= 0.5 ? "warn" : "crit"}
                  />
                  <Readout
                    label="Threshold there"
                    value={thresholdDbHl === null ? "—" : Math.round(thresholdDbHl)}
                    unit="dB HL"
                    size="md"
                  />
                </div>

                {pitchResult.octaveConfusion && (
                  <Panel tone="warn" tight>
                    <p className="meta">
                      <strong>Octave confusion detected and corrected.</strong> The bracketing search converged one
                      octave away from the tone you confirmed. This is recorded so the clinician knows the initial
                      match was unstable.
                    </p>
                  </Panel>
                )}

                <p className="meta">{pitchResult.note}</p>

                <div className="row row--between">
                  <button
                    type="button"
                    className="btn btn--sm btn--ghost"
                    onClick={restartPitch}
                  >
                    Redo pitch match
                  </button>
                  <button type="button" className="btn btn--primary" onClick={() => advance("pitch", 2)}>
                    Continue to loudness
                  </button>
                </div>
              </div>
            )}
          </Panel>

          <Panel title="How this works" tight headPlain>
            <div className="stack stack-3">
              <p className="meta">
                Naming a frequency is almost impossible. Judging which of two tones is <em>closer</em> is
                reliable, so the search only ever asks that and halves the bracket each round.
              </p>
              <div className="tickrule" />
              <div className="stack stack-1">
                <span className="label">Search trace</span>
                {matcher.current.trace.length === 0 ? (
                  <span className="meta dim">No trials yet</span>
                ) : (
                  matcher.current.trace.map((t) => (
                    <div key={t.step} className="row row--between mono" style={{ fontSize: "var(--fs-micro)" }}>
                      <span className="dim">#{t.step + 1}</span>
                      <span className="dim">
                        {fmt.hz(t.aHz)} / {fmt.hz(t.bHz)}
                      </span>
                      <span style={{ color: "var(--signal-ink)" }}>{fmt.hz(t.chosenHz)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </Panel>
        </div>
      )}

      {/* ================================================== 3 · loudness === */}
      {step === 2 && (
        <Panel title="Loudness matching" bracketed>
          {!pitchHz ? (
            <div className="stack stack-3">
              <p className="meta">
                Loudness matching needs a matched frequency. Since pitch matching was skipped, this measurement
                is skipped too.
              </p>
              <div className="row row--end">
                <button type="button" className="btn btn--primary" onClick={() => advance("loudness", 3)}>
                  Continue
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-sidebar" style={{ ["--aside" as string]: "260px" }}>
              <div className="stack stack-5">
                <p style={{ fontSize: "var(--fs-small)", maxWidth: "62ch" }}>
                  A tone at your matched pitch of <strong>{fmt.hzFull(pitchHz)}</strong> will play. Adjust the
                  level until it is <strong>exactly as loud as your tinnitus</strong> — not louder, not quieter.
                </p>

                <Fader
                  label="Tone level"
                  value={loudnessDbHl}
                  min={-10}
                  max={Math.min(90, engine.maxReachableHl(pitchHz))}
                  step={1}
                  unit="dB HL"
                  onChange={setLoudnessDbHl}
                  lowLabel="quieter"
                  highLabel="louder"
                />

                <div className="row">
                  <button type="button" className="btn btn--primary" onClick={() => playProbe(pitchHz, loudnessDbHl, 2200)}>
                    <IconPlay size={15} />Play at this level
                  </button>
                  <button type="button" className="btn btn--ghost" onClick={stopSound}>
                    <IconStop size={15} />Stop
                  </button>
                </div>

                <Panel tone="sunken" tight>
                  <p className="meta">
                    Most people are surprised here: tinnitus is usually only a few decibels above threshold even
                    when it feels overwhelming. That gap between measured loudness and experienced intrusiveness
                    is the single most important thing this assessment demonstrates — and it is why treatment
                    targets the distress rather than the volume.
                  </p>
                </Panel>

                <div className="row row--end">
                  <button type="button" className="btn btn--primary" onClick={() => advance("loudness", 3)}>
                    Continue to masking
                  </button>
                </div>
              </div>

              <div className="stack stack-4">
                <Readout label="Absolute level" value={loudnessDbHl} unit="dB HL" size="md" />
                <Readout
                  label="Sensation level"
                  value={loudnessSl === null ? "—" : loudnessSl.toFixed(1)}
                  unit="dB SL"
                  size="lg"
                  tone="signal"
                  note="above your own threshold"
                />
                <p className="meta">{interpretLoudnessMatch(loudnessSl)}</p>
              </div>
            </div>
          )}
        </Panel>
      )}

      {/* ============================================ 4 · limits & masking === */}
      {step === 3 && (
        <div className="stack stack-5">
          <Panel title="Loudness discomfort level" bracketed>
            <div className="grid grid-sidebar" style={{ ["--aside" as string]: "260px" }}>
              <div className="stack stack-4">
                <p style={{ fontSize: "var(--fs-small)", maxWidth: "62ch" }}>
                  This sets a safety ceiling for your therapy. Raise the level until the sound becomes{" "}
                  <strong>uncomfortably loud</strong> — not painful. Stop as soon as you would want to turn it
                  down. Your therapy will be capped 20 dB below whatever you record here.
                </p>

                <div className="btn-group">
                  {(["right", "left"] as const).map((ear) => (
                    <button
                      key={ear}
                      type="button"
                      className="btn btn--sm"
                      aria-pressed={ldlEar === ear}
                      onClick={() => setLdlEar(ear)}
                    >
                      {ear} ear
                    </button>
                  ))}
                </div>

                <Fader
                  label={`Level (${ldlEar} ear)`}
                  value={ldlProbe}
                  min={40}
                  max={Math.min(100, engine.maxReachableHl(1000))}
                  step={5}
                  unit="dB HL"
                  onChange={setLdlProbe}
                  tone="data"
                  lowLabel="40"
                  highLabel="100"
                />

                <div className="row">
                  <button
                    type="button"
                    className="btn"
                    onClick={async () => {
                      await engine.resume();
                      engine.playTone({ freq: 1000, dbHL: ldlProbe, ear: ldlEar, durationMs: 1200, rampMs: 40 });
                    }}
                  >
                    <IconPlay size={15} />Play 1 kHz
                  </button>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => setLdl((prev) => ({ ...prev, [ldlEar]: ldlProbe }))}
                  >
                    This is uncomfortably loud
                  </button>
                </div>
              </div>

              <div className="stack stack-3">
                <Readout
                  label="LDL right"
                  value={ldl.right ?? "—"}
                  unit="dB HL"
                  size="sm"
                  tone={ldl.right !== null && ldl.right < 80 ? "warn" : undefined}
                />
                <Readout
                  label="LDL left"
                  value={ldl.left ?? "—"}
                  unit="dB HL"
                  size="sm"
                  tone={ldl.left !== null && ldl.left < 80 ? "warn" : undefined}
                />
                {(ldl.left !== null && ldl.left < 80) || (ldl.right !== null && ldl.right < 80) ? (
                  <Panel tone="warn" tight>
                    <p className="meta">
                      A discomfort level below 80 dB HL indicates reduced sound tolerance. The therapy engine will
                      switch to a graded desensitisation protocol and cap output accordingly.
                    </p>
                  </Panel>
                ) : (
                  <p className="meta dim">Optional but recommended — it sets the hard output cap on your therapy.</p>
                )}
              </div>
            </div>
          </Panel>

          <Panel title="Minimum masking level" bracketed>
            {!pitchHz ? (
              <p className="meta">Requires a matched frequency — skipped.</p>
            ) : (
              <div className="grid grid-sidebar" style={{ ["--aside" as string]: "260px" }}>
                <div className="stack stack-4">
                  <p style={{ fontSize: "var(--fs-small)", maxWidth: "62ch" }}>
                    Now a band of noise around your tinnitus frequency. Start low and raise it until your
                    tinnitus is <strong>just covered</strong> — the moment you can no longer hear it. Then stop.
                  </p>

                  <Fader
                    label="Masker level"
                    value={mmlDbHl}
                    min={-5}
                    max={Math.min(95, engine.maxReachableHl(pitchHz))}
                    step={1}
                    unit="dB HL"
                    onChange={(value) => {
                      setMmlDbHl(value);
                      handleRef.current?.setLevelDb(engine.hlToDbfs(value, pitchHz), 0.1);
                    }}
                    tone="data"
                    lowLabel="inaudible"
                    highLabel="loud"
                  />

                  <div className="row">
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={async () => {
                        await engine.resume();
                        stopSound();
                        handleRef.current = engine.playBandNoise({
                          centreHz: pitchHz,
                          bandwidthOctaves: 0.5,
                          dbfs: engine.hlToDbfs(mmlDbHl, pitchHz),
                          ear: matchEar,
                          fadeInS: 0.6,
                        });
                      }}
                    >
                      <IconPlay size={15} />Start masker
                    </button>
                    <button type="button" className="btn btn--ghost" onClick={stopSound}>
                      <IconStop size={15} />Stop
                    </button>
                  </div>
                </div>

                <div className="stack stack-3">
                  <Readout
                    label="Minimum masking level"
                    value={mmlSl === null ? "—" : mmlSl.toFixed(1)}
                    unit="dB SL"
                    size="lg"
                    tone="data"
                  />
                  <p className="meta">{interpretMml(mmlSl)}</p>
                </div>
              </div>
            )}

            <hr className="rule" />
            <div className="row row--end">
              <button type="button" className="btn btn--primary" onClick={() => advance("limits", 4)}>
                Continue to residual inhibition
              </button>
            </div>
          </Panel>
        </div>
      )}

      {/* =========================================== 5 · residual inhibition */}
      {step === 4 && (
        <div className="grid grid-sidebar" style={{ ["--aside" as string]: "320px" }}>
          <Panel title="Residual inhibition" bracketed>
            {!pitchHz ? (
              <div className="stack stack-3">
                <p className="meta">Requires a matched frequency — skipped.</p>
                <div className="row row--end">
                  <button type="button" className="btn btn--primary" onClick={finish}>
                    Finish characterisation
                  </button>
                </div>
              </div>
            ) : (
              <div className="stack stack-5">
                {riPhase === "idle" && (
                  <>
                    <p style={{ fontSize: "var(--fs-small)", maxWidth: "62ch" }}>
                      A masker will play for <strong>45 seconds</strong>. When it stops, many people find their
                      tinnitus is briefly quieter — or gone. We will ask you to rate it several times as it comes
                      back.
                    </p>
                    <Panel tone="sunken" tight>
                      <p className="meta">
                        This is the most informative single measurement in the whole battery. A strong response
                        predicts that masking-based therapy will help you; no response means habituation and CBT
                        should lead instead. It changes the prescription.
                      </p>
                    </Panel>
                    <button type="button" className="btn btn--primary btn--lg" onClick={startRi}>
                      Start the 45-second masker
                    </button>
                  </>
                )}

                {riPhase === "masking" && (
                  <div className="center stack stack-4" style={{ paddingBlock: "var(--s8)" }}>
                    <Chip tone="signal" live>
                      masker playing
                    </Chip>
                    <Readout label="Time remaining" value={maskCountdown} unit="s" size="lg" tone="signal" />
                    <p className="meta">Listen normally. Do not remove your headphones.</p>
                    <button
                      type="button"
                      className="btn btn--sm btn--ghost"
                      onClick={() => {
                        stopSound();
                        timers.current.forEach((t) => window.clearTimeout(t));
                        setRiPhase("idle");
                      }}
                    >
                      Stop — this is uncomfortable
                    </button>
                  </div>
                )}

                {riPhase === "rating" && (
                  <div className="stack stack-5">
                    <div className="row row--between">
                      <span className="label label--signal">Masker off — rate your tinnitus now</span>
                      <Chip tone="ghost">
                        {riIndex + 1} of {RI_SAMPLE_TIMES.length}
                      </Chip>
                    </div>

                    <Readout
                      label={`At ${RI_SAMPLE_TIMES[riIndex]} seconds after the masker`}
                      value={riCurrent}
                      unit="% of normal"
                      size="lg"
                      tone={riCurrent < 60 ? "ok" : riCurrent > 105 ? "crit" : "data"}
                    />

                    <Fader
                      label="How loud is it compared with before the masker?"
                      value={riCurrent}
                      min={0}
                      max={120}
                      step={5}
                      onChange={setRiCurrent}
                      lowLabel="0% — completely gone"
                      highLabel="120% — louder than before"
                      tone="data"
                    />

                    <button type="button" className="btn btn--primary btn--lg" onClick={recordRiSample}>
                      Record this rating
                    </button>
                  </div>
                )}

                {riPhase === "done" && riAnalysis && (
                  <div className="stack stack-4">
                    <div className="row" style={{ gap: "var(--s8)" }}>
                      <Readout
                        label="Depth"
                        value={riAnalysis.depthPct.toFixed(0)}
                        unit="%"
                        size="lg"
                        tone={riAnalysis.depthPct >= 40 ? "ok" : riAnalysis.depthPct <= -10 ? "crit" : "warn"}
                      />
                      <Readout label="Duration" value={riAnalysis.durationS ?? "—"} unit="s" size="md" />
                      <div className="stack stack-1">
                        <span className="label">Category</span>
                        <Chip
                          tone={
                            riAnalysis.category === "Complete" || riAnalysis.category === "Partial"
                              ? "ok"
                              : riAnalysis.category === "Rebound"
                                ? "crit"
                                : "warn"
                          }
                          dot
                        >
                          {riAnalysis.category}
                        </Chip>
                      </div>
                    </div>
                    <p style={{ fontSize: "var(--fs-small)" }}>{riAnalysis.note}</p>
                    <div className="row row--end">
                      <button type="button" className="btn btn--primary btn--lg" onClick={finish}>
                        Finish characterisation
                      </button>
                    </div>
                  </div>
                )}

                {riPhase !== "done" && (
                  <div className="row row--end">
                    <button type="button" className="btn btn--sm btn--ghost" onClick={finish}>
                      Skip residual inhibition
                    </button>
                  </div>
                )}
              </div>
            )}
          </Panel>

          <Panel title="Recovery curve" tight headPlain>
            {riTrace.length >= 2 ? (
              <RiCurve trace={riTrace} depthPct={riAnalysis?.depthPct} durationS={riAnalysis?.durationS} />
            ) : (
              <p className="meta dim">The curve appears as you record ratings.</p>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
