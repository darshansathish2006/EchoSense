/**
 * Counselling assistant.
 *
 * Two things distinguish this from a chat widget:
 *
 *  - **Crisis replies are rendered differently and cannot be dismissed.** When the
 *    backend flags self-harm content, the resources are pinned to the top of the
 *    screen, not left to scroll away in a bubble.
 *  - **The engine and detected intent are shown.** A patient (and a reviewer)
 *    should be able to see whether an answer came from the offline rule engine or
 *    from Claude, and what the system thought they were asking.
 */

import { useEffect, useRef, useState } from "react";
import { api, ApiError, type ChatReply } from "../api/client";
import { useSession } from "../state/session";
import { Chip, Loading, Panel, RichText, fmt, useAsync } from "../components/ui";
import {
  IconChevronRight,
  IconGlobe,
  IconInfo,
  IconPhone,
  IconShield,
  IconSpark,
} from "../components/icons";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  intent?: string;
  engine?: string;
  locale?: string;
  safety?: string | null;
  suggestions?: { label: string; intent: string; action?: string }[];
  distortions?: { key: string; name: string; correction: string }[];
  created_at?: string;
}

const STARTERS = [
  "What do my results actually mean?",
  "I cannot sleep, it is so much louder at night",
  "Will this ever get better?",
  "Help me calm down, I feel panicky",
  "Why does my therapy have a silent gap in it?",
  "Does caffeine make tinnitus worse?",
];

