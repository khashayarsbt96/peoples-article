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

  async function send(decision: Decision) {
    setBusy(decision);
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
      setBusy(null);
    }
  }

  if (choices.length === 0) return null;
  return (
    <>
      <div className="row">
        {choices.map(({ decision, label, secondary }) => (
          <button
            key={decision}
            type="button"
            className={secondary ? "button secondary" : "button"}
            disabled={busy !== null}
            onClick={() => send(decision)}
          >
            {busy === decision ? t.saving : label}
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
