"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Dictionary } from "@/lib/i18n/en";

/** Publish a story, keep it off the site, or take it down. */
export default function DecisionButtons({
  id,
  t,
  canPublish,
  canReject,
  live,
}: {
  id: string;
  t: Dictionary["editor"]["stories"];
  canPublish: boolean;
  canReject: boolean;
  live: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function send(decision: "publish" | "reject") {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/editor/stories/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (!res.ok) setFailed(true);
      else router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="row">
        {canPublish && (
          <button type="button" className="button" disabled={busy} onClick={() => send("publish")}>
            {busy ? t.saving : t.publish}
          </button>
        )}
        {canReject && (
          <button type="button" className="button secondary" disabled={busy} onClick={() => send("reject")}>
            {live ? t.takeDown : t.reject}
          </button>
        )}
      </div>
      {failed && (
        <p role="alert" className="error">
          {t.error}
        </p>
      )}
    </>
  );
}
