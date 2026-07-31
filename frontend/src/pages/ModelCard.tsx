/**
 * Model card.
 *
 * Shipped as a product surface, not a notebook appendix. A clinician being asked
 * to act on a risk score is entitled to see the held-out metrics, the calibration
 * curve, the training provenance and the limitations — including, prominently,
 * that the shipped weights are trained on simulated data.
 *
 * The headline number for each target is chosen to be the honest one: AUC and
 * sensitivity at the tuned operating point for the screening classifiers, R² on
 * the *change* rather than the level for the progression regressor, and
 * within-half-octave agreement for pitch prediction.
 */

import { useState } from "react";
import { api, ApiError } from "../api/client";
import { useSession } from "../state/session";
import {
  Chip,
  Disclosure,
  ErrorState,
  Loading,
  Meter,
  Panel,
  Readout,
  fmt,
  useAsync,
} from "../components/ui";
import { DistributionBars, ReliabilityPlot } from "../components/charts";

const TARGET_ORDER = [
  "worsening_risk",
  "therapy_response",
  "distress_class",
  "thi_6mo",
  "dominant_hz",
  "loudness_db_sl",
];

export default function ModelCard() {
  const session = useSession((s) => s.session);
  const toast = useSession((s) => s.toast);
  const isClinician = session?.role !== "patient";

  const card = useAsync(() => api.ml.modelCard(), []);
  const status = useAsync(() => api.ml.status(), []);
  const [retraining, setRetraining] = useState(false);

  async function retrain() {
    setRetraining(true);
    try {
      await api.ml.retrain(6000);
      toast("Retraining started in the background. Poll status to see when it finishes.", "info");
      window.setTimeout(() => void status.reload(), 4000);
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not start retraining.", "crit");
    } finally {
      setRetraining(false);
    }
  }

  if (card.loading) return <Loading label="Loading model card" rows={5} />;
  if (card.error) return <ErrorState error={card.error} retry={card.reload} />;
  if (!card.data) return null;

  const data = card.data;
  const targets = TARGET_ORDER.filter((key) => data.targets[key]).map((key) => ({ key, ...data.targets[key] }));

  return (
    <div className="stack stack-6">
      <header className="row row--between row--top">
        <div className="stack stack-2">
          <span className="label label--signal">Transparency</span>
          <h1>Model card</h1>
          <p className="lead">
            What the predictive engine is, how well it actually performs on held-out data, and where it should not
            be trusted.
          </p>
        </div>
        <div className="row row--tight">
          <Chip tone="ghost">{data.model_version}</Chip>
          <Chip tone={status.data?.available ? "ok" : "crit"} dot>
            {status.data?.available ? "loaded" : "unavailable"}
          </Chip>
          {isClinician && (
            <button type="button" className="btn btn--sm" onClick={retrain} disabled={retraining || status.data?.retrain?.running}>
              {status.data?.retrain?.running ? "Retraining…" : retraining ? "Starting…" : "Retrain"}
            </button>
          )}
        </div>
      </header>

      {/* -- provenance, stated up front ------------------------------------- */}
      <Panel tone="warn" title="Training data provenance" bracketed>
        <div className="stack stack-3">
          <p style={{ fontSize: "var(--fs-small)", maxWidth: "80ch" }}>{data.training_data.provenance}</p>
          <div className="grid grid-4">
            <Readout label="Cohort size" value={fmt.int(data.training_data.n)} unit="patients" size="sm" />
            <Readout label="Mean age" value={fmt.num(data.training_data.mean_age, 1)} unit="years" size="sm" />
            <Readout label="Mean THI" value={fmt.num(data.training_data.mean_thi, 1)} unit="/100" size="sm" />
            <Readout label="Median pitch" value={fmt.hz(data.training_data.median_pitch_hz)} unit="Hz" size="sm" />
          </div>
          <div className="grid grid-3">
            <Readout label="Worsening prevalence" value={fmt.pct100(data.training_data.pct_worsening, 1)} size="sm" />
            <Readout label="Responder prevalence" value={fmt.pct100(data.training_data.pct_responder, 1)} size="sm" />
            <Readout label="With audiometric notch" value={fmt.pct100(data.training_data.pct_notch, 1)} size="sm" />
          </div>
          <p className="meta">
            The simulator is a causal generator, not noise with labels: it samples latent variables (cochlear
            damage, central gain, distress diathesis, engagement) and derives observables from published
            relationships. Notably, THI is given a large affective weight and a deliberately small audiometric
            one, so a model trained here cannot learn the naive "worse hearing means worse handicap" shortcut.
          </p>
        </div>
      </Panel>

      {/* -- per-target metrics ---------------------------------------------- */}
      <div className="grid grid-2">
        {targets.map((target) => {
          const metrics = target.metrics;
          const isClassifier = metrics.kind === "classification";
          const headline = metrics.roc_auc ?? metrics.roc_auc_ovr ?? metrics.r2_on_change ?? metrics.r2;
          const headlineLabel = metrics.roc_auc
            ? "ROC AUC"
            : metrics.roc_auc_ovr
              ? "ROC AUC (macro OvR)"
              : metrics.r2_on_change !== undefined
                ? "R² on change"
                : "R²";

          return (
            <Panel key={target.key} title={target.label} bracketed>
              <div className="stack stack-4">
                <p className="meta">{target.description}</p>

                <div className="row" style={{ gap: "var(--s6)" }}>
                  <Readout
                    label={headlineLabel}
                    value={fmt.num(headline, 3)}
                    size="md"
                    tone={headline >= 0.85 ? "ok" : headline >= 0.7 ? "data" : "warn"}
                  />
                  {isClassifier ? (
                    <>
                      <Readout label="Sensitivity" value={fmt.pct(metrics.sensitivity, 0)} size="sm" />
                      <Readout label="Specificity" value={fmt.pct(metrics.specificity, 0)} size="sm" />
                      <Readout label="Brier" value={fmt.num(metrics.brier, 3)} size="sm" note="lower is better" />
                    </>
                  ) : (
                    <>
                      <Readout label="RMSE" value={fmt.num(metrics.rmse, 3)} size="sm" unit={metrics.target_unit === "Hz" ? "oct" : ""} />
                      {metrics.within_half_octave_pct !== undefined && (
                        <Readout
                          label="Within ½ octave"
                          value={fmt.pct100(metrics.within_half_octave_pct, 1)}
                          size="sm"
                          tone="data"
                        />
                      )}
                      {metrics.mae_on_change !== undefined && (
                        <Readout label="MAE on change" value={fmt.num(metrics.mae_on_change, 2)} unit="pts" size="sm" />
                      )}
                    </>
                  )}
                </div>

                {metrics.note && (
                  <Panel tone="info" tight>
                    <p className="meta">{metrics.note}</p>
                  </Panel>
                )}

                {isClassifier && metrics.decision_threshold !== undefined && (
                  <div className="stack stack-2">
                    <div className="row row--between">
                      <span className="label">Operating point</span>
                      <span className="mono meta">threshold {metrics.decision_threshold}</span>
                    </div>
                    <p className="meta">
                      {metrics.threshold_rule}. A 0.5 cut on a{" "}
                      {fmt.pct100((metrics.class_prevalence?.[metrics.positive_class] ?? 0) * 100, 1)} prevalence
                      target would simply predict the majority class for everyone — balanced accuracy at 0.5 is{" "}
                      {fmt.num(metrics["balanced_accuracy_at_0.5"], 3)} versus{" "}
                      {fmt.num(metrics.balanced_accuracy, 3)} at the tuned threshold.
                    </p>
                    <div className="grid grid-2">
                      <Readout label="PPV" value={fmt.pct(metrics.ppv, 0)} size="sm" />
                      <Readout label="NPV" value={fmt.pct(metrics.npv, 0)} size="sm" tone="ok" />
                    </div>
                  </div>
                )}

                {metrics.interval_coverage_80pct !== undefined && (
                  <Readout
                    label="80% interval coverage"
                    value={fmt.pct100(metrics.interval_coverage_80pct, 1)}
                    size="sm"
                    tone={Math.abs(metrics.interval_coverage_80pct - 80) <= 4 ? "ok" : "warn"}
                    note="target 80% — measures whether the quantile intervals are honest"
                  />
                )}

                {metrics.reliability && metrics.reliability.length >= 3 && (
                  <div className="row row--top" style={{ gap: "var(--s5)" }}>
                    <ReliabilityPlot bins={metrics.reliability} size={170} />
                    <div className="stack stack-2" style={{ flex: 1, minWidth: 160 }}>
                      <span className="label">Calibration</span>
                      <p className="meta">
                        Points near the diagonal mean a predicted probability matches the observed rate. Isotonic
                        calibration is applied so a "30% risk" genuinely occurs about 30% of the time — without
                        that, the number is only a ranking and should not be shown as a percentage at all.
                      </p>
                    </div>
                  </div>
                )}

                <Disclosure summary={`Top features (permutation importance, ${target.n_features} inputs)`}>
                  <div className="stack stack-1">
                    {target.top_features.slice(0, 8).map((feature: any) => {
                      const max = target.top_features[0].importance || 1;
                      return (
                        <div key={feature.feature} className="stack stack-1">
                          <div className="row row--between">
                            <span className="meta">{feature.feature}</span>
                            <span className="mono dim" style={{ fontSize: "var(--fs-micro)" }}>
                              {feature.importance.toFixed(4)}
                            </span>
                          </div>
                          <Meter value={Math.max(0, feature.importance)} max={max} tone="data" />
                        </div>
                      );
                    })}
                    <p className="meta dim" style={{ marginTop: "var(--s2)" }}>
                      Permutation importance is a global average. For an individual patient the report shows
                      Shapley attributions instead, which answer a different and more clinically useful question.
                    </p>
                  </div>
                </Disclosure>
              </div>
            </Panel>
          );
        })}
      </div>

      {/* -- method ---------------------------------------------------------- */}
      <div className="grid grid-2">
        <Panel title="Algorithm" bracketed>
          <div className="stack stack-3">
            <p style={{ fontSize: "var(--fs-small)" }}>{data.algorithm}</p>
            <div className="tickrule" />
            <div className="stack stack-2">
              <span className="label">Why gradient boosting with native NaN handling</span>
              <p className="meta">
                Real assessments are partial — a patient skips the sleep questionnaire, or the room was too noisy
                for low-frequency thresholds. Histogram gradient boosting learns a default split direction for
                missing values, so a partially-completed assessment still gets a prediction instead of being
                silently imputed to the cohort mean and scored as if it were complete.
              </p>
            </div>
            <div className="stack stack-2">
              <span className="label">Explainability</span>
              <p className="meta">{data.explainability}</p>
            </div>
          </div>
        </Panel>

        <Panel title="Intended use and limitations" tone="crit" bracketed>
          <div className="stack stack-4">
            <div className="stack stack-2">
              <span className="label">Intended use</span>
              <p style={{ fontSize: "var(--fs-small)" }}>{data.intended_use}</p>
            </div>
            <div className="tickrule" />
            <div className="stack stack-2">
              <span className="label">Limitations</span>
              <ul className="stack stack-2" style={{ paddingLeft: "var(--s5)", fontSize: "var(--fs-small)" }}>
                {data.limitations.map((limitation: string, i: number) => (
                  <li key={i}>{limitation}</li>
                ))}
              </ul>
            </div>
          </div>
        </Panel>
      </div>

      {/* -- cohort structure ------------------------------------------------ */}
      <div className="grid grid-2">
        <Panel title="Simulated distress distribution" bracketed>
          <DistributionBars
            data={Object.entries(data.training_data.distress_distribution ?? {}).map(([label, count]) => ({
              label: fmt.titleCase(label),
              count: count as number,
            }))}
            tone="signal"
          />
        </Panel>

        <Panel title="Missingness injected into training" bracketed>
          <div className="stack stack-2">
            <p className="meta">
              Realistic missing-data rates are injected so the deployed models are trained under the same partial
              conditions they meet in practice.
            </p>
            <div className="stack stack-1">
              {Object.entries(data.training_data.missing_rate ?? {})
                .sort((a, b) => (b[1] as number) - (a[1] as number))
                .slice(0, 10)
                .map(([feature, rate]) => (
                  <div key={feature} className="stack stack-1">
                    <div className="row row--between">
                      <span className="meta">{feature}</span>
                      <span className="mono dim" style={{ fontSize: "var(--fs-micro)" }}>
                        {fmt.pct(rate as number, 1)}
                      </span>
                    </div>
                    <Meter value={(rate as number) * 100} max={30} tone="warn" />
                  </div>
                ))}
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="Build" tight>
        <div className="grid grid-4">
          <Readout label="Model version" value={data.model_version} size="sm" />
          <Readout label="Trained" value={fmt.dateTime(data.trained_at)} size="sm" note={fmt.ago(data.trained_at)} />
          <Readout label="Training time" value={fmt.num(data.training_seconds, 1)} unit="s" size="sm" />
          <Readout label="Python" value={data.environment?.python} size="sm" />
        </div>
        {status.data?.retrain?.last_error && (
          <Panel tone="crit" tight style={{ marginTop: "var(--s3)" }}>
            <p className="meta">Last retraining attempt failed: {status.data.retrain.last_error}</p>
          </Panel>
        )}
      </Panel>
    </div>
  );
}
