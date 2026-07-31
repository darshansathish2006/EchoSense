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
import { Chip, Disclosure, Loading, Panel, RichText, fmt, useAsync } from "../components/ui";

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
                  <span className="mono" style={{ fontSize: "var(--fs-body)", color: "var(--crit)", fontWeight: 700 }}>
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

      <div className="grid grid-sidebar" style={{ ["--aside" as string]: "300px" }}>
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

        {/* -- context ------------------------------------------------------- */}
        <div className="stack stack-4">
          <Panel tone="sunken" tight>
            <span className="label">What this is</span>
            <p className="meta" style={{ marginTop: "var(--s1)" }}>
              {meta.data?.disclaimer ??
                "Education and support. It does not diagnose or prescribe, and it does not replace your audiologist."}
            </p>
          </Panel>

          <Panel title="How safety works" tight headPlain>
            <p className="meta">
              Crisis and red-flag detection runs <strong>before</strong> any language model is consulted, using
              deterministic rules. That means an urgent disclosure always produces the same correct response and
              always raises a clinician alert — it is never left to a model's judgement.
            </p>
          </Panel>

          {meta.data?.education_topics && (
            <Panel title="Topics I can explain" tight headPlain>
              <div className="stack stack-2">
                {meta.data.education_topics.map((topic: any) => (
                  <button
                    key={topic.key}
                    type="button"
                    className="option"
                    onClick={() => send(topic.title)}
                    style={{ padding: "var(--s2) var(--s3)" }}
                  >
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: "block", fontWeight: 600, fontSize: "var(--fs-tiny)" }}>
                        {topic.title}
                      </span>
                      <span className="meta" style={{ display: "block" }}>
                        {topic.summary}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </Panel>
          )}

          <Disclosure summary="Crisis lines">
            <div className="stack stack-2">
              {(meta.data?.crisis_resources ?? []).map((resource: any) => (
                <div key={resource.name} className="row row--between">
                  <span className="meta">{resource.name}</span>
                  <span className="mono" style={{ fontSize: "var(--fs-tiny)", fontWeight: 600 }}>
                    {resource.contact}
                  </span>
                </div>
              ))}
            </div>
          </Disclosure>
        </div>
      </div>
    </div>
  );
}
