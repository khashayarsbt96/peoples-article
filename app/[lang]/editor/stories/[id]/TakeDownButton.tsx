"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Dictionary } from "@/lib/i18n/en";

/** Takes a story off the site, or undoes that. */
export default function TakeDownButton({
  id,
  decision,
  label,
  t,
}: {
  id: string;
  decision: "take_down" | "put_back";
  label: string;
  t: Pick<Dictionary["editor"]["stories"], "saving" | "error">;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function send() {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/editor/stories/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (res.ok) router.refresh();
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="row">
        <button type="button" className={decision === "take_down" ? "button" : "button secondary"} disabled={busy} onClick={send}>
          {busy ? t.saving : label}
        </button>
      </div>
      {failed && (
        <p role="alert" className="error">
          {t.error}
        </p>
      )}
    </>
  );
}
