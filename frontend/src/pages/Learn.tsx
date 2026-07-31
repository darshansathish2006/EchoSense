/**
 * Interactive education screen.
 *
 * The 3D model is not decoration. Hair cells are positioned by the Greenwood
 * frequency-position function and coloured by the patient's own audiometric
 * thresholds, so the damaged region of *their* cochlea is visible — and the marker
 * for their matched tinnitus frequency lands inside it. Patients who see that
 * correspondence stop asking whether the tinnitus is imaginary, which is the
 * single most useful thing this screen does.
 */

import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api/client";
import { EarScene, greenwoodFrequency, greenwoodPosition } from "../three/EarScene";
import { Chip, Loading, Panel, Readout, fmt, useAsync } from "../components/ui";

const LAYER_KEYS = ["outer", "middle", "cochlea", "hair_cells", "nerve", "somatosensory"];

const RELEVANCE_TONE: Record<string, "crit" | "warn" | "info" | "ok"> = {
  critical: "crit",
  high: "warn",
  moderate: "info",
  low: "ok",
};

export default function Learn() {
  const content = useAsync(() => api.patients.earModel(), []);
  const assessment = useAsync(async () => {
    try {
      return await api.assessments.latest();
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 400)) return null;
      throw error;
    }
  }, []);

  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<EarScene | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [activeLayer, setActiveLayer] = useState<string>("cochlea");
  const [visible, setVisible] = useState<Set<string>>(new Set(LAYER_KEYS));
  const [autoRotate, setAutoRotate] = useState(true);
  const [ready, setReady] = useState(false);

  const pitchHz = assessment.data?.pitch_match_hz ?? null;
  const audiogram = assessment.data?.audiogram?.right ?? assessment.data?.audiogram?.left ?? undefined;

  // Build the scene once the audiogram is available, so hair-cell colouring
  // reflects the real thresholds rather than being recoloured after the fact.
  useEffect(() => {
    if (!mountRef.current || assessment.loading) return;
    const scene = new EarScene({
      container: mountRef.current,
      audiogram,
      tinnitusHz: pitchHz,
      onPick: setPicked,
    });
    sceneRef.current = scene;
    scene.setAutoRotate(true);
    setReady(true);
    return () => {
      scene.dispose();
      sceneRef.current = null;
      setReady(false);
    };
  }, [assessment.loading, pitchHz, audiogram]);

  useEffect(() => {
    sceneRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate, ready]);

  useEffect(() => {
    for (const key of LAYER_KEYS) sceneRef.current?.setLayerVisible(key, visible.has(key));
  }, [visible, ready]);

  const layers: any[] = content.data?.layers ?? [];
  const layer = layers.find((l) => l.key === activeLayer) ?? layers[0];

  function selectLayer(next: any) {
    setActiveLayer(next.key);
    if (next.camera) {
      sceneRef.current?.focus(next.camera.target, next.camera.distance);
      setAutoRotate(false);
    }
  }

  function toggleLayer(key: string) {
    setVisible((prev) => {
      const set = new Set(prev);
      if (set.has(key)) set.delete(key);
      else set.add(key);
      return set;
    });
  }

  const tinnitusPosition = pitchHz ? greenwoodPosition(pitchHz) : null;

  return (
    <div className="stack stack-5">
      <header className="row row--between">
        <div className="stack stack-1">
          <span className="label label--signal">Education</span>
          <h1>Inside your ear</h1>
          <p className="meta">
            Drag to rotate · scroll to zoom · click any structure to name it
            {pitchHz ? ` · your ${fmt.hzFull(pitchHz)} percept is marked in the cochlea` : ""}
          </p>
        </div>
        <div className="row row--tight">
          <button
            type="button"
            className="btn btn--sm"
            aria-pressed={autoRotate}
            onClick={() => setAutoRotate((v) => !v)}
          >
            {autoRotate ? "■ Stop rotation" : "▶ Rotate"}
          </button>
        </div>
      </header>

      <div className="grid grid-sidebar" style={{ ["--aside" as string]: "400px" }}>
        {/* -- viewport ------------------------------------------------------- */}
        <div className="stack stack-3">
          <Panel flush bracketed>
            <div
              ref={mountRef}
              style={{
                width: "100%",
                height: "clamp(360px, 52vh, 560px)",
                background:
                  "radial-gradient(circle at 40% 35%, var(--paper-raised) 0%, var(--paper-sunken) 55%, var(--paper-deep) 100%)",
                position: "relative",
                cursor: "grab",
              }}
            >
              {assessment.loading && (
                <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
                  <Loading label="Building model" rows={1} />
                </div>
              )}
            </div>

            <div
              style={{
                borderTop: "1px solid var(--line)",
                padding: "var(--s3) var(--s4)",
                minHeight: 46,
                display: "flex",
                alignItems: "center",
                gap: "var(--s3)",
              }}
            >
              <span className="label">Selected</span>
              <span className="mono" style={{ fontSize: "var(--fs-small)", fontWeight: 600, color: "var(--signal-ink)" }}>
                {picked ?? "— click a structure —"}
              </span>
            </div>
          </Panel>

          {/* -- layer toggles ---------------------------------------------- */}
          <div className="row row--tight">
            <span className="label" style={{ display: "inline" }}>
              Show
            </span>
            {LAYER_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                className={`chip ${visible.has(key) ? "chip--signal" : "chip--ghost"}`}
                style={{ cursor: "pointer" }}
                onClick={() => toggleLayer(key)}
              >
                {fmt.titleCase(key)}
              </button>
            ))}
          </div>

          {/* -- tonotopic legend ------------------------------------------- */}
          <Panel title="How to read the cochlea" tight>
            <div className="stack stack-3">
              <p className="meta">
                Each small block is a group of hair cells, placed at the position along the spiral that genuinely
                responds to its frequency — computed with the Greenwood function, the established cochlear
                frequency-position relationship. High frequencies sit at the base near the oval window; low
                frequencies at the apex. The moving bulge is a travelling wave, which is how the cochlea separates
                frequencies mechanically.
              </p>

              <div className="row row--tight">
                {[
                  { color: "var(--ok)", label: "Under 20 dB HL — healthy" },
                  { color: "var(--warn)", label: "20–40 dB HL — some loss" },
                  { color: "var(--crit)", label: "Over 40 dB HL — significant loss" },
                  { color: "var(--signal)", label: "Your tinnitus frequency" },
                ].map((item) => (
                  <span key={item.label} className="row row--tight">
                    <span className="dot" style={{ background: item.color, width: 9, height: 9 }} />
                    <span className="meta" style={{ fontSize: "var(--fs-micro)" }}>
                      {item.label}
                    </span>
                  </span>
                ))}
              </div>

              {!audiogram && (
                <p className="meta dim">
                  Complete a hearing test and the hair cells will be coloured with your own thresholds.
                </p>
              )}

              {/* Tonotopic ruler: frequency against position along the spiral. */}
              <div>
                <span className="label">Tonotopic map</span>
                <div style={{ position: "relative", marginTop: "var(--s2)" }}>
                  <div
                    style={{
                      height: 12,
                      borderRadius: 1,
                      border: "1px solid var(--line-strong)",
                      background: "linear-gradient(90deg, var(--crit) 0%, var(--warn) 45%, var(--ok) 100%)",
                      opacity: 0.55,
                    }}
                  />
                  {tinnitusPosition !== null && (
                    <div
                      style={{
                        position: "absolute",
                        top: -4,
                        bottom: -4,
                        left: `${Math.max(0, Math.min(100, (1 - tinnitusPosition) * 100))}%`,
                        width: 2,
                        background: "var(--signal)",
                      }}
                      title={`Your tinnitus: ${Math.round(pitchHz ?? 0)} Hz`}
                    />
                  )}
                </div>
                <div className="row row--between" style={{ marginTop: 2 }}>
                  {[0, 0.25, 0.5, 0.75, 1].map((x) => (
                    <span key={x} className="mono dim" style={{ fontSize: "var(--fs-micro)" }}>
                      {fmt.hz(greenwoodFrequency(1 - x))}
                    </span>
                  ))}
                </div>
                <div className="row row--between">
                  <span className="meta dim" style={{ fontSize: "var(--fs-micro)" }}>
                    base
                  </span>
                  <span className="meta dim" style={{ fontSize: "var(--fs-micro)" }}>
                    apex
                  </span>
                </div>
              </div>
            </div>
          </Panel>
        </div>

        {/* -- lesson text --------------------------------------------------- */}
        <div className="stack stack-4">
          {content.loading ? (
            <Loading label="Loading lesson" rows={4} />
          ) : (
            <>
              <div className="steprail" style={{ flexWrap: "wrap" }}>
                {layers.slice(0, 4).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className="steprail__step"
                    data-state={item.key === activeLayer ? "active" : "todo"}
                    onClick={() => selectLayer(item)}
                  >
                    <span className="steprail__label">{item.title}</span>
                  </button>
                ))}
              </div>
              <div className="steprail" style={{ flexWrap: "wrap" }}>
                {layers.slice(4).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className="steprail__step"
                    data-state={item.key === activeLayer ? "active" : "todo"}
                    onClick={() => selectLayer(item)}
                  >
                    <span className="steprail__label">{item.title}</span>
                  </button>
                ))}
              </div>

              {layer && (
                <Panel
                  title={layer.title}
                  aside={
                    <Chip tone={RELEVANCE_TONE[layer.tinnitus_relevance] ?? "ghost"} dot>
                      {layer.tinnitus_relevance} relevance
                    </Chip>
                  }
                  bracketed
                >
                  <div className="stack stack-4">
                    <p className="prose" style={{ fontSize: "var(--fs-small)", lineHeight: 1.65 }}>
                      {layer.body}
                    </p>
                    <div className="tickrule" />
                    <div className="stack stack-1">
                      <span className="label">Structures</span>
                      <div className="row row--tight">
                        {(layer.structures ?? []).map((structure: string) => (
                          <Chip key={structure} tone="ghost">
                            {structure}
                          </Chip>
                        ))}
                      </div>
                    </div>
                  </div>
                </Panel>
              )}

              {/* -- personal tie-in ----------------------------------------- */}
              {pitchHz && (
                <Panel title="This is your cochlea" tone="signal" tight>
                  <div className="stack stack-3">
                    <div className="row" style={{ gap: "var(--s6)" }}>
                      <Readout label="Your pitch" value={fmt.hz(pitchHz)} unit="Hz" size="md" tone="signal" />
                      <Readout
                        label="Position from base"
                        value={fmt.pct100((1 - (tinnitusPosition ?? 0)) * 100, 0)}
                        size="md"
                        note="along the spiral"
                      />
                    </div>
                    <p className="meta">
                      Your matched frequency corresponds to a specific place roughly{" "}
                      <strong>{fmt.pct100((1 - (tinnitusPosition ?? 0)) * 100, 0)}</strong> of the way from the
                      base of your cochlea. That is where the hair cells feeding your brain have gone quiet, and
                      it is why turning the gain up there produces a sound with no source. It is also exactly the
                      band your therapy notch removes.
                    </p>
                  </div>
                </Panel>
              )}

              {content.data?.note && <p className="meta dim">{content.data.note}</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
