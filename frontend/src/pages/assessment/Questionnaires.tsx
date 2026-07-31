/**
 * Validated questionnaire runner, stepped.
 *
 * Everyone completes a **core battery of 18 items**: THI-5, four VAS scales,
 * GAD-2, PHQ-2, PSS-4 and one sleep-interference item. The long forms (GAD-7,
 * PSS-10, PSQI) are *offered* when their screener is positive.
 *
 * Two things about the long forms are deliberate:
 *
 *  - **They only ask what the screener has not.** The GAD-2 is literally the
 *    first two GAD-7 items and the PSS-4 is four of the PSS-10 items, so the
 *    escalations add 5 and 6 questions rather than re-asking 7 and 10. Putting
 *    the identical question to a patient twice in one sitting is the fastest way
 *    to teach them the instrument is not being read.
 *  - **They can be deferred.** A recommended long form the patient declines is
 *    recorded on the assessment as recommended-and-deferred, so the clinician
 *    sees an outstanding recommendation rather than a silent absence. Nothing is
 *    extrapolated to fill the gap: the long-form score simply stays null and the
 *    models handle that natively.
 *
 * Item banks and cut-points come from `/api/assessments/instruments`, so the
 * questionnaire shown and the algorithm that scores it can never drift apart.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Chip, Kbd, Loading, Meter, Panel, Readout, useHotkey } from "../../components/ui";
import { IconCheck, IconInfo } from "../../components/icons";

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
  /** Set on a long form whose screener already asked some of its items. */
  screener_key?: string;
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
  /** Long forms the patient chose to complete. */
  escalated: string[];
  /** Long forms indicated by a positive screen but deferred by the patient. */
  deferred: string[];
}

/** The battery every patient completes. */
const CORE: string[] = ["vas", "thi", "sleep_screen", "gad2", "phq2", "pss4"];

/** screener -> the long form it unlocks, and why it is worth the extra minutes. */
const ESCALATION: Record<string, { to: string; label: string; why: string }> = {
  gad2: {
    to: "gad7",
    label: "anxiety",
    why: "Your two anxiety answers were above the level where the full questionnaire is recommended. It grades how severe this is, which decides whether psychological support is offered alongside sound therapy.",
  },
  pss4: {
    to: "pss10",
    label: "stress",
    why: "Your stress answers were above the recommended threshold. Stress is one of the strongest amplifiers of tinnitus annoyance, and grading it properly changes how much of your programme is relaxation work.",
  },
  sleep_screen: {
    to: "psqi",
    label: "sleep",
    why: "Tinnitus is disrupting your sleep at least once or twice a week. Sleep is usually the highest-yield thing to fix in tinnitus care, and this is the questionnaire that identifies which part of it to target.",
  },
};

const INTRO: Record<string, string> = {
  vas: "Four quick sliders about how your tinnitus is right now.",
  thi: "Five questions about how tinnitus affects your sleep, concentration, mood, anxiety and daily life. This is the score your clinician tracks over time — it is the one that responds to treatment.",
  sleep_screen: "One question about sleep.",
  gad2: "Two questions about how you have felt over the last two weeks.",
  phq2: "Two more, over the same two weeks.",
  pss4: "Four questions about the last month.",
  gad7: "Five more questions to grade this properly. Your first two answers already count towards the score.",
  pss10: "Six more questions to grade this properly. Your earlier four answers already count towards the score.",
  psqi: "A fuller look at your sleep over the last month.",
};

const PSQI_FREE_FIELDS = new Set([
  "psqi_bedtime", "psqi_waketime", "psqi_latency_min", "psqi_sleep_hours",
]);

/**
 * Reverse-scored items per instrument.
 *
 * The PSS is scored with four items inverted, so a raw sum is not the score.
 * The running-score readout has to apply them or it shows the patient a number
 * that disagrees with the one on their report.
 */
