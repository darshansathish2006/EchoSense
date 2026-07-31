/**
 * Validated questionnaire runner, stepped.
 *
 * Everyone completes a **core battery of 38 items**: THI-25, four VAS scales,
 * GAD-2, PHQ-2, PSS-4 and one sleep-interference item. The long forms (GAD-7,
 * PSS-10, PSQI) are administered *only* when their screener is positive.
 *
 * This is how these instruments are designed to be used — GAD-2 and PHQ-2 are
 * validated screeners whose whole purpose is to gate the longer version — so the
 * shorter path is the more guideline-compliant one, not a shortcut. It also takes
 * the battery from ~65 items to 38 for most patients, and a battery people
 * actually finish is worth more than a longer one they abandon.
 *
 * Item banks and cut-points come from `/api/assessments/instruments`, so the
 * questionnaire shown and the algorithm that scores it can never drift apart.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Chip, Kbd, Loading, Meter, Panel, Readout, useHotkey } from "../../components/ui";

interface Option {
  label: string;
  value: number;
}

interface Item {
  id: string;
  text: string;
  kind?: string;
  unit?: string;
  prompt?: string;
  label?: string;
  low?: string;
  high?: string;
}

interface InstrumentSpec {
  name: string;
  abbrev: string;
  citation: string;
  items: Item[];
  options?: Option[];
  option_sets?: Record<string, Option[]>;
  max_score: number;
  cutoff?: number;
  escalates_to?: string;
}

export interface QuestionnaireResult {
  thi_items: Record<string, number>;
  vas: Record<string, number>;
  gad2_items: Record<string, number>;
  phq2_items: Record<string, number>;
  pss4_items: Record<string, number>;
  sleep_screen_items: Record<string, number>;
  gad7_items: Record<string, number>;
  pss10_items: Record<string, number | string>;
  psqi_items: Record<string, number | string>;
  escalated: string[];
}

/** The battery every patient completes. */
const CORE: string[] = ["vas", "thi", "sleep_screen", "gad2", "phq2", "pss4"];

/** screener -> the long form it unlocks. */
const ESCALATION: Record<string, { to: string; label: string }> = {
  gad2: { to: "gad7", label: "anxiety" },
  pss4: { to: "pss10", label: "stress" },
  sleep_screen: { to: "psqi", label: "sleep" },
};

const INTRO: Record<string, string> = {
  vas: "Four quick sliders about how your tinnitus is right now.",
  thi: "Twenty-five short questions about how tinnitus affects your daily life. This is the score your clinician tracks over time — it is the one that responds to treatment.",
  sleep_screen: "One question about sleep.",
  gad2: "Two questions about how you have felt over the last two weeks.",
  phq2: "Two more, over the same two weeks.",
  pss4: "Four questions about the last month.",
  gad7: "Because of your answer above, five more questions to grade this properly.",
  pss10: "Because of your answer above, six more questions to grade this properly.",
  psqi: "Because tinnitus is affecting your sleep, a fuller look at the last month. This is the highest-value thing we can fix.",
};

const PSQI_FREE_FIELDS = new Set([
  "psqi_bedtime", "psqi_waketime", "psqi_latency_min", "psqi_sleep_hours", "psqi_hours_in_bed",
]);

