/**
 * Calibration step.
 *
 * This is the step that decides whether every number downstream means anything.
 * It does four things:
 *
 *  1. Confirms headphones are connected and the channels are not swapped.
 *  2. Levels a 1 kHz reference tone to a defined loudness anchor, pinning one
 *     point on the output curve.
 *  3. Records the transducer class, which selects the RETSPL table.
 *  4. Optionally measures ambient noise, so an invalid test environment is caught
 *     here rather than silently inflating low-frequency thresholds.
 *
 * It also tells the patient, in plain terms, that this is a screening estimate.
 * A tool that implies clinical audiometry when it cannot deliver it is worse than
 * one that is honest about what it is.
 */

import { useEffect, useRef, useState } from "react";
import { engine, REFERENCE_SPL_DB, type Transducer } from "../../audio/engine";
import { Chip, Panel, Readout } from "../../components/ui";
import { IconPlay, IconStop } from "../../components/icons";

const TRANSDUCERS: { value: Transducer; label: string; help: string }[] = [
  { value: "circumaural", label: "Over-ear headphones", help: "Cups fully enclose the ear (e.g. studio or gaming headphones)." },
  { value: "supra_aural", label: "On-ear headphones", help: "Pads rest on the ear rather than around it." },
  { value: "insert", label: "In-ear / earbuds", help: "Tips sit inside the ear canal." },
  { value: "unknown", label: "Not sure", help: "Nominal corrections will be used and results flagged as approximate." },
];

export interface CalibrationResult {
  transducer: Transducer;
  reference_spl_db: number;
  output_gain_db: number;
  ambient_noise_db: number | null;
  calibration_method: string;
  calibrated_at: string;
  browser: string;
  sample_rate: number;
}

