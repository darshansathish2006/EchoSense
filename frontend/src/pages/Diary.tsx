/**
 * Daily symptom diary and its analytics.
 *
 * The logging form is deliberately short — an entry that takes two minutes gets
 * abandoned inside a week, and a diary with gaps is worth much less than a shorter
 * one that is complete.
 *
 * The trigger analysis is the payoff. Correlating a fixed trigger vocabulary
 * against the patient's own intensity series turns a checkbox list into
 * within-patient evidence, which beats any generic "avoid caffeine" advice.
 */

import { useEffect, useState } from "react";
import { api, ApiError, type DiaryEntry } from "../api/client";
import { useSession } from "../state/session";
import {
  Chip,
  Disclosure,
  EmptyState,
  ErrorState,
  Fader,
  Field,
  Loading,
  Panel,
  Readout,
  fmt,
  useAsync,
} from "../components/ui";
import { IconDownload } from "../components/icons";
import { ChartLegend, TrendChart } from "../components/charts";

const MOOD_LABELS: Record<string, string> = {
  very_low: "Very low",
  low: "Low",
  neutral: "Neutral",
  good: "Good",
  very_good: "Very good",
};

export default function Diary() {
  const toast = useSession((s) => s.toast);
  const options = useAsync(() => api.diary.options(), []);
  const analytics = useAsync(() => api.diary.analytics(120), []);
  const today = useAsync(() => api.diary.today(), []);

  const [form, setForm] = useState({
    ringing_intensity: 5,
    annoyance: 5,
    stress_level: 5,
    sleep_hours: 7,
    sleep_quality: 6,
    therapy_minutes: 0,
    mood: "neutral",
    pitch_shift: "same",
    medication_taken: null as boolean | null,
    caffeine_units: 1,
    alcohol_units: 0,
    noise_exposure_minutes: 0,
    triggers: [] as string[],
    notes: "",
  });
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  /**
   * Export the diary as CSV.
   *
   * This has to go through the API client rather than an `<a href>`: the
   * endpoint is token-authenticated and a plain link navigation carries no
   * Authorization header, so the old link returned 401 and downloaded nothing.
   */
  async function exportCsv() {
    setExporting(true);
    try {
      const filename = await api.reports.downloadDiaryCsv();
      toast(`Downloaded ${filename}`, "ok");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not export your diary.", "crit");
    } finally {
      setExporting(false);
    }
  }

  // Editing today's entry rather than creating a duplicate.
  useEffect(() => {
    const entry = today.data;
    if (!entry) return;
    setForm({
      ringing_intensity: entry.ringing_intensity,
      annoyance: entry.annoyance ?? entry.ringing_intensity,
      stress_level: entry.stress_level ?? 5,
      sleep_hours: entry.sleep_hours ?? 7,
      sleep_quality: entry.sleep_quality ?? 6,
      therapy_minutes: entry.therapy_minutes ?? 0,
      mood: entry.mood ?? "neutral",
      pitch_shift: entry.pitch_shift ?? "same",
      medication_taken: entry.medication_taken,
      caffeine_units: entry.caffeine_units ?? 0,
      alcohol_units: entry.alcohol_units ?? 0,
      noise_exposure_minutes: entry.noise_exposure_minutes ?? 0,
      triggers: entry.triggers ?? [],
      notes: entry.notes ?? "",
    });
  }, [today.data]);

  async function save() {
    setSaving(true);
    try {
      const saved = await api.diary.save(form);
      today.setData(saved as DiaryEntry);
      await analytics.reload();
      toast("Today's entry saved.", "ok");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not save your entry.", "crit");
    } finally {
      setSaving(false);
    }
  }

  const triggers: { key: string; label: string; group: string }[] = options.data?.triggers ?? [];
  const groupedTriggers = triggers.reduce<Record<string, typeof triggers>>((acc, t) => {
    (acc[t.group] ??= []).push(t);
    return acc;
  }, {});

  const series = analytics.data?.series ?? [];
  const correlations = analytics.data?.correlations ?? {};
  const triggerStats: any[] = analytics.data?.triggers ?? [];

  return (
    <div className="stack stack-6">
      <header className="row row--between">
        <div className="stack stack-1">
          <span className="label label--signal">Daily monitoring</span>
          <h1>Your diary</h1>
          <p className="meta">
            {analytics.data?.n ?? 0} entries logged
            {analytics.data?.streak_days ? ` · ${analytics.data.streak_days}-day therapy streak` : ""}
          </p>
        </div>
        <button
          type="button"
          className="btn btn--sm btn--ghost"
          onClick={exportCsv}
          disabled={exporting}
        >
          <IconDownload size={15} />
          {exporting ? "Preparing…" : "Download CSV"}
        </button>
      </header>

      <div className="grid grid-sidebar" style={{ ["--aside" as string]: "420px" }}>
        {/* -- analytics ------------------------------------------------------ */}
        <div className="stack stack-5">
          <Panel
            title="Trend"
            aside={
              analytics.data?.trend_per_week != null ? (
                <Chip
                  tone={
                    analytics.data.trend_per_week <= -0.05
                      ? "ok"
                      : analytics.data.trend_per_week >= 0.05
                        ? "crit"
                        : "ghost"
                  }
                  dot
                >
                  {fmt.signed(analytics.data.trend_per_week, 2)} / week
                </Chip>
              ) : undefined
            }
            bracketed
          >
            {analytics.loading ? (
              <Loading rows={3} />
            ) : series.length < 2 ? (
              <EmptyState title="Log a few days" body="Two or more entries are needed before a trend can be drawn." />
            ) : (
              <div className="stack stack-3">
                <TrendChart
                  points={series}
                  height={250}
                  series={[
                    { key: "intensity", label: "Intensity", color: "var(--signal)", width: 1 },
                    { key: "rolling7", label: "7-day mean", color: "var(--data)", width: 2.4 },
                    { key: "stress", label: "Stress", color: "var(--warn)", width: 1, dashed: true },
                  ]}
                />
                <ChartLegend
                  items={[
                    { label: "Daily intensity", color: "var(--signal)" },
                    { label: "7-day average", color: "var(--data)" },
                    { label: "Stress", color: "var(--warn)", dashed: true },
                  ]}
                />
                <div className="row" style={{ gap: "var(--s6)" }}>
                  <Readout label="Mean" value={fmt.num(analytics.data.mean_intensity, 1)} unit="/10" size="sm" />
                  <Readout label="Variability" value={fmt.num(analytics.data.variability, 2)} size="sm" />
                  <Readout label="Mean sleep" value={fmt.num(analytics.data.mean_sleep_hours, 1)} unit="h" size="sm" />
                  <Readout
                    label="Therapy"
                    value={fmt.duration(analytics.data.total_therapy_minutes)}
                    size="sm"
                    tone="data"
                  />
                </div>
              </div>
            )}
          </Panel>

          {/* -- sleep / stress overlay ------------------------------------- */}
          {series.length >= 6 && (
            <Panel title="Sleep against tinnitus" bracketed>
              <TrendChart
                points={series}
                height={180}
                yMax={12}
                yLabel="hours / 10"
                series={[
                  { key: "sleep_hours", label: "Sleep", color: "var(--data)", width: 2, fill: true },
                  { key: "intensity", label: "Intensity", color: "var(--signal)", width: 1.4 },
                ]}
              />
              <ChartLegend
                items={[
                  { label: "Hours slept", color: "var(--data)" },
                  { label: "Tinnitus intensity", color: "var(--signal)" },
                ]}
              />
              {correlations.sleep_vs_intensity && (
                <p className="meta" style={{ marginTop: "var(--s3)" }}>
                  In your own data, sleep and intensity correlate at{" "}
                  <strong className="mono">r = {fmt.num(correlations.sleep_vs_intensity.r, 2)}</strong> over{" "}
                  {correlations.sleep_vs_intensity.n} days ({correlations.sleep_vs_intensity.strength}). A negative
                  value means less sleep goes with a worse day.
                </p>
              )}
            </Panel>
          )}

          {/* -- triggers ---------------------------------------------------- */}
          <Panel title="What actually affects you" bracketed>
            {triggerStats.length === 0 ? (
              <EmptyState
                title="Not enough data yet"
                body="A trigger needs at least three days with it and three without before any comparison is meaningful. Keep logging."
              />
            ) : (
              <div className="stack stack-4">
                <div className="scroll-x">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Trigger</th>
                        <th className="num">With</th>
                        <th className="num">Without</th>
                        <th className="num">Difference</th>
                        <th>Strength</th>
                      </tr>
                    </thead>
                    <tbody>
                      {triggerStats.map((stat) => (
                        <tr key={stat.trigger}>
                          <td>{fmt.titleCase(stat.trigger)}</td>
                          <td className="num">
                            {fmt.num(stat.mean_with, 1)}
                            <span className="dim"> ({stat.days_with}d)</span>
                          </td>
                          <td className="num">
                            {fmt.num(stat.mean_without, 1)}
                            <span className="dim"> ({stat.days_without}d)</span>
                          </td>
                          <td
                            className="num"
                            style={{
                              color: stat.delta > 0 ? "var(--crit)" : "var(--ok)",
                              fontWeight: 600,
                            }}
                          >
                            {fmt.signed(stat.delta, 2)}
                          </td>
                          <td>
                            <Chip
                              tone={
                                stat.strength === "strong"
                                  ? "crit"
                                  : stat.strength === "moderate"
                                    ? "warn"
                                    : stat.strength === "weak"
                                      ? "ghost"
                                      : "ghost"
                              }
                            >
                              {stat.strength}
                            </Chip>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="meta">{analytics.data?.trigger_note}</p>
              </div>
            )}
          </Panel>

          {Object.keys(correlations).length > 0 && (
            <Panel title="Correlations in your data" tight>
              <div className="grid grid-2">
                {Object.entries(correlations).map(([key, value]: [string, any]) =>
                  value ? (
                    <div key={key} className="row row--between">
                      <span className="meta">{fmt.titleCase(key.replace(/_vs_/g, " vs "))}</span>
                      <span
                        className="mono"
                        style={{
                          fontSize: "var(--fs-small)",
                          fontWeight: 600,
                          color: Math.abs(value.r) >= 0.5 ? "var(--signal)" : undefined,
                        }}
                      >
                        r = {fmt.num(value.r, 2)}
                      </span>
                    </div>
                  ) : null
                )}
              </div>
              <p className="meta" style={{ marginTop: "var(--s3)" }}>
                Pearson correlations within your own diary. These are associations, not causes — but they are
                associations in <em>your</em> data, which is more use than a general rule.
              </p>
            </Panel>
          )}
        </div>

        {/* -- entry form ----------------------------------------------------- */}
        <div className="stack stack-4">
          <Panel
            title={today.data ? "Update today" : "Log today"}
            aside={today.data ? <Chip tone="ok" dot>saved</Chip> : <Chip tone="signal" dot>not logged</Chip>}
            tone={today.data ? "default" : "signal"}
            bracketed
          >
            <div className="stack stack-5">
              <Fader
                label="How loud has your tinnitus been today?"
                value={form.ringing_intensity}
                min={0}
                max={10}
                step={0.5}
                onChange={(v) => setForm((f) => ({ ...f, ringing_intensity: v }))}
                lowLabel="silent"
                highLabel="extremely loud"
              />
              <Fader
                label="How much did it bother you?"
                value={form.annoyance}
                min={0}
                max={10}
                step={0.5}
                onChange={(v) => setForm((f) => ({ ...f, annoyance: v }))}
                lowLabel="not at all"
                highLabel="unbearable"
                tone="data"
              />
              <Fader
                label="Stress today"
                value={form.stress_level}
                min={0}
                max={10}
                step={0.5}
                onChange={(v) => setForm((f) => ({ ...f, stress_level: v }))}
                lowLabel="calm"
                highLabel="overwhelmed"
                tone="data"
              />

              <div className="grid grid-2">
                <Fader
                  label="Hours slept"
                  value={form.sleep_hours}
                  min={0}
                  max={12}
                  step={0.5}
                  onChange={(v) => setForm((f) => ({ ...f, sleep_hours: v }))}
                  unit="h"
                  tone="data"
                />
                <Fader
                  label="Sleep quality"
                  value={form.sleep_quality}
                  min={0}
                  max={10}
                  step={1}
                  onChange={(v) => setForm((f) => ({ ...f, sleep_quality: v }))}
                  tone="data"
                />
              </div>

              <Field label="Mood">
                <select
                  className="select"
                  value={form.mood}
                  onChange={(e) => setForm((f) => ({ ...f, mood: e.target.value }))}
                >
                  {(options.data?.moods ?? Object.keys(MOOD_LABELS)).map((mood: string) => (
                    <option key={mood} value={mood}>
                      {MOOD_LABELS[mood] ?? fmt.titleCase(mood)}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Did the pitch change?">
                <select
                  className="select"
                  value={form.pitch_shift}
                  onChange={(e) => setForm((f) => ({ ...f, pitch_shift: e.target.value }))}
                >
                  {(options.data?.pitch_shift ?? ["same", "higher", "lower", "unsure"]).map((v: string) => (
                    <option key={v} value={v}>
                      {fmt.titleCase(v)}
                    </option>
                  ))}
                </select>
              </Field>

              <div className="stack stack-2">
                <span className="label">Anything today that might have affected it?</span>
                {Object.entries(groupedTriggers).map(([group, items]) => (
                  <div key={group} className="stack stack-1">
                    <span className="meta dim" style={{ fontSize: "var(--fs-micro)" }}>
                      {fmt.titleCase(group)}
                    </span>
                    <div className="row row--tight">
                      {items.map((trigger) => (
                        <button
                          key={trigger.key}
                          type="button"
                          className={`chip ${form.triggers.includes(trigger.key) ? "chip--signal" : "chip--ghost"}`}
                          style={{ cursor: "pointer" }}
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              triggers: f.triggers.includes(trigger.key)
                                ? f.triggers.filter((t) => t !== trigger.key)
                                : [...f.triggers, trigger.key],
                            }))
                          }
                        >
                          {trigger.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <Disclosure summary="More detail (optional)">
                <div className="stack stack-3">
                  <div className="grid grid-2">
                    <Fader
                      label="Caffeine"
                      value={form.caffeine_units}
                      min={0}
                      max={8}
                      step={0.5}
                      unit="cups"
                      onChange={(v) => setForm((f) => ({ ...f, caffeine_units: v }))}
                      tone="data"
                    />
                    <Fader
                      label="Alcohol"
                      value={form.alcohol_units}
                      min={0}
                      max={12}
                      step={0.5}
                      unit="units"
                      onChange={(v) => setForm((f) => ({ ...f, alcohol_units: v }))}
                      tone="data"
                    />
                  </div>
                  <Fader
                    label="Time in loud noise"
                    value={form.noise_exposure_minutes}
                    min={0}
                    max={480}
                    step={15}
                    unit="min"
                    onChange={(v) => setForm((f) => ({ ...f, noise_exposure_minutes: v }))}
                    tone="data"
                  />
                  <Field label="Medication">
                    <select
                      className="select"
                      value={form.medication_taken === null ? "" : String(form.medication_taken)}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          medication_taken: e.target.value === "" ? null : e.target.value === "true",
                        }))
                      }
                    >
                      <option value="">Not applicable</option>
                      <option value="true">Taken as prescribed</option>
                      <option value="false">Missed a dose</option>
                    </select>
                  </Field>
                  <Field label="Notes">
                    <textarea
                      className="textarea"
                      value={form.notes}
                      onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                      placeholder="Anything you want your clinician to know"
                    />
                  </Field>
                </div>
              </Disclosure>

              <button type="button" className="btn btn--primary btn--lg btn--block" onClick={save} disabled={saving}>
                {saving ? "Saving…" : today.data ? "Update today's entry" : "Save today's entry"}
              </button>
            </div>
          </Panel>

          {analytics.error ? <ErrorState error={analytics.error} retry={analytics.reload} /> : null}
        </div>
      </div>
    </div>
  );
}
