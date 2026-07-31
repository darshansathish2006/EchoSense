/**
 * Therapy player.
 *
 * Renders the prescription the server generated, synthesises each block live, and
 * logs the session with a pre/post loudness rating so the adaptation engine has
 * real per-modality response data to work from.
 *
 * The pre/post rating is the point. Without it, "adaptive therapy" is a slogan;
 * with it, the engine can measure that notched noise moves this patient 1.4 VAS
 * points and ocean surf moves them 0.2, and reallocate the time accordingly.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError, type Assessment } from "../api/client";
import { useSession } from "../state/session";
import { engine } from "../audio/engine";
import { startTherapy, type TherapyBlock, type TherapyHandle } from "../audio/therapy";
import {
  Chip,
  Disclosure,
  EmptyState,
  ErrorState,
  Fader,
  Loading,
  Meter,
  Modal,
  Panel,
  Readout,
  fmt,
  useAsync,
} from "../components/ui";
import { IconPlay, IconStop, IconVolume } from "../components/icons";
import { ChartLegend, SpectrumBars, SpectrumChart } from "../components/charts";

const SCHEDULE_LABEL: Record<string, string> = {
  morning: "Morning",
  daytime: "During the day",
  evening: "Evening",
  sleep_onset: "At bedtime",
  as_needed: "When you need it",
};

const FAMILY_TONE: Record<string, "signal" | "data" | "ok" | "warn" | "info"> = {
  neuromodulation: "signal",
  masking: "data",
  habituation: "ok",
  relaxation: "info",
  psychological: "info",
  sleep: "data",
  hyperacusis: "warn",
};

type Phase = "idle" | "pre" | "playing" | "post";

export default function Therapy() {
  const toast = useSession((s) => s.toast);

  const prescription = useAsync(async () => {
    try {
      return await api.therapy.current();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }, []);
  const adherence = useAsync(() => api.therapy.adherence(28), []);
  const latest = useAsync<Assessment | null>(async () => {
    try {
      return await api.assessments.latest();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }, []);
  const [generating, setGenerating] = useState(false);

  const [block, setBlock] = useState<TherapyBlock | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [levelDbfs, setLevelDbfs] = useState(-34);
  const [preVas, setPreVas] = useState(5);
  const [postVas, setPostVas] = useState(5);
  const [elapsed, setElapsed] = useState(0);
  const [status, setStatus] = useState<string>("");
  const [spectrumData, setSpectrumData] = useState<Uint8Array | null>(null);
  const [showSpectrum, setShowSpectrum] = useState(false);
  const [adapting, setAdapting] = useState(false);

  const handleRef = useRef<TherapyHandle | null>(null);
  const startedAt = useRef(0);
  const frame = useRef(0);

  const plan = prescription.data;
  const assessment = latest.data;
  const pitchHz = assessment?.pitch_match_hz ?? null;

  /* -- teardown ----------------------------------------------------------- */
  const stopPlayback = useCallback(() => {
    handleRef.current?.stop(1.2);
    handleRef.current = null;
    cancelAnimationFrame(frame.current);
  }, []);

  useEffect(
    () => () => {
      stopPlayback();
      engine.stopAll(0.3);
    },
    [stopPlayback]
  );

  /* -- animation loop: timer, spectrum, generator status ------------------- */
  useEffect(() => {
    if (phase !== "playing") return;
    const tick = () => {
      setElapsed((performance.now() - startedAt.current) / 1000);
      const buffer = new Uint8Array(1024);
      if (engine.spectrum(buffer)) setSpectrumData(buffer);
      const text = handleRef.current?.status?.();
      if (text) setStatus(text);
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [phase]);

  /* -- level: derived from the prescription, not guessed ------------------- */
  const [levelSource, setLevelSource] = useState<"calibrated" | "conservative">("conservative");

  useEffect(() => {
    if (!block) return;
    const target = Number(block.params.targetSensationLevelDb);
    const guardrail = Number(plan?.guardrails?.level?.target_sensation_level_db);
    const sl = Number.isFinite(target) ? target : Number.isFinite(guardrail) ? guardrail : 8;

    // Sensation level is relative to this patient's threshold at their tinnitus
    // frequency, so it needs the audiogram *and* a levelled headphone reference.
    // The engine's calibration is restored from the patient profile at session
    // hydrate; before that was added it was always empty here and every block
    // silently played at the conservative fallback instead of the prescribed
    // dose. Which branch ran is now surfaced in the UI rather than hidden.
    if (pitchHz && engine.calibration.calibratedAt) {
      const side = assessment?.audiogram?.right ?? assessment?.audiogram?.left ?? {};
      const entries = Object.entries(side)
        .map(([f, db]) => ({ f: Number(f), db: Number(db) }))
        .sort((a, b) => Math.abs(a.f - pitchHz) - Math.abs(b.f - pitchHz));
      const threshold = entries[0]?.db ?? 15;
      setLevelDbfs(Math.min(-6, engine.hlToDbfs(threshold + sl, pitchHz)));
      setLevelSource("calibrated");
    } else {
      setLevelDbfs(-36);
      setLevelSource("conservative");
    }
  }, [block, plan, pitchHz, assessment]);

  async function beginBlock(chosen: TherapyBlock) {
    stopPlayback();
    setBlock(chosen);
    setPhase("pre");
    setElapsed(0);
    setStatus("");
  }

  async function startPlaying() {
    if (!block) return;
    try {
      // Must happen inside the click handler — an AudioContext created outside a
      // user gesture stays suspended and the block plays silently.
      await engine.resume();
      handleRef.current = startTherapy(block, levelDbfs);
      startedAt.current = performance.now();
      setPhase("playing");
      setStatus(handleRef.current.status?.() ?? "");
    } catch (error) {
      stopPlayback();
      setPhase("pre");
      toast(
        error instanceof Error
          ? `Could not start audio: ${error.message}`
          : "Could not start audio on this device.",
        "crit"
      );
    }
  }

  function finishPlaying() {
    stopPlayback();
    setPostVas(Math.max(0, preVas - 1));
    setPhase("post");
  }

  async function logSession(completed: boolean) {
    if (!block) return;
    try {
      await api.therapy.logSession({
        prescription_id: plan?.id,
        modality: block.modality,
        planned_seconds: block.minutes * 60,
        actual_seconds: Math.round(elapsed),
        completed,
        volume_db: levelDbfs,
        pre_vas_loudness: preVas,
        post_vas_loudness: postVas,
        params: { engine: block.engine },
      });
      const delta = preVas - postVas;
      toast(
        delta > 0.4
          ? `Session logged — ${delta.toFixed(1)} points of relief recorded.`
          : "Session logged.",
        "ok"
      );
      await adherence.reload();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not log the session.", "crit");
    }
    setPhase("idle");
    setBlock(null);
    setElapsed(0);
  }

  /**
   * Build a plan from the latest completed assessment.
   *
   * Finalising an assessment normally creates the prescription automatically, so
   * this is the recovery path for the case where a patient has a completed
   * assessment but no active plan — previously that state dead-ended on an empty
   * screen telling them to start an assessment they had already done.
   */
  async function generatePlan() {
    setGenerating(true);
    try {
      prescription.setData(await api.therapy.generate(assessment?.id));
      toast("Your programme is ready.", "ok");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not build a plan.", "crit");
    } finally {
      setGenerating(false);
    }
  }

  async function runAdaptation() {
    setAdapting(true);
    try {
      const revised = await api.therapy.adapt();
      prescription.setData(revised);
      toast(`Plan updated to revision ${revised.revision}.`, "ok");
    } catch (error) {
      toast(
        error instanceof ApiError ? error.message : "Could not adapt the plan.",
        error instanceof ApiError && error.status === 412 ? "info" : "crit"
      );
    } finally {
      setAdapting(false);
    }
  }

  // Wait for the assessment too: the level derivation needs its audiogram, and
  // rendering the player before it arrives would briefly show the conservative
  // fallback level and then jump.
  if (prescription.loading || latest.loading) return <Loading label="Loading your plan" rows={4} />;
  if (prescription.error) return <ErrorState error={prescription.error} retry={prescription.reload} />;

  if (!plan) {
    // Two genuinely different states. Telling someone who has just finished an
    // assessment to "start an assessment" is the kind of dead end that makes a
    // screen look broken.
    const hasAssessment = assessment?.status === "complete";
    return (
      <Panel bracketed>
        <EmptyState
          title={hasAssessment ? "No active plan on your record" : "No therapy plan yet"}
          body={
            hasAssessment
              ? "Your assessment is complete, so a programme can be built from it now — the notch frequency comes from your pitch match and the level from your masking and discomfort thresholds."
              : "Your plan is generated from your assessment measurements — the notch frequency comes from your pitch match, the level from your masking and discomfort thresholds."
          }
          action={
            hasAssessment ? (
              <button
                type="button"
                className="btn btn--primary"
                onClick={generatePlan}
                disabled={generating}
              >
                {generating ? "Building your programme…" : "Build my programme"}
              </button>
            ) : (
              <Link className="btn btn--primary" to="/assessment">
                Start an assessment
              </Link>
            )
          }
        />
      </Panel>
    );
  }

  const grouped = plan.program.reduce<Record<string, TherapyBlock[]>>((acc, item: TherapyBlock) => {
    (acc[item.schedule] ??= []).push(item);
    return acc;
  }, {});
  const guardrails = plan.guardrails ?? {};
  const level = guardrails.level ?? {};
  const contraindications: string[] = guardrails.contraindications ?? [];

  const targetSeconds = (block?.minutes ?? 0) * 60;
  const progress = handleRef.current?.progress?.() ?? (targetSeconds ? Math.min(1, elapsed / targetSeconds) : 0);

  return (
    <div className="stack stack-6">
      <header className="row row--between">
        <div className="stack stack-1">
          <span className="label label--signal">Sound therapy</span>
          <h1>Your programme</h1>
          <p className="meta">
            Revision {plan.revision} · {fmt.titleCase(String(level.strategy ?? "mixing point"))} · target{" "}
            {plan.daily_minutes_target} min/day · review in {plan.review_after_days} days
            {plan.generated_by === "clinician_approved" ? " · clinician approved" : " · AI-generated, pending review"}
          </p>
        </div>
        <div className="row row--tight no-print">
          <button type="button" className="btn btn--sm" onClick={() => setShowSpectrum(true)}>
            <IconVolume size={14} />
            Verify spectrum
          </button>
          <button type="button" className="btn btn--sm" onClick={runAdaptation} disabled={adapting}>
            {adapting ? "Adapting…" : "Adapt to my response"}
          </button>
        </div>
      </header>

      {/* The adherence and assessment fetches are secondary — the programme is
          still fully usable without them, so they degrade to a note rather than
          replacing the page with an error. */}
      {Boolean(adherence.error || latest.error) && (
        <Panel tone="warn" tight>
          <p className="meta">
            Your programme loaded, but some supporting data did not:{" "}
            {adherence.error ? "adherence history" : "your latest assessment"}. Playback and logging still
            work.{" "}
            <button
              type="button"
              className="btn btn--sm btn--ghost"
              onClick={() => {
                if (adherence.error) adherence.reload();
                if (latest.error) latest.reload();
              }}
            >
              Retry
            </button>
          </p>
        </Panel>
      )}

      {contraindications.length > 0 && (
        <Panel tone="warn" title="Limits set for you specifically" bracketed>
          <ul style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-small)" }} className="stack stack-1">
            {contraindications.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        </Panel>
      )}

      {/* ================================================== active player === */}
      {block && phase !== "idle" && (
        <Panel tone="signal" bracketed>
          <div className="grid grid-sidebar" style={{ ["--aside" as string]: "280px" }}>
            <div className="stack stack-5">
              <div className="row row--between">
                <div className="stack stack-1">
                  <span className="label label--signal">{SCHEDULE_LABEL[block.schedule] ?? block.schedule}</span>
                  <h3>{block.title}</h3>
                </div>
                <div className="row row--tight">
                  <Chip tone={FAMILY_TONE[block.family] ?? "ghost"}>{block.family}</Chip>
                  {phase === "playing" && <Chip tone="signal" live>playing</Chip>}
                </div>
              </div>

              {/* -- pre rating ------------------------------------------------ */}
              {phase === "pre" && (
                <div className="stack stack-4">
                  <p style={{ fontSize: "var(--fs-small)", maxWidth: "60ch" }}>{block.instruction || block.goal}</p>
                  <Panel tone="sunken" tight>
                    <div className="stack stack-3">
                      <span className="label">Before you start — how loud is your tinnitus right now?</span>
                      <Fader
                        label="Loudness now"
                        value={preVas}
                        min={0}
                        max={10}
                        step={0.5}
                        onChange={setPreVas}
                        lowLabel="silent"
                        highLabel="extremely loud"
                      />
                      <p className="meta">
                        We ask again afterwards. The difference is what lets the system learn which sounds
                        actually work for you rather than guessing.
                      </p>
                    </div>
                  </Panel>
                  {levelSource === "conservative" && (
                    <Panel tone="info" tight>
                      <p className="meta">
                        Your headphones have not been levelled on this device, so this block starts at a
                        deliberately quiet fixed level rather than your prescribed{" "}
                        {fmt.db(level.target_sensation_level_db, 0)} dB SL. Use the level fader to find the
                        point where your tinnitus and the sound just blend.
                      </p>
                    </Panel>
                  )}

                  <div className="row">
                    <button type="button" className="btn btn--primary btn--lg" onClick={startPlaying}>
                      <IconPlay size={16} />
                      Start · {block.minutes} min
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        setPhase("idle");
                        setBlock(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* -- playing --------------------------------------------------- */}
              {phase === "playing" && (
                <div className="stack stack-5">
                  <div className="row" style={{ gap: "var(--s8)" }}>
                    <Readout
                      label="Elapsed"
                      value={`${Math.floor(elapsed / 60)}:${String(Math.floor(elapsed % 60)).padStart(2, "0")}`}
                      size="lg"
                      tone="signal"
                    />
                    <Readout label="Target" value={block.minutes} unit="min" size="sm" />
                    {pitchHz && block.params.notchHz ? (
                      <Readout label="Notch at" value={fmt.hz(Number(block.params.notchHz))} unit="Hz" size="sm" tone="data" />
                    ) : null}
                  </div>

                  <Meter value={progress * 100} tone="ok" tall />

                  {status && (
                    <Panel tone="sunken" tight>
                      <span className="mono" style={{ fontSize: "var(--fs-body)", fontWeight: 600 }}>
                        {status}
                      </span>
                    </Panel>
                  )}

                  <div>
                    <span className="label" style={{ marginBottom: "var(--s2)" }}>
                      Live output
                    </span>
                    <SpectrumBars data={spectrumData} height={64} bars={56} />
                  </div>

                  <Fader
                    label="Level"
                    value={levelDbfs}
                    min={-60}
                    max={-8}
                    step={1}
                    unit="dBFS"
                    onChange={(value) => {
                      setLevelDbfs(value);
                      handleRef.current?.setLevelDb(value, 0.25);
                    }}
                    lowLabel="quieter"
                    highLabel="louder"
                  />

                  <Panel tone="warn" tight>
                    <p className="meta">
                      <strong>You should still be able to hear your tinnitus.</strong> If it disappears
                      completely, the level is too high — complete masking prevents habituation, which is the
                      thing we are actually trying to achieve.
                    </p>
                  </Panel>

                  <div className="row">
                    <button type="button" className="btn btn--primary" onClick={finishPlaying}>
                      <IconStop size={15} />
                      Finish session
                    </button>
                    <button
                      type="button"
                      className="btn btn--danger btn--sm"
                      onClick={() => {
                        stopPlayback();
                        setPhase("idle");
                        setBlock(null);
                        toast("Stopped. Nothing was logged.", "info");
                      }}
                    >
                      Stop — this is uncomfortable
                    </button>
                  </div>
                </div>
              )}

              {/* -- post rating ---------------------------------------------- */}
              {phase === "post" && (
                <div className="stack stack-4">
                  <span className="label label--signal">How is it now?</span>
                  <Fader
                    label="Loudness after the session"
                    value={postVas}
                    min={0}
                    max={10}
                    step={0.5}
                    onChange={setPostVas}
                    lowLabel="silent"
                    highLabel="extremely loud"
                    tone="data"
                  />

                  <div className="row" style={{ gap: "var(--s8)" }}>
                    <Readout label="Before" value={preVas.toFixed(1)} size="sm" />
                    <Readout label="After" value={postVas.toFixed(1)} size="sm" />
                    <Readout
                      label="Change"
                      value={fmt.signed(postVas - preVas, 1)}
                      size="md"
                      tone={postVas < preVas ? "ok" : postVas > preVas ? "crit" : undefined}
                    />
                  </div>

                  {postVas > preVas + 0.5 && (
                    <Panel tone="crit" tight>
                      <p className="meta">
                        Your tinnitus is louder after this session. That is worth reporting — it may mean the
                        level or the modality is wrong for you. Your clinician will see this in your session log.
                      </p>
                    </Panel>
                  )}

                  <div className="row">
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={() => logSession(elapsed >= targetSeconds * 0.85)}
                    >
                      Save session
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPhase("idle")}>
                      Discard
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="stack stack-4">
              <Panel title="This block" tight headPlain tone="sunken">
                <div className="stack stack-2">
                  <p className="meta">{block.goal}</p>
                  {block.evidence && (
                    <>
                      <div className="tickrule" />
                      <span className="label">Evidence</span>
                      <p className="meta dim" style={{ fontSize: "var(--fs-micro)" }}>
                        {block.evidence}
                      </p>
                    </>
                  )}
                  {block.caution && (
                    <p className="meta" style={{ color: "var(--warn-ink)" }}>
                      {block.caution}
                    </p>
                  )}
                  {block.device_note && <p className="meta dim">{block.device_note}</p>}
                </div>
              </Panel>

              <Panel title="Synthesis" tight headPlain>
                <div className="stack stack-1">
                  <div className="row row--between">
                    <span className="meta">Generator</span>
                    <span className="mono" style={{ fontSize: "var(--fs-micro)" }}>
                      {block.engine}
                    </span>
                  </div>
                  {Object.entries(block.params)
                    .filter(([key]) => key !== "filterChain")
                    .slice(0, 8)
                    .map(([key, value]) => (
                      <div key={key} className="row row--between">
                        <span className="meta">{key}</span>
                        <span className="mono dim" style={{ fontSize: "var(--fs-micro)" }}>
                          {typeof value === "number" ? Math.round(value * 100) / 100 : String(value)}
                        </span>
                      </div>
                    ))}
                </div>
              </Panel>
            </div>
          </div>
        </Panel>
      )}

      {/* ==================================================== plan blocks === */}
      {phase === "idle" && (
        <>
          <div className="grid grid-4">
            <Panel tight>
              <Readout
                label="28-day adherence"
                value={fmt.pct100(adherence.data?.adherence_pct)}
                size="md"
                tone={
                  (adherence.data?.adherence_pct ?? 0) >= 70
                    ? "ok"
                    : (adherence.data?.adherence_pct ?? 0) >= 40
                      ? "warn"
                      : "crit"
                }
                note={`${adherence.data?.sessions ?? 0} sessions on ${adherence.data?.days_active ?? 0} days`}
              />
            </Panel>
            <Panel tight>
              <Readout
                label="Most effective"
                value={adherence.data?.best_modality ? fmt.titleCase(adherence.data.best_modality) : "—"}
                size="sm"
                tone="ok"
                note="by measured relief"
              />
            </Panel>
            <Panel tight>
              <Readout
                label="Delivery level"
                value={fmt.db(level.target_sensation_level_db, 1)}
                unit="dB SL"
                size="md"
                tone="signal"
                note={
                  <>
                    {fmt.titleCase(String(level.strategy ?? ""))}
                    {!engine.calibration.calibratedAt && (
                      <>
                        {" · "}
                        <Link to="/assessment" style={{ color: "var(--warn-ink)" }}>
                          level your headphones to deliver this
                        </Link>
                      </>
                    )}
                  </>
                }
              />
            </Panel>
            <Panel tight>
              <Readout
                label="Output cap"
                value={guardrails.absolute_output_cap_db_spl ?? "—"}
                unit="dB SPL"
                size="md"
                note="hard limit"
              />
            </Panel>
          </div>

          {Object.entries(grouped).map(([schedule, blocks]) => (
            <Panel key={schedule} title={SCHEDULE_LABEL[schedule] ?? schedule} bracketed>
              <div className="grid grid-auto" style={{ ["--min" as string]: "320px" }}>
                {blocks.map((item) => (
                  <Panel key={item.id} tone="sunken" tight>
                    <div className="stack stack-3">
                      <div className="row row--between row--top">
                        <div className="stack stack-1" style={{ minWidth: 0 }}>
                          <strong style={{ fontSize: "var(--fs-small)" }}>{item.title}</strong>
                          <span className="meta">{item.goal}</span>
                        </div>
                        <Chip tone={FAMILY_TONE[item.family] ?? "ghost"}>{item.minutes}m</Chip>
                      </div>
                      {item.instruction && (
                        <p className="meta" style={{ fontStyle: "italic" }}>
                          {item.instruction}
                        </p>
                      )}
                      <button
                        type="button"
                        className="btn btn--primary btn--sm btn--block"
                        onClick={() => beginBlock(item)}
                      >
                        <IconPlay size={13} />
                        Start
                      </button>
                    </div>
                  </Panel>
                ))}
              </div>
            </Panel>
          ))}

          <Panel title="Why this plan" bracketed>
            <ol className="stack stack-2" style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-small)" }}>
              {plan.rationale.map((reason, i) => (
                <li key={i}>{reason}</li>
              ))}
            </ol>
          </Panel>

          <Panel title="Safety rules" tone="warn">
            <ul className="stack stack-1" style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-small)" }}>
              {(guardrails.stop_rules ?? []).map((rule: string, i: number) => (
                <li key={i}>{rule}</li>
              ))}
            </ul>
            {guardrails.escalation && (
              <p className="meta" style={{ marginTop: "var(--s3)" }}>
                {guardrails.escalation}
              </p>
            )}
          </Panel>

          {adherence.data?.by_modality && Object.keys(adherence.data.by_modality).length > 0 && (
            <Panel title="What has worked for you" bracketed>
              <div className="scroll-x">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Modality</th>
                      <th className="num">Sessions</th>
                      <th className="num">Minutes</th>
                      <th className="num">Completed</th>
                      <th className="num">Mean relief</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(adherence.data.by_modality)
                      .sort((a: any, b: any) => (b[1].mean_relief_vas ?? -9) - (a[1].mean_relief_vas ?? -9))
                      .map(([modality, stats]: [string, any]) => (
                        <tr key={modality}>
                          <td>{fmt.titleCase(modality)}</td>
                          <td className="num">{stats.sessions}</td>
                          <td className="num">{fmt.num(stats.minutes, 0)}</td>
                          <td className="num">{stats.completed}</td>
                          <td
                            className="num"
                            style={{
                              color:
                                (stats.mean_relief_vas ?? 0) >= 1
                                  ? "var(--ok)"
                                  : (stats.mean_relief_vas ?? 0) <= 0.1
                                    ? "var(--ink-4)"
                                    : undefined,
                              fontWeight: 600,
                            }}
                          >
                            {stats.mean_relief_vas === null ? "—" : fmt.signed(stats.mean_relief_vas, 2)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              <p className="meta" style={{ marginTop: "var(--s3)" }}>
                Mean relief is the average drop in your loudness rating from before to after a session. "Adapt to
                my response" reallocates time toward what actually moves your numbers.
              </p>
            </Panel>
          )}
        </>
      )}

      <SpectrumModal
        open={showSpectrum}
        onClose={() => setShowSpectrum(false)}
        pitchHz={pitchHz}
        program={plan.program}
      />
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/**
 * Spectrum verification.
 *
 * Fetches the spectrum the *server* computed with SciPy for this prescription,
 * including the measured attenuation at the tinnitus frequency and the residual
 * energy left inside the notch. This is the check that the therapy does what the
 * plan claims — not a decorative curve.
 */
function SpectrumModal({
  open,
  onClose,
  pitchHz,
  program,
}: {
  open: boolean;
  onClose(): void;
  pitchHz: number | null;
  program: TherapyBlock[];
}) {
  const notchBlock = program.find((b) => b.params?.notchHz);
  const notchHz = notchBlock ? Number(notchBlock.params.notchHz) : pitchHz;
  const width = notchBlock ? Number(notchBlock.params.notchWidthOctaves ?? 0.5) : 0.5;

  const spectrum = useAsync(
    () =>
      open && notchHz
        ? api.therapy.spectrum({
            notch_hz: notchHz,
            tinnitus_hz: pitchHz,
            width_octaves: width,
            depth_db: 40,
            noise_color: String(notchBlock?.params.noiseColor ?? "pink"),
          })
        : Promise.resolve(null),
    [open, notchHz, width]
  );

  const verification = spectrum.data?.verification ?? {};

  return (
    <Modal open={open} onClose={onClose} title="Spectrum verification">
      {!notchHz ? (
        <p className="meta">
          Your plan does not include a notched block, so there is no notch to verify. That happens when the
          percept is broadband or the pitch match was not reliable enough to place one.
        </p>
      ) : spectrum.loading ? (
        <Loading label="Computing filter response" />
      ) : spectrum.error ? (
        <ErrorState error={spectrum.error} retry={spectrum.reload} />
      ) : (
        <div className="stack stack-4">
          <p className="meta">
            This is the actual delivered spectrum, computed server-side with the same biquad coefficients your
            browser instantiates. The dip is deliberate: withdrawing energy at your tinnitus frequency is the
            mechanism of notched therapy.
          </p>

          <SpectrumChart
            frequencies={spectrum.data.frequencies_hz}
            notchHz={notchHz}
            tinnitusHz={pitchHz}
            height={230}
            series={[
              { label: "Delivered", values: spectrum.data.delivered_db, color: "var(--signal)", fill: true },
              { label: "Filter", values: spectrum.data.filter_db, color: "var(--data)", dashed: true },
            ]}
          />
          <ChartLegend
            items={[
              { label: "Delivered spectrum", color: "var(--signal)" },
              { label: "Filter response", color: "var(--data)", dashed: true },
            ]}
          />

          <div className="grid grid-2">
            <Readout
              label="Attenuation at your pitch"
              value={fmt.db(verification.achieved_attenuation_db, 1)}
              unit="dB"
              size="md"
              tone={verification.meets_target ? "ok" : "warn"}
            />
            <Readout
              label="Achieved notch width"
              value={fmt.num(verification.achieved_width_octaves, 2)}
              unit="oct"
              size="md"
              tone="data"
              note={`requested ${width} oct`}
            />
            <Readout
              label="Energy left in the notch"
              value={fmt.num(verification.residual_energy_in_notch_pct, 3)}
              unit="%"
              size="sm"
              tone="ok"
            />
            <Readout
              label="Notch edges"
              value={
                verification.notch_edges_hz
                  ? `${fmt.hz(verification.notch_edges_hz[0])}–${fmt.hz(verification.notch_edges_hz[1])}`
                  : "—"
              }
              unit="Hz"
              size="sm"
            />
          </div>

          <Disclosure summary="Filter chain">
            <div className="scroll-x">
              <table className="table">
                <thead>
                  <tr>
                    <th>Stage</th>
                    <th>Type</th>
                    <th className="num">Frequency</th>
                    <th className="num">Q</th>
                    <th className="num">Gain</th>
                  </tr>
                </thead>
                <tbody>
                  {(spectrum.data.filter_chain ?? []).map((node: any, i: number) => (
                    <tr key={i}>
                      <td className="mono">{i + 1}</td>
                      <td>{node.type}</td>
                      <td className="num">{fmt.int(node.frequency)} Hz</td>
                      <td className="num">{node.Q?.toFixed(3) ?? "—"}</td>
                      <td className="num">{node.gain ? `${node.gain.toFixed(1)} dB` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="meta" style={{ marginTop: "var(--s2)" }}>
              Three cascaded peaking sections reach 40 dB of attenuation. The per-stage Q is solved numerically so
              the <em>composite</em> width matches the prescription — cascading sections at the target width
              produces a notch roughly three times too wide.
            </p>
          </Disclosure>
        </div>
      )}
    </Modal>
  );
}
