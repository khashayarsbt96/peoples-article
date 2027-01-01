"use client";

import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { useState } from "react";
import type { Dictionary } from "@/lib/i18n/en";

type T = Dictionary["login"];
type ErrorKey = keyof T["errors"];
type Mode = "create" | "use";

/** An error code from our server, or one the page knows by itself. */
class SignInError extends Error {
  constructor(readonly code: ErrorKey) {
    super(code);
  }
}

export default function PasskeySignIn({ lang, t }: { lang: string; t: T }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);

  async function post(step: "options" | "verify", body: object) {
    const res = await fetch(`/api/auth/passkey/${step}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new SignInError(Object.hasOwn(t.errors, data.error ?? "") ? data.error : "generic");
    return data;
  }

  /** Ask the device. It reports "cancelled", "timed out" and "none found" all in the same way. */
  async function askDevice(mode: Mode, optionsJSON: never) {
    try {
      return mode === "create" ? await startRegistration({ optionsJSON }) : await startAuthentication({ optionsJSON });
    } catch (e) {
      const cancelled = e instanceof Error && (e.name === "NotAllowedError" || e.name === "AbortError");
      throw new SignInError(cancelled ? "passkey_cancelled" : "passkey_failed");
    }
  }

  async function signIn(mode: Mode) {
    setError(null);
    if (!browserSupportsWebAuthn()) return setError("passkey_unsupported");
    setBusy(true);
    try {
      const response = await askDevice(mode, (await post("options", { mode })) as never);
      await post("verify", { mode, response, locale: lang });
      window.location.href = `/${lang}`;
    } catch (e) {
      setError(e instanceof SignInError ? e.code : "generic");
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {error && (
        <p role="alert" className="error">
          {t.errors[error]}
        </p>
      )}
      <div className="row">
        <button type="button" className="button" disabled={busy} onClick={() => signIn("create")}>
          {busy ? t.passkey.waiting : t.passkey.create}
        </button>
        <button type="button" className="link-button" disabled={busy} onClick={() => signIn("use")}>
          {t.passkey.use}
        </button>
      </div>
    </div>
  );
}
