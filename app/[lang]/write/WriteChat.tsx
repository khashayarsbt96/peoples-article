"use client";

import { useEffect, useRef, useState } from "react";
import type { FactCheckReport } from "@/lib/factcheck/types";
import type { Dictionary } from "@/lib/i18n/en";
import type { Locale } from "@/lib/i18n/config";
import FactCheckView, { fill } from "../FactCheckView";

type T = Dictionary["write"];
type ErrorKey = keyof T["errors"];
type Phase = "compose" | "polishing" | "review" | "saving" | "saved";
type CheckErrorKey = keyof T["demoCheck"]["errors"];
type DemoCheck =
  | { state: "idle" }
  | { state: "running"; startedAt: number }
  | { state: "done"; report: FactCheckReport }
  | { state: "error"; code: CheckErrorKey };

interface Draft {
  title: string;
  body: string;
  unclear_points: string[];
}

const MIN = 40;
const MAX = 10_000;

/**
 * The writing flow, shown as a conversation: the assistant asks, the writer
 * answers, the assistant proposes a draft, and the writer edits and approves.
 * Nothing is saved until the writer presses approve (or keeps the original).
 * <textarea dir="auto"> lets each text follow its own script direction, so a
 * Persian account typed on the English interface still reads right to left.
 */
export default function WriteChat({
  lang,
  t,
  demoNotice,
  demoCheck,
  checkT,
}: {
  lang: Locale;
  t: T;
  demoNotice: string;
  /** Demo link only: run the fact check after saving and show the full result. */
  demoCheck: boolean;
  checkT: Dictionary["check"];
}) {
  const [text, setText] = useState("");
  const [country, setCountry] = useState("");
  const [place, setPlace] = useState("");
  const [date, setDate] = useState("");
  const [phase, setPhase] = useState<Phase>("compose");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [newNumbers, setNewNumbers] = useState<string[]>([]);
  const [isDemoDraft, setIsDemoDraft] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [lengthHint, setLengthHint] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [check, setCheck] = useState<DemoCheck>({ state: "idle" });
  const [seconds, setSeconds] = useState(0);
  // Ignore a check that finishes after the writer has started over.
  const checkRun = useRef(0);

  useEffect(() => {
    if (check.state !== "running") return;
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - check.startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [check]);

  function errorFrom(status: number, code?: string): ErrorKey {
    if (status === 401) return "unauthorized";
    if (code && code in t.errors) return code as ErrorKey;
    return "generic";
  }

  async function polish(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (trimmed.length < MIN) return setLengthHint(t.tooShort);
    if (trimmed.length > MAX) return setLengthHint(t.tooLong);
    setLengthHint(null);
    setError(null);
    setPhase("polishing");
    try {
      const res = await fetch("/api/polish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: trimmed, locale: lang, approxPlace: place, eventDate: date }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(errorFrom(res.status, data.error));
        setPhase("compose");
        return;
      }
      setDraft(data.draft);
      setTitle(data.draft.title);
      setBody(data.draft.body);
      setNewNumbers(data.newNumbers ?? []);
      setIsDemoDraft(Boolean(data.demo));
      setPhase("review");
    } catch {
      setError("generic");
      setPhase("compose");
    }
  }

  async function save(useOriginal: boolean) {
    setError(null);
    setPhase("saving");
    try {
      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: text.trim(),
          locale: lang,
          country,
          approxPlace: place,
          eventDate: date,
          approvedTitle: useOriginal ? "" : title,
          approvedText: useOriginal ? text.trim() : body,
          polishedByAi: !useOriginal,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(errorFrom(res.status, data.error));
        setPhase(draft ? "review" : "compose");
        return;
      }
      setPhase("saved");
      setSavedId(typeof data.id === "string" ? data.id : null);
      if (demoCheck) void runCheck(typeof data.id === "string" ? data.id : null);
    } catch {
      setError("generic");
      setPhase(draft ? "review" : "compose");
    }
  }

  async function runCheck(accountId: string | null) {
    const run = ++checkRun.current;
    setSeconds(0);
    setCheck({ state: "running", startedAt: Date.now() });
    let next: DemoCheck;
    try {
      const res = await fetch("/api/factcheck/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: text.trim(), approxPlace: place, eventDate: date, accountId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.report) next = { state: "done", report: data.report };
      else {
        const code = data.error && data.error in t.demoCheck.errors ? (data.error as CheckErrorKey) : "generic";
        next = { state: "error", code };
      }
    } catch {
      next = { state: "error", code: "generic" };
    }
    if (run === checkRun.current) setCheck(next);
  }

  function reset() {
    checkRun.current += 1;
    setCheck({ state: "idle" });
    setSavedId(null);
    setText("");
    setPlace("");
    setDate("");
    setCountry("");
    setDraft(null);
    setNewNumbers([]);
    setError(null);
    setPhase("compose");
  }

  const busy = phase === "polishing" || phase === "saving";

  return (
    <div className="chat" aria-live="polite">
      <div className="bubble bot">{t.botWelcome}</div>

      {phase === "compose" || phase === "polishing" ? (
        <form className="bubble user composer stack" onSubmit={polish}>
          <textarea
            dir={text ? "auto" : undefined}
            rows={10}
            placeholder={t.placeholder}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX}
            disabled={busy}
            required
          />
          <div className="grid">
            <label className="field">
              <span>{t.countryLabel}</span>
              <select value={country} onChange={(e) => setCountry(e.target.value)} disabled={busy}>
                <option value="">{t.countryNone}</option>
                <option value="IL">{t.countries.IL}</option>
                <option value="IR">{t.countries.IR}</option>
              </select>
            </label>
            <label className="field">
              <span>{t.placeLabel}</span>
              <input dir="auto" value={place} maxLength={120} onChange={(e) => setPlace(e.target.value)} disabled={busy} />
            </label>
            <label className="field">
              <span>{t.dateLabel}</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={busy} />
            </label>
          </div>
          {lengthHint && <p className="error">{lengthHint}</p>}
          <div className="row">
            <button type="submit" className="button" disabled={busy}>
              {phase === "polishing" ? t.polishing : t.polish}
            </button>
          </div>
        </form>
      ) : (
        <div className="bubble user original" dir="auto">
          {text}
        </div>
      )}

      {draft && (phase === "review" || phase === "saving") && (
        <div className="bubble bot stack">
          {isDemoDraft ? <p className="warning">{demoNotice}</p> : <p>{t.draftIntro}</p>}
          <label className="field">
            <span>{t.draftTitleLabel}</span>
            <input dir="auto" value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
          </label>
          <label className="field">
            <span>{t.draftBodyLabel}</span>
            <textarea dir="auto" rows={12} value={body} onChange={(e) => setBody(e.target.value)} disabled={busy} />
          </label>
          {newNumbers.length > 0 && (
            <div className="warning" role="note">
              <strong>{t.factWarningTitle}</strong> <span dir="ltr">{newNumbers.join(", ")}</span>
            </div>
          )}
          {draft.unclear_points.length > 0 && (
            <div className="note">
              <strong>{t.unclearTitle}</strong>
              <ul>
                {draft.unclear_points.map((q, i) => (
                  <li key={i} dir="auto">
                    {q}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="row">
            <button type="button" className="button" disabled={busy || !body.trim()} onClick={() => save(false)}>
              {phase === "saving" ? t.saving : t.approve}
            </button>
            <button type="button" className="button secondary" disabled={busy} onClick={() => save(true)}>
              {t.keepOriginal}
            </button>
            <button type="button" className="link-button" disabled={busy} onClick={reset}>
              {t.startOver}
            </button>
          </div>
        </div>
      )}

      {phase === "saved" && (
        <div className="bubble bot stack">
          <p>{t.saved}</p>
          <div className="row">
            <button type="button" className="button" onClick={reset}>
              {t.writeAnother}
            </button>
            <a href={`/${lang}/accounts`}>{t.seeAccounts}</a>
          </div>
        </div>
      )}

      {phase === "saved" && check.state !== "idle" && (
        <div className="bubble bot stack demo-check">
          <h2>{checkT.title}</h2>
          <p className="warning">{t.demoCheck.note}</p>
          {check.state === "running" && (
            <p role="status">
              {t.demoCheck.running} <span className="muted">({fill(t.demoCheck.elapsed, { seconds })})</span>
            </p>
          )}
          {check.state === "done" && <FactCheckView report={check.report} t={checkT} lang={lang} />}
          {check.state === "error" && (
            <>
              <p role="alert" className="error">
                {t.demoCheck.errors[check.code]}
              </p>
              {check.code !== "not_configured" && check.code !== "rate_limited" && (
                <div className="row">
                  <button type="button" className="button secondary" onClick={() => runCheck(savedId)}>
                    {t.demoCheck.retry}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="error">
          {t.errors[error]}{" "}
          {error === "unauthorized" && <a href={`/${lang}/login`}>→</a>}
        </p>
      )}
      {(error === "refused" || error === "not_configured") && phase === "compose" && (
        <div className="row">
          <button type="button" className="button secondary" onClick={() => save(true)}>
            {t.keepOriginal}
          </button>
        </div>
      )}
    </div>
  );
}
