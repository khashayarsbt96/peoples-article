"use client";

import { useState } from "react";
import type { Dictionary } from "@/lib/i18n/en";
import { toWesternDigits } from "@/lib/digits";

type T = Dictionary["login"];
type ErrorKey = keyof T["errors"];

export default function LoginForm({ lang, t }: { lang: string; t: T }) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);

  async function post(url: string, body: object): Promise<ErrorKey | null> {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, locale: lang }),
      });
      if (res.ok) return null;
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      return data.error && data.error in t.errors ? (data.error as ErrorKey) : "generic";
    } catch {
      return "generic";
    }
  }

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const err = await post("/api/auth/start", { phone });
    setBusy(false);
    if (err) setError(err);
    else setStep("code");
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const err = await post("/api/auth/verify", { phone, code });
    setBusy(false);
    if (err) setError(err);
    else window.location.href = `/${lang}/write`;
  }

  return (
    <form className="stack" onSubmit={step === "phone" ? sendCode : verify}>
      <label className="field">
        <span>{t.phoneLabel}</span>
        <input
          type="tel"
          dir="ltr"
          inputMode="tel"
          autoComplete="tel"
          placeholder={t.phonePlaceholder}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          disabled={step === "code"}
          required
        />
      </label>

      {step === "code" && (
        <label className="field">
          <span>{t.codeLabel}</span>
          <input
            dir="ltr"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={10}
            value={code}
            onChange={(e) => setCode(toWesternDigits(e.target.value).replace(/\D/g, ""))}
            required
            autoFocus
          />
        </label>
      )}

      {error && (
        <p role="alert" className="error">
          {t.errors[error]}
        </p>
      )}

      <div className="row">
        <button type="submit" className="button" disabled={busy}>
          {step === "phone" ? (busy ? t.sending : t.sendCode) : busy ? t.verifying : t.verify}
        </button>
        {step === "code" && (
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setStep("phone");
              setCode("");
              setError(null);
            }}
          >
            {t.changeNumber}
          </button>
        )}
      </div>
    </form>
  );
}