export default function Calibration({
  onComplete,
  initial,
}: {
  onComplete(result: CalibrationResult): void;
  initial?: Partial<CalibrationResult>;
}) {
  const [transducer, setTransducer] = useState<Transducer>((initial?.transducer as Transducer) ?? "circumaural");
  const [refDbfs, setRefDbfs] = useState(initial?.output_gain_db ?? -22);
  const [playing, setPlaying] = useState(false);
  const [channelCheck, setChannelCheck] = useState<{ left: boolean; right: boolean }>({ left: false, right: false });
  const [ambient, setAmbient] = useState<number | null>(initial?.ambient_noise_db ?? null);
  const [measuring, setMeasuring] = useState(false);
  const [levelled, setLevelled] = useState(false);
  const handleRef = useRef<{ stop(f?: number): void; setLevelDb(db: number, r?: number): void } | null>(null);

  // Keep the live tone in step with the fader while it is being dragged.
  useEffect(() => {
    handleRef.current?.setLevelDb(refDbfs, 0.05);
  }, [refDbfs]);

  useEffect(() => () => handleRef.current?.stop(0.1), []);

  async function toggleReference() {
    if (playing) {
      handleRef.current?.stop(0.15);
      handleRef.current = null;
      setPlaying(false);
      return;
    }
    await engine.resume();
    handleRef.current = engine.playTone({ freq: 1000, dbfs: refDbfs, ear: "both", durationMs: null, rampMs: 40 });
    setPlaying(true);
  }

  async function playEar(ear: "left" | "right") {
    await engine.resume();
    engine.playTone({ freq: 1000, dbfs: refDbfs, ear, durationMs: 900, rampMs: 30 });
  }

  async function measureAmbient() {
    setMeasuring(true);
    const result = await engine.measureAmbientNoise(3);
    setAmbient(result);
    setMeasuring(false);
  }

  function finish() {
    handleRef.current?.stop(0.15);
    handleRef.current = null;
    setPlaying(false);

    engine.setCalibration({
      transducer,
      referenceDbfs: refDbfs,
      referenceSplDb: REFERENCE_SPL_DB,
      ambientNoiseDb: ambient,
      calibratedAt: new Date().toISOString(),
    });

    onComplete({
      transducer,
      reference_spl_db: REFERENCE_SPL_DB,
      output_gain_db: refDbfs,
      ambient_noise_db: ambient,
      calibration_method: "1 kHz reference tone levelled to conversational loudness, RETSPL-corrected per transducer class",
      calibrated_at: new Date().toISOString(),
      browser: navigator.userAgent.slice(0, 120),
      sample_rate: engine.sampleRate,
    });
  }

  const channelsOk = channelCheck.left && channelCheck.right;
  const ready = levelled && channelsOk;
  const quality = engine.calibrationQuality();

  return (
    <div className="stack stack-5">
      <Panel tone="sunken" tight>
        <div className="stack stack-2">
          <span className="label">Before you start</span>
          <p className="meta" style={{ maxWidth: "72ch" }}>
            You need headphones — not speakers. Find the quietest room available and turn off fans, air
            conditioning and anything with a hum. This takes about two minutes and everything after it depends
            on getting it right.
          </p>
          <p className="meta" style={{ maxWidth: "72ch" }}>
            <strong>What this can and cannot do:</strong> a browser cannot know the actual sound pressure at your
            eardrum, so these are <em>screening estimates</em>, not calibrated clinical audiometry. They are
            reliable for tracking your own change over time on the same hardware. They are not a substitute for a
            test in a sound booth.
          </p>
        </div>
      </Panel>

      {/* -- 1. transducer ---------------------------------------------------- */}
      <Panel title="1 · What are you listening through?" bracketed>
        <div className="grid grid-2" style={{ gap: "var(--s2)" }}>
          {TRANSDUCERS.map((option) => (
            <button
              key={option.value}
              type="button"
              className="option"
              aria-pressed={transducer === option.value}
              onClick={() => setTransducer(option.value)}
            >
              <span style={{ minWidth: 0 }}>
                <span style={{ display: "block", fontWeight: 600 }}>{option.label}</span>
                <span className="meta" style={{ display: "block" }}>
                  {option.help}
                </span>
              </span>
            </button>
          ))}
        </div>
        <p className="meta" style={{ marginTop: "var(--s3)" }}>
          This selects the reference threshold table (ISO 389) used to convert output level into estimated dB HL.
          Getting it wrong shifts every threshold by up to 10 dB.
        </p>
      </Panel>

      {/* -- 2. levelling ----------------------------------------------------- */}
      <Panel title="2 · Set the reference level" bracketed>
        <div className="grid grid-sidebar" style={{ ["--aside" as string]: "220px" }}>
          <div className="stack stack-4">
            <p style={{ fontSize: "var(--fs-small)", maxWidth: "60ch" }}>
              Start the tone, then set your <strong>device volume</strong> to a comfortable listening level. Now
              use the slider below to bring the tone to the loudness of{" "}
              <strong>someone talking to you across a table</strong> — clearly audible, not loud.
            </p>

            <div className="row">
              <button type="button" className={`btn ${playing ? "" : "btn--primary"}`} onClick={toggleReference}>
                {playing ? <><IconStop size={15} />Stop tone</> : <><IconPlay size={15} />Play 1 kHz tone</>}
              </button>
              {playing && <Chip tone="signal" live>playing</Chip>}
            </div>

            <div>
              <div className="row row--between row--baseline">
                <span className="label">Reference level</span>
                <span className="mono" style={{ fontWeight: 600 }}>
                  {refDbfs.toFixed(0)} dBFS
                </span>
              </div>
              <input
                className="fader"
                type="range"
                min={-60}
                max={-6}
                step={1}
                value={refDbfs}
                onChange={(e) => setRefDbfs(Number(e.target.value))}
              />
              <div className="fader-scale">
                <span>quieter</span>
                <span>louder</span>
              </div>
            </div>

            <label className="check">
              <input
                type="checkbox"
                checked={levelled}
                onChange={(e) => setLevelled(e.target.checked)}
              />
              <span>The tone is now at conversational loudness — comfortable, clearly audible.</span>
            </label>

            <Panel tone="warn" tight>
              <p className="meta">
                Do not change your device volume again after this point. Everything measured afterwards is
                referenced to this setting, so changing it invalidates the whole test.
              </p>
            </Panel>
          </div>

          <div className="stack stack-3">
            <Readout label="Anchor" value={REFERENCE_SPL_DB} unit="dB SPL" size="md" note="assumed conversational level" />
            <Readout
              label="Max reachable"
              value={levelled ? engine.maxReachableHl(1000) : "—"}
              unit="dB HL"
              size="sm"
              note="at 1 kHz, before clipping"
            />
            <Readout label="Sample rate" value={(engine.sampleRate / 1000).toFixed(1)} unit="kHz" size="sm" />
          </div>
        </div>
      </Panel>

      {/* -- 3. channels ------------------------------------------------------ */}
      <Panel title="3 · Check left and right" bracketed>
        <p className="meta" style={{ marginBottom: "var(--s3)", maxWidth: "60ch" }}>
          Swapped channels would put every left-ear threshold on the right ear. Play each side and confirm you
          heard it where you expect.
        </p>
        <div className="grid grid-2">
          {(["left", "right"] as const).map((ear) => (
            <div key={ear} className="stack stack-2">
              <button type="button" className="btn btn--block" onClick={() => playEar(ear)}>
                <IconPlay size={15} />Play in {ear} ear
              </button>
              <label className="check">
                <input
                  type="checkbox"
                  checked={channelCheck[ear]}
                  onChange={(e) => setChannelCheck((prev) => ({ ...prev, [ear]: e.target.checked }))}
                />
                <span>
                  I heard that in my <strong>{ear}</strong> ear
                </span>
              </label>
            </div>
          ))}
        </div>
      </Panel>

      {/* -- 4. ambient ------------------------------------------------------- */}
      <Panel title="4 · Room noise (optional)" bracketed>
        <div className="row row--between row--top">
          <div className="stack stack-2" style={{ flex: 1, minWidth: 260 }}>
            <p className="meta" style={{ maxWidth: "60ch" }}>
              A three-second microphone sample estimates the background level. Above roughly 40 dB(A), quiet
              tones are masked by the room and low-frequency thresholds come out worse than they really are —
              which the report will flag rather than hide.
            </p>
            <div className="row">
              <button type="button" className="btn btn--sm" onClick={measureAmbient} disabled={measuring}>
                {measuring ? "Measuring…" : "Measure room noise"}
              </button>
              {ambient !== null && (
                <Chip tone={ambient > 40 ? "warn" : "ok"} dot>
                  {ambient > 40 ? "too noisy" : "acceptable"}
                </Chip>
              )}
            </div>
            {ambient === null && !measuring && (
              <p className="meta dim">
                Skipping this is fine — microphone access is not required, and the report will note that the
                environment was not verified.
              </p>
            )}
          </div>
          <Readout
            label="Ambient"
            value={ambient === null ? "—" : ambient.toFixed(0)}
            unit="dB(A)"
            size="md"
            tone={ambient !== null && ambient > 40 ? "warn" : "data"}
            note="indicative, uncalibrated microphone"
          />
        </div>
      </Panel>

      <div className="row row--between">
        <div className="stack stack-1">
          <span className="label">Calibration status</span>
          <Chip tone={quality.level === "good" ? "ok" : quality.level === "estimated" ? "warn" : "crit"} dot>
            {ready ? quality.level : "incomplete"}
          </Chip>
        </div>
        <button type="button" className="btn btn--primary btn--lg" onClick={finish} disabled={!ready}>
          {ready ? "Calibration complete — continue" : "Complete all four steps to continue"}
        </button>
      </div>
    </div>
  );
}
