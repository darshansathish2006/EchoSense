/**
 * Patient overview.
 *
 * Ordered by what you can *do* today, not by what is impressive to display. The
 * top of the screen is a single obvious next action; numbers come after it, and
 * the explanations sit behind "Why?" rather than in front of everything.
 *
 * A dashboard that opens with a risk percentage the patient cannot change is a
 * dashboard nobody opens twice.
 */

import { useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { useSession } from "../state/session";
import {
  Chip,
  Disclosure,
  ErrorState,
  Loading,
  Meter,
  Panel,
  UrgencyChip,
  fmt,
  useAsync,
} from "../components/ui";
import { Audiogram, Fingerprint, Sparkline, TrendChart } from "../components/charts";
import {
  IconAlert,
  IconArrowRight,
  IconCalendar,
  IconChat,
  IconClipboard,
  IconDownload,
  IconEar,
  IconTrend,
  IconWave,
} from "../components/icons";

export default function PatientHome() {
  const session = useSession((s) => s.session);
  const actingName = useSession((s) => s.actingPatientName);
  const toast = useSession((s) => s.toast);
  const [exporting, setExporting] = useState(false);

  /** Token-authenticated, so it cannot be a plain link — see Diary.exportCsv. */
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

  const profile = useAsync(() => api.patients.me(), []);
  const latest = useAsync(async () => {
    try {
      return await api.assessments.latest();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }, []);
  const analytics = useAsync(() => api.diary.analytics(90), []);
  const today = useAsync(() => api.diary.today(), []);
  const adherence = useAsync(() => api.therapy.adherence(28), []);
  const prescription = useAsync(async () => {
    try {
      return await api.therapy.current();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }, []);
  const analysis = useAsync(async () => {
    const row = await latest.data;
    if (!row) return null;
    return api.assessments.analysis(row.id);
  }, [latest.data?.id]);

  if (profile.loading || latest.loading) return <Loading label="Loading" rows={4} />;
  if (profile.error) return <ErrorState error={profile.error} retry={profile.reload} />;

  const firstName = (actingName ?? session?.full_name ?? "").split(" ")[0];
  const assessment = latest.data;
  const tri = analysis.data?.analysis.derived?.tri;
  const flags = analysis.data?.analysis.red_flags?.flags ?? [];
  const series = analytics.data?.series ?? [];
  const urgent = flags.filter((f) => f.urgency === "urgent" || f.urgency === "emergency");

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

  const needsDiary = !today.data;
  const dailyTarget = prescription.data?.daily_minutes_target ?? 60;
  const todayMinutes = today.data?.therapy_minutes ?? 0;
  const therapyDone = todayMinutes >= dailyTarget;

  /* -- the single most useful thing to do right now ----------------------- */
  const nextAction = needsDiary
    ? {
        to: "/diary",
        icon: <IconCalendar size={22} />,
        title: "Log today",
        sub: "Takes 30 seconds",
      }
    : !therapyDone && prescription.data
      ? {
          to: "/therapy",
          icon: <IconWave size={22} />,
          title: `${dailyTarget - todayMinutes} min of therapy left today`,
          sub: `${todayMinutes} of ${dailyTarget} min done`,
        }
      : {
          to: "/results",
          icon: <IconTrend size={22} />,
          title: "All done for today",
          sub: "See how you are tracking",
        };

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

      {/* -- safety, if any ------------------------------------------------- */}
      {urgent.length > 0 && (
        <Panel tone="crit" tight>
          <div className="row row--tight row--top">
            <span className="iconbadge iconbadge--crit">
              <IconAlert size={20} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="row row--tight">
                <strong style={{ fontSize: "var(--fs-small)" }}>{urgent[0].title}</strong>
                <UrgencyChip urgency={urgent[0].urgency} />
              </div>
              <p className="meta">{urgent[0].action}</p>
            </div>
          </div>
        </Panel>
      )}

      {/* -- next action ---------------------------------------------------- */}
      <Link className="action action--primary" to={nextAction.to}>
        <span className="iconbadge iconbadge--lg">{nextAction.icon}</span>
        <span className="action__body">
          <span className="action__title">{nextAction.title}</span>
          <span className="action__sub">{nextAction.sub}</span>
        </span>
        <IconArrowRight className="action__go" size={20} />
      </Link>

      {/* -- bento: uneven tiles, not a wall of identical cards -------------- */}
      <div className="bento">
        <div className={`stat stat--${(today.data?.ringing_intensity ?? 0) >= 7 ? "crit" : "signal"}`}>
          <div>
            <span className="stat__value">{fmt.num(today.data?.ringing_intensity, 1)}</span>
            <span className="stat__label">Today /10</span>
          </div>
        </div>
        <div className="stat">
          <div>
            <span className="stat__value">{assessment.thi_score ?? "—"}</span>
            <span className="stat__label">Handicap /100</span>
          </div>
        </div>
        <div className="stat stat--data">
          <div>
            <span className="stat__value">{todayMinutes}</span>
            <span className="stat__label">Therapy min</span>
          </div>
        </div>
        <div className={`stat${(analytics.data?.streak_days ?? 0) > 0 ? " stat--ok" : ""}`}>
          <div>
            <span className="stat__value">{analytics.data?.streak_days ?? 0}</span>
            <span className="stat__label">Day streak</span>
          </div>
        </div>

        {/* trend spans three columns */}
        <Panel
          className="tile-3"
          title="How you have been"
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
                {analytics.data.trend_per_week <= -0.05
                  ? "improving"
                  : analytics.data.trend_per_week >= 0.05
                    ? "worsening"
                    : "steady"}
              </Chip>
            ) : undefined
          }
        >
          {series.length < 2 ? (
            <p className="meta">Log a few days and your trend appears here.</p>
          ) : (
            <TrendChart
              points={series}
              height={210}
              series={[
                { key: "intensity", label: "Intensity", color: "var(--signal)", width: 1 },
                { key: "rolling7", label: "7-day mean", color: "var(--data)", width: 2.6 },
              ]}
            />
          )}
        </Panel>

        {/* therapy progress + shortcuts stack in the fourth column */}
        <div className="stack stack-3">
          {prescription.data && (
            <Panel tight>
              <div className="row row--between" style={{ marginBottom: "var(--s2)" }}>
                <span className="label">Today</span>
                <span className="mono meta">
                  {todayMinutes}/{dailyTarget}
                </span>
              </div>
              <Meter value={todayMinutes} max={dailyTarget} tone={therapyDone ? "ok" : undefined} tall />
            </Panel>
          )}
          {tri?.score != null && (
            <Panel tight>
              <div className="row row--between" style={{ marginBottom: "var(--s2)" }}>
                <span className="label">Impact</span>
                <Chip tone={tri.score >= 60 ? "crit" : tri.score >= 40 ? "warn" : "ok"}>{tri.band}</Chip>
              </div>
              <Meter
                value={tri.score}
                tone={tri.score >= 60 ? "crit" : tri.score >= 40 ? "warn" : "ok"}
                tall
              />
            </Panel>
          )}
        </div>

        {/* audiogram spans two, signature one, shortcuts one */}
        <Panel className="tile-2" title="Your hearing">
          <Audiogram audiogram={assessment.audiogram} pitchHz={assessment.pitch_match_hz} height={260} />
          <Disclosure summary="What am I looking at?">
            <p className="meta">
              Lower on the chart means quieter sounds you cannot hear. The dashed line is your tinnitus —
              it sits at the edge of the loss, which is the mechanism, not a coincidence.
            </p>
          </Disclosure>
        </Panel>

        {assessment.pitch_match_hz ? (
          <Panel title="Signature" headPlain>
            <div className="center">
              <Fingerprint
                signature={analysis.data?.analysis.derived?.spectral_signature}
                pitchHz={assessment.pitch_match_hz}
                size={170}
              />
            </div>
          </Panel>
        ) : (
          <Panel title="Trends" headPlain>
            <div className="stack stack-2">
              {[
                { label: "Intensity", key: "intensity", invert: true },
                { label: "Sleep", key: "sleep_hours", invert: false },
                { label: "Stress", key: "stress", invert: true },
              ].map((row) => (
                <div key={row.key} className="row row--between">
                  <span className="meta">{row.label}</span>
                  <Sparkline
                    values={series.slice(-30).map((p: any) => p[row.key] ?? null)}
                    color="auto"
                    invertGood={row.invert}
                  />
                </div>
              ))}
            </div>
          </Panel>
        )}

        <div className="stack stack-3">
          <Link className="action" to="/therapy">
            <span className="iconbadge">
              <IconWave size={20} />
            </span>
            <span className="action__body">
              <span className="action__title">Therapy</span>
              <span className="action__sub">
                {prescription.data ? `${prescription.data.program.length} sounds` : "No plan yet"}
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
              <span className="action__sub">Any hour</span>
            </span>
            <IconArrowRight className="action__go" size={18} />
          </Link>
          <Link className="action" to="/learn">
            <span className="iconbadge iconbadge--ok">
              <IconEar size={20} />
            </span>
            <span className="action__body">
              <span className="action__title">Your ear</span>
              <span className="action__sub">3D model</span>
            </span>
            <IconArrowRight className="action__go" size={18} />
          </Link>
        </div>
      </div>

      {/* -- footer strip ---------------------------------------------------- */}
      <div className="row row--between">
        <span className="meta">
          {adherence.data?.adherence_pct != null
            ? `Last 28 days · ${adherence.data.sessions} sessions on ${adherence.data.days_active} days`
            : `${analytics.data?.n ?? 0} diary entries`}
        </span>
        <div className="row row--tight">
          {adherence.data?.adherence_pct != null && (
            <Chip
              tone={
                adherence.data.adherence_pct >= 70
                  ? "ok"
                  : adherence.data.adherence_pct >= 40
                    ? "warn"
                    : "crit"
              }
            >
              {fmt.pct100(adherence.data.adherence_pct, 0)} adherence
            </Chip>
          )}
          <Link className="btn btn--sm btn--ghost" to="/results">
            Full report
          </Link>
          <button
            type="button"
            className="btn btn--sm btn--ghost"
            onClick={exportCsv}
            disabled={exporting}
          >
            <IconDownload size={15} />
            {exporting ? "Preparing…" : "CSV"}
          </button>
        </div>
      </div>
    </div>
  );
}