const PSS_REVERSE: Record<string, Set<string>> = {
  pss4: new Set(["pss4", "pss5"]),
  pss10: new Set(["pss4", "pss5", "pss7", "pss8"]),
};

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
  /** Long forms the patient has opted into, and ones they have waved off. */
  const [accepted, setAccepted] = useState<Set<string>>(new Set(initial?.escalated ?? []));
  const [declined, setDeclined] = useState<Set<string>>(new Set(initial?.deferred ?? []));
  const scrollRef = useRef<HTMLDivElement>(null);

  /* -- which items each instrument actually administers --------------------- */
  /**
   * A long form drops the items its screener already covered. This is the whole
   * reason the battery's worst case fell from 73 questions to 66 without losing
   * a single scored response — the screener answers merge into the same item
   * bank server-side, so the full-length score is still computed.
   */
  const itemsFor = useMemo(() => {
    const cache = new Map<string, Item[]>();
    return (key: string): Item[] => {
      if (cache.has(key)) return cache.get(key)!;
      const spec = instruments?.[key];
      let items = spec?.items ?? [];
      const screener = spec?.screener_key ? instruments?.[spec.screener_key] : null;
      if (screener) {
        const covered = new Set(screener.items.map((i) => i.id));
        items = items.filter((i) => !covered.has(i.id));
      }
      cache.set(key, items);
      return items;
    };
  }, [instruments]);

  /* -- scoring -------------------------------------------------------------- */
  const rawSum = (key: string): number =>
    Object.entries(answers[key] ?? {}).reduce<number>((sum, [id, v]) => {
      if (typeof v !== "number") return sum;
      return sum + (PSS_REVERSE[key]?.has(id) ? 4 - v : v);
    }, 0);

  /**
   * What a long form currently scores, including the screener items the patient
   * answered earlier — otherwise the readout would show 6/21 on a completed
   * GAD-7 because only the five incremental items live in its own bucket.
   */
  const runningScore = (key: string): number => {
    const spec = instruments?.[key];
    if (!spec?.screener_key) return rawSum(key);
    const reverse = PSS_REVERSE[key];
    const screenerContribution = Object.entries(answers[spec.screener_key] ?? {}).reduce<number>(
      (sum, [id, v]) => (typeof v === "number" ? sum + (reverse?.has(id) ? 4 - v : v) : sum),
      0
    );
    return rawSum(key) + screenerContribution;
  };

  /* -- which long forms this patient's screeners indicate ------------------- */
  const offers = useMemo(() => {
    const list: { screener: string; to: string; label: string; why: string; score: number; cutoff: number }[] = [];
    for (const [screener, rule] of Object.entries(ESCALATION)) {
      const spec = instruments?.[screener];
      if (!spec) continue;
      const answered = Object.keys(answers[screener] ?? {}).length;
      if (answered < spec.items.length) continue;
      const score = rawSum(screener);
      const cutoff = spec.cutoff ?? 3;
      if (score >= cutoff) list.push({ screener, ...rule, score, cutoff });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, instruments]);

  const unlocked = useMemo(
    () => offers.filter((o) => accepted.has(o.to)).map((o) => o.to),
    [offers, accepted]
  );
  const pendingOffers = useMemo(
    () => offers.filter((o) => !accepted.has(o.to) && !declined.has(o.to)),
    [offers, accepted, declined]
  );
  const sequence = useMemo(() => [...CORE, ...unlocked], [unlocked]);

  const spec = instruments?.[current];
  const items = useMemo(() => itemsFor(current), [itemsFor, current]);
  const item = items[index];

  useEffect(() => {
    setIndex(0);
    scrollRef.current?.scrollTo({ top: 0 });
  }, [current]);

  // A long form the patient is answering can stop being indicated if they go
  // back and change the screener answer. Leaving them stranded on a step that no
  // longer exists in the sequence would be a dead end.
  useEffect(() => {
    if (!sequence.includes(current)) setCurrent(CORE[0]);
  }, [sequence, current]);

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

  function acceptOffer(to: string) {
    setAccepted((prev) => new Set(prev).add(to));
    setDeclined((prev) => {
      const next = new Set(prev);
      next.delete(to);
      return next;
    });
    setCurrent(to);
  }

  function declineOffer(to: string) {
    setDeclined((prev) => new Set(prev).add(to));
    setAccepted((prev) => {
      const next = new Set(prev);
      next.delete(to);
      return next;
    });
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
    const total = itemsFor(key).length;
    const answered = Object.keys(answers[key] ?? {}).length;
    return { key, answered, total, complete: total > 0 && answered >= total, escalated: !CORE.includes(key) };
  });

  const coreProgress = progress.filter((p) => !p.escalated);
  const coreDone = coreProgress.every((p) => p.complete);
  const allDone = progress.every((p) => p.complete);
  const totalItems = progress.reduce((sum, p) => sum + p.total, 0);
  const totalAnswered = progress.reduce((sum, p) => sum + Math.min(p.answered, p.total), 0);
  const answeredHere = Object.keys(answers[current] ?? {}).length;
  const optionalRemaining = pendingOffers.reduce((sum, o) => sum + itemsFor(o.to).length, 0);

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
      // Only the incremental items. The server merges these onto the screener
      // answers already stored in the same item bank, so the long form is scored
      // over its full published item set.
      gad7_items: numeric(answers.gad7),
      pss10_items: numeric(answers.pss10),
      psqi_items: answers.psqi,
      escalated: unlocked,
      deferred: offers.filter((o) => declined.has(o.to)).map((o) => o.to),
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
            {optionalRemaining > 0 ? ` · ${optionalRemaining} optional` : ""}
          </span>
        </div>
        <Meter value={totalAnswered} max={totalItems || 1} tone="data" tall />
      </Panel>

      {/* -- optional long forms, offered rather than imposed ----------------- */}
      {coreDone && pendingOffers.length > 0 && (
        <Panel tone="info" title="Recommended for you, but your choice" bracketed>
          <div className="stack stack-4">
            <p style={{ fontSize: "var(--fs-small)", maxWidth: "68ch" }}>
              You have finished everything that is required. Based on your answers, {pendingOffers.length}{" "}
              {pendingOffers.length === 1 ? "further questionnaire is" : "further questionnaires are"} indicated.
              You can answer {pendingOffers.length === 1 ? "it" : "them"} now, or skip and your clinician will see
              {pendingOffers.length === 1 ? " it" : " them"} flagged as outstanding.
            </p>

            <div className="grid grid-auto" style={{ ["--min" as string]: "290px" }}>
              {pendingOffers.map((offer) => {
                const count = itemsFor(offer.to).length;
                return (
                  <Panel key={offer.to} tone="sunken" tight>
                    <div className="stack stack-3">
                      <div className="row row--between row--top">
                        <div className="stack stack-1" style={{ minWidth: 0 }}>
                          <span className="label label--signal">{offer.label}</span>
                          <strong style={{ fontSize: "var(--fs-small)" }}>
                            {instruments[offer.to]?.name ?? offer.to}
                          </strong>
                        </div>
                        <Chip tone="ghost">
                          {count} {count === 1 ? "question" : "questions"}
                        </Chip>
                      </div>
                      <p className="meta">{offer.why}</p>
                      <p className="meta dim" style={{ fontSize: "var(--fs-micro)" }}>
                        Your {instruments[offer.screener]?.abbrev ?? offer.screener} score was {offer.score},
                        and the threshold for this is {offer.cutoff}.
                      </p>
                      <div className="row row--tight">
                        <button
                          type="button"
                          className="btn btn--sm btn--primary"
                          onClick={() => acceptOffer(offer.to)}
                        >
                          Answer these
                        </button>
                        <button
                          type="button"
                          className="btn btn--sm btn--ghost"
                          onClick={() => declineOffer(offer.to)}
                        >
                          Not now
                        </button>
                      </div>
                    </div>
                  </Panel>
                );
              })}
            </div>
          </div>
        </Panel>
      )}

      {declined.size > 0 && (
        <Panel tone="warn" tight>
          <div className="row row--tight row--top row--nowrap">
            <IconInfo size={16} style={{ color: "var(--warn-ink)", flex: "none", marginTop: 2 }} />
            <div style={{ minWidth: 0 }}>
              <p className="meta">
                Skipped for now:{" "}
                <strong>
                  {[...declined].map((key) => instruments[key]?.abbrev ?? key).join(", ")}
                </strong>
                . These stay on your record as recommended, and you can add them at any time.
              </p>
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                style={{ marginTop: "var(--s2)" }}
                onClick={() => setDeclined(new Set())}
              >
                Change my mind
              </button>
            </div>
          </div>
        </Panel>
      )}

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
                {p.answered}/{p.total} {p.complete && <IconCheck size={11} />}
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
              {Math.min(index + 1, items.length)} / {items.length}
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
                  value={runningScore(current)}
                  unit={`/ ${spec?.max_score}`}
                  size="md"
                  tone="data"
                  note={
                    answeredHere < items.length
                      ? `${items.length - answeredHere} left`
                      : spec?.escalates_to
                        ? accepted.has(spec.escalates_to)
                          ? `Above the cut-point — ${spec.escalates_to.toUpperCase()} added`
                          : declined.has(spec.escalates_to)
                            ? `Above the cut-point — ${spec.escalates_to.toUpperCase()} deferred`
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
              Everyone answers an 18-item core. Longer anxiety, stress and sleep questionnaires are only
              offered if your short answers indicate them — which is exactly how these instruments are
              designed to be used — and when they are, they only ask what has not already been asked.
              You are not getting a lighter assessment; you are getting a shorter one that still covers
              every domain that changes your treatment.
            </p>
            {unlocked.length > 0 && (
              <p className="row row--tight meta" style={{ marginTop: "var(--s2)", color: "var(--ok-ink)" }}>
                <IconCheck size={13} />
                Added: {unlocked.map((u) => instruments[u]?.abbrev ?? u).join(", ")}.
              </p>
            )}
          </Panel>

          {current === "thi" && (
            <Panel tone="sunken" tight>
              <span className="label">What these five questions measure</span>
              <p className="meta" style={{ marginTop: "var(--s1)" }}>
                <em>Handicap</em> — how much tinnitus interferes with your life — not loudness. Five items,
                one each for sleep, concentration, anxiety, daily activities and mood, drawn from the
                Tinnitus Handicap Inventory and scored onto its 0–100 scale so your score stays comparable
                with any you had before.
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
