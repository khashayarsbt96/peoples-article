"use client";

import { useEffect, useRef, useState } from "react";
import type { FactCheckReport } from "@/lib/factcheck/types";
import type { Dictionary } from "@/lib/i18n/en";
import { pilotCountries, type Locale } from "@/lib/i18n/config";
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
// Holds unsent work (the account, and the draft with the writer's edits)
// while the writer signs in or leaves the page. sessionStorage is per-tab and
// is cleared when the tab closes; we also delete it as soon as it is restored.
const PENDING_KEY = "pa_pending_account";

interface Pending {
  text: string;
  country: string;
  place: string;
  date: string;
  placeConfirmed: boolean;
  draft: Draft | null;
  title: string;
  body: string;
  newNumbers: string[];
  isDemoDraft: boolean;
}

/**
 * The writing flow on the home page: the writer types into the wide box, the
 * assistant proposes a draft, and the writer edits and approves. Nothing is
 * saved until the writer presses approve (or keeps the original).
 * dir="auto" lets each text follow its own script direction, so a Persian
 * account typed on the English interface still reads right to left.
 */
export default function WriteChat({
  lang,
  t,
  demoNotice,
  demoCheck,
  checkT,
  signedIn,
}: {
  lang: Locale;
  t: T;
  demoNotice: string;
  /** Demo link only: run the fact check after saving and show the full result. */
  demoCheck: boolean;
  checkT: Dictionary["check"];
  signedIn: boolean;
}) {
  const [text, setText] = useState("");
  const [country, setCountry] = useState("");
  const [place, setPlace] = useState("");
  const [date, setDate] = useState("");
  const [placeConfirmed, setPlaceConfirmed] = useState(false);
  const [expanded, setExpanded] = useState(false);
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

  // Latest unsent work, kept in a ref so it can be stashed when the page
  // goes away (header Sign in link, language switch, another page, reload).
  const pendingRef = useRef<Pending | null>(null);
  pendingRef.current =
    phase === "saved" || !text.trim()
      ? null
      : { text, country, place, date, placeConfirmed, draft, title, body, newNumbers, isDemoDraft };

  function stash() {
    if (pendingRef.current) sessionStorage.setItem(PENDING_KEY, JSON.stringify(pendingRef.current));
    else sessionStorage.removeItem(PENDING_KEY);
  }

  useEffect(() => {
    // Bring back work from before sign-in or from an earlier visit in this tab.
    const saved = sessionStorage.getItem(PENDING_KEY);
    if (saved) {
      sessionStorage.removeItem(PENDING_KEY);
      try {
        const p = JSON.parse(saved) as Partial<Pending>;
        setText(p.text ?? "");
        setCountry(pilotCountries.find((c) => c === p.country) ?? "");
        setPlace(p.place ?? "");
        setDate(p.date ?? "");
        setPlaceConfirmed(Boolean(p.placeConfirmed));
        setExpanded(true);
        // Work kept from before the form asked about the place goes back to the
        // form, where the writer can confirm it. Their text is still there.
        if (p.draft && p.placeConfirmed) {
          setDraft(p.draft);
          setTitle(p.title ?? p.draft.title);
          setBody(p.body ?? p.draft.body);
          setNewNumbers(p.newNumbers ?? []);
          setIsDemoDraft(Boolean(p.isDemoDraft));
          setPhase("review");
        }
      } catch {
        /* ignore */
      }
    }
    // Leaving through a link (client navigation) unmounts this component;
    // a reload or a full navigation fires pagehide instead.
    window.addEventListener("pagehide", stash);
    return () => {
      window.removeEventListener("pagehide", stash);
      stash();
    };
  }, []);

  function goSignIn() {
    stash();
    window.location.href = `/${lang}/login`;
  }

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
    if (!signedIn) return goSignIn();
    setError(null);
    setPhase("polishing");
    try {
      const res = await fetch("/api/polish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: trimmed, locale: lang, approxPlace: place, eventDate: date, placeConfirmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) return goSignIn();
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
          placeConfirmed,
          approvedTitle: useOriginal ? "" : title,
          approvedText: useOriginal ? text.trim() : body,
          polishedByAi: !useOriginal,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) return goSignIn();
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
        body: JSON.stringify({ text: text.trim(), approxPlace: place, eventDate: date, placeConfirmed, accountId }),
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
    setPlaceConfirmed(false);
    setDraft(null);
    setNewNumbers([]);
    setError(null);
    setExpanded(false);
    setPhase("compose");
  }

  const busy = phase === "polishing" || phase === "saving";
  const open = expanded || text.length > 0;

  return (
    <div className="writer" aria-live="polite">
      {phase === "compose" || phase === "polishing" ? (
        <form className="composer" onSubmit={polish}>
          <textarea
            className="account-input"
            dir={text ? "auto" : undefined}
            rows={open ? 8 : 1}
            placeholder={t.placeholder}
            aria-label={t.placeholder}
            value={text}
            onFocus={() => setExpanded(true)}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX}
            disabled={busy}
            required
          />
          {open && (
            <div className="composer-extra">
              <div className="grid">
                <label className="field">
                  <span>{t.countryLabel}</span>
                  <select value={country} onChange={(e) => setCountry(e.target.value)} disabled={busy}>
                    <option value="">{t.countryNone}</option>
                    {pilotCountries.map((c) => (
                      <option key={c} value={c}>
                        {t.countries[c]}
                      </option>
                    ))}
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
              <div className="place-check">
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={placeConfirmed}
                    onChange={(e) => setPlaceConfirmed(e.target.checked)}
                    disabled={busy}
                    aria-describedby="place-list"
                    required
                  />
                  <span>{t.place.confirm}</span>
                </label>
                <p id="place-list" className="muted small">
                  {t.place.list}
                </p>
              </div>
              <p className="muted small">{t.responsibility}</p>
              <div className="row">
                <button type="submit" className="button" disabled={busy}>
                  {phase === "polishing" ? t.polishing : t.polish}
                </button>
                {!signedIn && <span className="muted small">{t.signInNote}</span>}
              </div>
            </div>
          )}
        </form>
      ) : (
        <div className="panel original" dir="auto">
          {text}
        </div>
      )}

      {draft && (phase === "review" || phase === "saving") && (
        <div className="panel draft">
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
        <div className="panel">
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
        <div className="panel demo-check">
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
          {t.errors[error]}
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