export default function Chat() {
  const locale = useSession((s) => s.locale);
  const setLocale = useSession((s) => s.setLocale);
  const toast = useSession((s) => s.toast);

  const meta = useAsync(() => api.chat.meta(), []);
  const history = useAsync(() => api.chat.history(60), []);

  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [crisis, setCrisis] = useState<ChatReply | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!history.data) return;
    setMessages(
      history.data.messages.map((m: any) => ({
        id: String(m.id),
        role: m.role,
        content: m.content,
        intent: m.intent,
        engine: m.engine,
        locale: m.locale,
        safety: m.safety_flag,
        created_at: m.created_at,
      }))
    );
  }, [history.data]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, busy]);

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;

    setDraft("");
    setBusy(true);
    const userMessage: Message = { id: `u-${Date.now()}`, role: "user", content: trimmed };
    setMessages((prev) => [...prev, userMessage]);

    try {
      const reply = await api.chat.send(trimmed, locale);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: reply.reply,
          intent: reply.intent,
          engine: reply.engine,
          locale: reply.locale,
          safety: reply.safety_flag,
          suggestions: reply.suggestions,
          distortions: reply.distortions,
        },
      ]);
      if (reply.safety_flag) {
        setCrisis(reply);
        toast("Your clinical team has been notified.", "crit");
      }
      if (reply.note) toast(reply.note, "info");
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          content:
            error instanceof ApiError
              ? `I could not reach the service: ${error.message}`
              : "I could not reach the service. Please try again.",
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function clearHistory() {
    try {
      await api.chat.clear();
      await history.reload();
      toast("Conversation cleared. Safety disclosures are retained in your clinical record.", "info");
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not clear history.", "crit");
    }
  }

  const languages: { code: string; name: string; native: string }[] = meta.data?.languages ?? [];

  return (
    <div className="stack stack-5">
      <header className="row row--between">
        <div className="stack stack-1">
          <span className="label label--signal">Support</span>
          <h1>Counselling assistant</h1>
          <p className="meta">
            Available any hour · {meta.data?.engine === "claude+rules" ? "Claude with deterministic safety routing" : "offline rule engine"}
          </p>
        </div>
        <div className="row row--tight">
          <select className="select" style={{ width: "auto" }} value={locale} onChange={(e) => setLocale(e.target.value)}>
            {languages.map((language) => (
              <option key={language.code} value={language.code}>
                {language.native}
              </option>
            ))}
          </select>
          {messages.length > 0 && (
            <button type="button" className="btn btn--sm btn--ghost" onClick={clearHistory}>
              Clear
            </button>
          )}
        </div>
      </header>

      {/* -- pinned crisis resources ---------------------------------------- */}
      {crisis && crisis.crisis_resources.length > 0 && (
        <Panel tone="crit" title="Please reach out to a person now" bracketed>
          <div className="stack stack-3">
            <p style={{ fontSize: "var(--fs-small)" }}>
              These lines are staffed by people who do this every day. You do not need to be in crisis to call
              one.
            </p>
            <div className="grid grid-2">
              {crisis.crisis_resources.map((resource) => (
                <div key={resource.name} className="stack stack-1">
                  <strong style={{ fontSize: "var(--fs-small)" }}>{resource.name}</strong>
                  <span className="mono" style={{ fontSize: "var(--fs-body)", color: "var(--crit-ink)", fontWeight: 700 }}>
                    {resource.contact}
                  </span>
                  <span className="meta dim">{resource.region}</span>
                </div>
              ))}
            </div>
            <p className="meta">
              Your audiology team has been alerted and a clinician will contact you. If you are in immediate
              danger, call your local emergency number.
            </p>
          </div>
        </Panel>
      )}

      <div className="grid grid-sidebar" style={{ ["--aside" as string]: "320px" }}>
        {/* -- conversation ------------------------------------------------- */}
        <Panel flush bracketed>
          <div
            style={{
              padding: "var(--s5)",
              minHeight: 420,
              maxHeight: "62vh",
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: "var(--s4)",
            }}
          >
            {history.loading && <Loading label="Loading conversation" rows={2} />}

            {!history.loading && messages.length === 0 && (
              <div className="stack stack-4" style={{ paddingBlock: "var(--s6)" }}>
                <div className="stack stack-2">
                  <span className="label label--signal">Where would you like to start?</span>
                  <p className="meta" style={{ maxWidth: "58ch" }}>
                    I know your assessment results and your therapy plan, so I can answer about your own numbers
                    rather than in generalities. I am not a doctor and I will tell you when something needs one.
                  </p>
                </div>
                <div className="stack stack-2">
                  {STARTERS.map((starter) => (
                    <button key={starter} type="button" className="option" onClick={() => send(starter)}>
                      <span>{starter}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message) => (
              <div
                key={message.id}
                className={`msg fade-in ${message.role === "user" ? "msg--user" : ""} ${message.safety ? "msg--crisis" : ""}`}
              >
                <span className="msg__avatar">{message.role === "user" ? "You" : "ES"}</span>
                <div className="stack stack-2" style={{ minWidth: 0 }}>
                  <div className="msg__body">
                    <RichText text={message.content} />
                  </div>

                  {message.role === "assistant" && (message.intent || message.engine) && (
                    <div className="row row--tight" style={{ fontSize: "var(--fs-micro)" }}>
                      {message.intent && <Chip tone="ghost">{fmt.titleCase(message.intent)}</Chip>}
                      {message.engine && <Chip tone="ghost">{message.engine}</Chip>}
                      {message.locale && message.locale !== "en" && <Chip tone="ghost">{message.locale}</Chip>}
                    </div>
                  )}

                  {message.distortions && message.distortions.length > 0 && (
                    <Panel tone="info" tight>
                      <span className="label">Thinking patterns detected</span>
                      <div className="stack stack-2" style={{ marginTop: "var(--s2)" }}>
                        {message.distortions.map((d) => (
                          <div key={d.key} className="stack stack-1">
                            <strong style={{ fontSize: "var(--fs-tiny)" }}>{d.name}</strong>
                            <p className="meta">{d.correction}</p>
                          </div>
                        ))}
                      </div>
                    </Panel>
                  )}

                  {message.suggestions && message.suggestions.length > 0 && (
                    <div className="row row--tight">
                      {message.suggestions.map((suggestion) => (
                        <button
                          key={suggestion.label}
                          type="button"
                          className="btn btn--sm btn--ghost"
                          onClick={() => send(suggestion.label)}
                        >
                          {suggestion.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {busy && (
              <div className="msg">
                <span className="msg__avatar">ES</span>
                <div className="msg__body">
                  <span className="meta">Thinking…</span>
                </div>
              </div>
            )}

            <div ref={endRef} />
          </div>

          <div style={{ borderTop: "1px solid var(--line)", padding: "var(--s4)" }}>
            <form
              className="row row--nowrap"
              onSubmit={(e) => {
                e.preventDefault();
                send(draft);
              }}
            >
              <input
                className="input"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Type in any of the supported languages…"
                disabled={busy}
                aria-label="Message"
              />
              <button type="submit" className="btn btn--primary" disabled={busy || !draft.trim()}>
                Send
              </button>
            </form>
          </div>
        </Panel>

        {/* -- context rail --------------------------------------------------- */}
        <SupportRail meta={meta.data} locale={locale} onAsk={send} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/**
 * The context column beside the conversation.
 *
 * Rebuilt around a single question: what does someone actually need within reach
 * while they are talking to this thing? Three answers, in descending order of
 * urgency, and the order on screen is the reverse — the crisis block is pinned
 * to the bottom of the column where the eye lands last but the hand reaches
 * first, and it is the only element with a coloured fill, so it is impossible to
 * mistake for the surrounding cards.
 *
 * The previous version buried the crisis numbers inside a collapsed disclosure
 * and rendered them as unlinked text. On a phone that is a number you have to
 * memorise and retype while distressed. They are now `tel:` links, always
 * visible, and grouped by region.
 */
/**
 * Turn a crisis-resource contact string into something clickable, or nothing.
 *
 * The list is not uniformly phone numbers: one entry carries two numbers
 * ("14416 or 1-800-891-4416"), one is a website, and one is the instruction
 * "Your national emergency number". Stripping non-digits from all of them would
 * produce a `tel:` link that dials a concatenation of two numbers — worse than
 * no link at all on the one screen where a wrong number really matters.
 */
function contactLink(contact: string): { href: string; external: boolean } | null {
  if (/^[\w.-]+\.[a-z]{2,}$/i.test(contact.trim())) {
    return { href: `https://${contact.trim()}`, external: true };
  }
  // Take the first listed number only.
  const first = contact.split(/\s+or\s+|[,;/]/i)[0].trim();
  const dialable = first.replace(/[^\d+]/g, "");
  // Short codes like 988 and 116 123 are real; anything shorter is prose.
  return dialable.replace(/\D/g, "").length >= 3 ? { href: `tel:${dialable}`, external: false } : null;
}

function SupportRail({
  meta,
  locale,
  onAsk,
}: {
  meta: any;
  locale: string;
  onAsk(text: string): void;
}) {
  const topics: { key: string; title: string; summary: string }[] = meta?.education_topics ?? [];
  const crisis: { region: string; name: string; contact: string }[] = meta?.crisis_resources ?? [];
  const languages: { code: string; native: string }[] = meta?.languages ?? [];
  const activeLanguage = languages.find((l) => l.code === locale);

  return (
    <aside className="stack stack-4" aria-label="Support information">
      {/* -- what this is ------------------------------------------------- */}
      <Panel tight>
        <div className="row row--tight row--top row--nowrap">
          <span className="iconbadge iconbadge--sm">
            <IconInfo size={16} />
          </span>
          <div className="stack stack-1" style={{ minWidth: 0 }}>
            <span className="label">What this is</span>
            <p className="meta">
              {meta?.disclaimer ??
                "Education and support. It does not diagnose or prescribe, and it does not replace your audiologist."}
            </p>
          </div>
        </div>

        <hr className="rule rule--tight" />

        <div className="stack stack-2">
          <div className="row row--between row--nowrap">
            <span className="row row--tight row--nowrap meta">
              <IconGlobe size={14} />
              Replying in
            </span>
            <Chip tone="ghost">{activeLanguage?.native ?? locale}</Chip>
          </div>
          <div className="row row--between row--nowrap">
            <span className="row row--tight row--nowrap meta">
              <IconShield size={14} />
              Safety routing
            </span>
            <Chip tone="ok" dot>
              rules first
            </Chip>
          </div>
          <p className="meta dim" style={{ fontSize: "var(--fs-micro)" }}>
            Crisis and red-flag detection runs <strong>before</strong> any language model is consulted, so an
            urgent disclosure always produces the same correct response and always raises a clinician alert.
          </p>
        </div>
      </Panel>

      {/* -- topics -------------------------------------------------------- */}
      {topics.length > 0 && (
        <Panel tight>
          <div className="row row--tight row--nowrap" style={{ marginBottom: "var(--s3)" }}>
            <IconSpark size={15} style={{ color: "var(--signal-ink)", flex: "none" }} />
            <span className="label">Things I can explain</span>
          </div>
          <div className="stack stack-2">
            {topics.map((topic) => (
              <button key={topic.key} type="button" className="topic" onClick={() => onAsk(topic.title)}>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span className="topic__title">{topic.title}</span>
                  <span className="topic__sub">{topic.summary}</span>
                </span>
                <IconChevronRight size={15} className="topic__go" />
              </button>
            ))}
          </div>
        </Panel>
      )}

      {/* -- crisis lines: always visible, always dialable ------------------- */}
      {crisis.length > 0 && (
        <Panel tone="crit" tight>
          <div className="row row--tight row--nowrap" style={{ marginBottom: "var(--s2)" }}>
            <span className="iconbadge iconbadge--sm iconbadge--crit">
              <IconPhone size={15} />
            </span>
            <div style={{ minWidth: 0 }}>
              <span className="label" style={{ color: "var(--crit-ink)" }}>
                If you need someone now
              </span>
              <span className="meta" style={{ display: "block" }}>
                Free, confidential, any hour.
              </span>
            </div>
          </div>

          <div>
            {crisis.map((resource) => {
              const link = contactLink(resource.contact);
              return (
                <div key={`${resource.name}-${resource.contact}`} className="crisis-line">
                  <span style={{ minWidth: 0 }}>
                    <span className="crisis-line__name">{resource.name}</span>
                    <span className="crisis-line__region">{resource.region}</span>
                  </span>
                  {link ? (
                    <a
                      className="crisis-line__num"
                      href={link.href}
                      target={link.external ? "_blank" : undefined}
                      rel={link.external ? "noreferrer" : undefined}
                      aria-label={
                        link.external
                          ? `Open ${resource.name}`
                          : `Call ${resource.name} on ${resource.contact}`
                      }
                    >
                      {resource.contact}
                    </a>
                  ) : (
                    <span className="crisis-line__num">{resource.contact}</span>
                  )}
                </div>
              );
            })}
          </div>

          <p className="meta" style={{ marginTop: "var(--s3)" }}>
            In immediate danger, call your local emergency number.
          </p>
        </Panel>
      )}
    </aside>
  );
}