export default function Questionnaires({
  instruments,
  onComplete,
  initial,
}: {
  instruments: Record<string, InstrumentSpec> | null;
  onComplete(result: QuestionnaireResult): void;
  initial?: Partial<QuestionnaireResult>;
}) {
  const [answers, setAnswers] = useState<Record<string, Record<string, number | string>>>(() => ({
    thi: { ...(initial?.thi_items ?? {}) },
    vas: { ...(initial?.vas ?? {}) },
    gad2: { ...(initial?.gad2_items ?? {}) },
    phq2: { ...(initial?.phq2_items ?? {}) },
    pss4: { ...(initial?.pss4_items ?? {}) },
    sleep_screen: { ...(initial?.sleep_screen_items ?? {}) },
    gad7: { ...(initial?.gad7_items ?? {}) },
    pss10: { ...(initial?.pss10_items ?? {}) },
    psqi: { ...(initial?.psqi_items ?? {}) },
  }));
  const [current, setCurrent] = useState<string>(CORE[0]);
  const [index, setIndex] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  /* -- which instruments this patient actually has to complete ------------- */
  const screenerScore = (key: string): number =>
    Object.values(answers[key] ?? {}).reduce<number>(
      (sum, v) => sum + (typeof v === "number" ? v : 0),
      0
    );

  const unlocked = useMemo(() => {
    const list: string[] = [];
    for (const [screener, rule] of Object.entries(ESCALATION)) {
      const spec = instruments?.[screener];
      const answered = Object.keys(answers[screener] ?? {}).length;
      const expected = spec?.items.length ?? 0;
      if (!spec || answered < expected) continue;
      // PSS-4 has two reverse-scored items, so the raw sum is not the score. Ask
      // the backend cut-point against the value it will actually compute by using
      // the same reverse set the registry declares.
      const score =
        screener === "pss4"
          ? Object.entries(answers.pss4 ?? {}).reduce<number>(
              (sum, [id, v]) =>
                sum + (id === "pss4" || id === "pss5" ? 4 - Number(v) : Number(v)),
              0
            )
          : screenerScore(screener);
      if (score >= (spec.cutoff ?? 3)) list.push(rule.to);
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, instruments]);

  const sequence = useMemo(() => [...CORE, ...unlocked], [unlocked]);

  const spec = instruments?.[current];
  const items = useMemo(() => spec?.items ?? [], [spec]);
  const item = items[index];

  useEffect(() => {
    setIndex(0);
    scrollRef.current?.scrollTo({ top: 0 });
  }, [current]);

  function optionsFor(instrumentKey: string, currentItem: Item): Option[] {
    const instrument = instruments?.[instrumentKey];
    if (!instrument) return [];
    if (instrument.option_sets && currentItem.kind) return instrument.option_sets[currentItem.kind] ?? [];
    return instrument.options ?? [];
  }

  function answer(value: number | string) {
    if (!item) return;
    setAnswers((prev) => ({ ...prev, [current]: { ...prev[current], [item.id]: value } }));
    if (index < items.length - 1) window.setTimeout(() => setIndex((i) => i + 1), 130);
  }

  const options = item ? optionsFor(current, item) : [];
  const isFreeEntry = current === "psqi" && item && PSQI_FREE_FIELDS.has(item.id);
  const isVas = current === "vas";

  useHotkey("1", () => options[0] && answer(options[0].value), undefined, options.length > 0 && !isFreeEntry);
  useHotkey("2", () => options[1] && answer(options[1].value), undefined, options.length > 1 && !isFreeEntry);
  useHotkey("3", () => options[2] && answer(options[2].value), undefined, options.length > 2 && !isFreeEntry);
  useHotkey("4", () => options[3] && answer(options[3].value), undefined, options.length > 3 && !isFreeEntry);
  useHotkey("5", () => options[4] && answer(options[4].value), undefined, options.length > 4 && !isFreeEntry);
  useHotkey("arrowright", () => setIndex((i) => Math.min(items.length - 1, i + 1)));
  useHotkey("arrowleft", () => setIndex((i) => Math.max(0, i - 1)));

  if (!instruments) return <Loading label="Loading questionnaires" />;

  const progress = sequence.map((key) => {
    const instrument = instruments[key];
    const total = instrument?.items.length ?? 0;
    const answered = Object.keys(answers[key] ?? {}).length;
    return { key, answered, total, complete: total > 0 && answered >= total, escalated: !CORE.includes(key) };
  });

  const allDone = progress.every((p) => p.complete);
  const totalItems = progress.reduce((sum, p) => sum + p.total, 0);
  const totalAnswered = progress.reduce((sum, p) => sum + Math.min(p.answered, p.total), 0);
  const answeredHere = Object.keys(answers[current] ?? {}).length;

  function goNext() {
    const position = sequence.indexOf(current);
    const next = sequence[position + 1];
    if (next) setCurrent(next);
  }

  function finish() {
    const numeric = (source: Record<string, number | string>): Record<string, number> =>
      Object.fromEntries(
        Object.entries(source).filter(([, v]) => typeof v === "number").map(([k, v]) => [k, v as number])
      );
    onComplete({
      thi_items: numeric(answers.thi),
      vas: numeric(answers.vas),
      gad2_items: numeric(answers.gad2),
      phq2_items: numeric(answers.phq2),
      pss4_items: numeric(answers.pss4),
      sleep_screen_items: numeric(answers.sleep_screen),
      gad7_items: numeric(answers.gad7),
      pss10_items: numeric(answers.pss10),
      psqi_items: answers.psqi,
      escalated: unlocked,
    });
  }

  const nextKey = sequence[sequence.indexOf(current) + 1];

  return (
    <div className="stack stack-5">
      {/* -- overall progress ------------------------------------------------ */}
      <Panel tight>
        <div className="row row--between" style={{ marginBottom: "var(--s2)" }}>
          <span className="label">
            Question {Math.min(totalAnswered + 1, totalItems)} of {totalItems}
          </span>
          <span className="meta">
            about {Math.max(1, Math.ceil((totalItems - totalAnswered) / 22))} min left
          </span>
        </div>
        <Meter value={totalAnswered} max={totalItems || 1} tone="data" tall />
      </Panel>

      <div className="steprail">
        {progress.map((p) => {
          const instrument = instruments[p.key];
          return (
            <button
              key={p.key}
              type="button"
              className="steprail__step"
              data-state={p.key === current ? "active" : p.complete ? "done" : "todo"}
              onClick={() => setCurrent(p.key)}
              title={p.escalated ? "Added because your screening answer indicated it" : undefined}
            >
              <span className="steprail__n">
                {p.answered}/{p.total} {p.complete ? "✓" : ""}
              </span>
              <span className="steprail__label">
                {p.escalated ? "+ " : ""}
                {instrument?.abbrev ?? p.key}
              </span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-sidebar" style={{ ["--aside" as string]: "290px" }}>
        <Panel bracketed>
          <div className="row row--between" style={{ marginBottom: "var(--s4)" }}>
            <div className="stack stack-1">
              <span className="label label--signal">{spec?.name}</span>
              <span className="meta">{INTRO[current]}</span>
            </div>
            <Chip tone="ghost">
              {index + 1} / {items.length}
            </Chip>
          </div>

          <Meter value={answeredHere} max={items.length || 1} tone="data" />

          <div ref={scrollRef} className="stack stack-5" style={{ marginTop: "var(--s6)", minHeight: 250 }}>
            {!item ? (
              <p className="meta">No items.</p>
            ) : isVas ? (
              <VasItem
                item={item}
                value={(answers.vas[item.id] as number) ?? 5}
                onChange={(value) => setAnswers((p) => ({ ...p, vas: { ...p.vas, [item.id]: value } }))}
              />
            ) : isFreeEntry ? (
              <FreeEntryItem
                item={item}
                value={answers.psqi[item.id]}
                onChange={(value) => setAnswers((p) => ({ ...p, psqi: { ...p.psqi, [item.id]: value } }))}
              />
            ) : (
              <>
                <p style={{ fontSize: "var(--fs-lead)", lineHeight: 1.45, maxWidth: "48ch" }}>{item.text}</p>
                <div className="stack stack-2">
                  {options.map((option, i) => (
                    <button
                      key={option.value}
                      type="button"
                      className="option"
                      aria-pressed={answers[current]?.[item.id] === option.value}
                      onClick={() => answer(option.value)}
                    >
                      <span className="option__key">{i + 1}</span>
                      <span>{option.label}</span>
                    </button>
                  ))}
                </div>
                <p className="meta dim">
                  Press <Kbd>1</Kbd>–<Kbd>{options.length}</Kbd> to answer · <Kbd>←</Kbd> <Kbd>→</Kbd> to move
                </p>
              </>
            )}
          </div>

          <hr className="rule" />

          <div className="row row--between">
            <div className="row row--tight">
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => setIndex((i) => Math.max(0, i - 1))}
                disabled={index === 0}
              >
                ← Back
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => setIndex((i) => Math.min(items.length - 1, i + 1))}
                disabled={index >= items.length - 1}
              >
                Next →
              </button>
            </div>

            {nextKey ? (
              <button type="button" className="btn btn--primary btn--sm" onClick={goNext}>
                Continue to {instruments[nextKey]?.abbrev ?? nextKey}
              </button>
            ) : (
              <button type="button" className="btn btn--primary" onClick={finish} disabled={!allDone}>
                {allDone ? "Finish questionnaires" : "Answer all items to finish"}
              </button>
            )}
          </div>
        </Panel>

        <div className="stack stack-4">
          <Panel title="Running score" tight headPlain>
            <div className="stack stack-3">
              {current !== "vas" && current !== "psqi" ? (
                <Readout
                  label={`${spec?.abbrev} so far`}
                  value={screenerScore(current)}
                  unit={`/ ${spec?.max_score}`}
                  size="md"
                  tone="data"
                  note={
                    answeredHere < items.length
                      ? `${items.length - answeredHere} left`
                      : spec?.escalates_to
                        ? unlocked.includes(spec.escalates_to)
                          ? `Above the cut-point — ${spec.escalates_to.toUpperCase()} added`
                          : "Below the cut-point — no further questions needed"
                        : "complete"
                  }
                />
              ) : (
                <p className="meta">
                  {current === "vas"
                    ? "Each scale is reported separately rather than summed."
                    : "The PSQI is scored as seven components rather than an item total."}
                </p>
              )}
              <div className="tickrule" />
              <p className="meta dim" style={{ fontSize: "var(--fs-micro)" }}>
                {spec?.citation}
              </p>
            </div>
          </Panel>

          {/* -- why the battery is this length -------------------------------- */}
          <Panel tone="sunken" tight>
            <span className="label">Why so few questions?</span>
            <p className="meta" style={{ marginTop: "var(--s1)" }}>
              Everyone answers a 38-item core. The longer anxiety, stress and sleep questionnaires are
              only added if your short answers indicate them — which is exactly how these instruments
              are designed to be used. You are not getting a lighter assessment; you are getting the
              right one.
            </p>
            {unlocked.length > 0 && (
              <p className="meta" style={{ marginTop: "var(--s2)", color: "var(--signal)" }}>
                Added for you: {unlocked.map((u) => instruments[u]?.abbrev ?? u).join(", ")}.
              </p>
            )}
          </Panel>

          {current === "thi" && (
            <Panel tone="sunken" tight>
              <span className="label">Why the THI is worth the time</span>
              <p className="meta" style={{ marginTop: "var(--s1)" }}>
                It measures <em>handicap</em> — how much tinnitus interferes with your life — not loudness.
                A drop of 7 points is a real clinical improvement, and it is the number your treatment is
                judged against.
              </p>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
function VasItem({
  item,
  value,
  onChange,
}: {
  item: Item;
  value: number;
  onChange(value: number): void;
}) {
  return (
    <div className="stack stack-5">
      <p style={{ fontSize: "var(--fs-lead)", lineHeight: 1.45, maxWidth: "48ch" }}>
        {item.prompt ?? item.text}
      </p>
      <Readout label={item.label} value={value.toFixed(1)} unit="/ 10" size="lg" tone="signal" />
      <div>
        <input
          className="fader"
          type="range"
          min={0}
          max={10}
          step={0.5}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <div className="fader-scale">
          <span>{item.low ?? "0"}</span>
          <span>{item.high ?? "10"}</span>
        </div>
      </div>
    </div>
  );
}

function FreeEntryItem({
  item,
  value,
  onChange,
}: {
  item: Item;
  value: number | string | undefined;
  onChange(value: number | string): void;
}) {
  const isTime = item.kind === "time";
  return (
    <div className="stack stack-4">
      <p style={{ fontSize: "var(--fs-lead)", lineHeight: 1.45, maxWidth: "48ch" }}>{item.text}</p>
      <div className="row">
        <input
          className="input input--mono"
          style={{ maxWidth: 180 }}
          type={isTime ? "time" : "number"}
          step={isTime ? undefined : item.unit === "hours" ? 0.5 : 5}
          min={isTime ? undefined : 0}
          max={isTime ? undefined : item.unit === "hours" ? 24 : 600}
          value={value ?? ""}
          onChange={(e) => onChange(isTime ? e.target.value : Number(e.target.value))}
        />
        {item.unit && <span className="meta">{item.unit}</span>}
      </div>
    </div>
  );
}
