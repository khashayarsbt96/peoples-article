"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Dictionary } from "@/lib/i18n/en";

/** What an editor decides, as the API takes it. */
type Decision = "publish" | "reject" | "list_false" | "unlist_false";

export interface Choice {
  decision: Decision;
  label: string;
  secondary?: boolean;
  /** For list_false: which version of the text the editor is looking at. */
  text?: string;
}

/** One button for each thing the editor can do with a story now. */
export default function DecisionButtons({
  id,
  t,
  choices,
}: {
  id: string;
  t: Pick<Dictionary["editor"]["stories"], "saving" | "error">;
  choices: Choice[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<Decision | null>(null);
  const [failed, setFailed] = useState(false);

  async function send({ decision, text }: Choice) {
    setBusy(decision);
    setFailed(false);
    try {
      const res = await fetch(`/api/editor/stories/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, text }),
      });
      if (!res.ok) setFailed(true);
      // Also when it was refused because the story changed: show what it is now.
      if (res.ok || res.status === 409) router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  }

  if (choices.length === 0) return null;
  return (
    <>
      <div className="row">
        {choices.map((choice) => (
          <button
            key={choice.decision}
            type="button"
            className={choice.secondary ? "button secondary" : "button"}
            disabled={busy !== null}
            onClick={() => send(choice)}
          >
            {busy === choice.decision ? t.saving : choice.label}
          </button>
        ))}
      </div>
      {failed && (
        <p role="alert" className="error">
          {t.error}
        </p>
      )}
    </>
  );
}
