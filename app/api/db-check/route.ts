import { createHash, timingSafeEqual } from "node:crypto";
import { checkDatabase } from "@/lib/dbCheck";
import { env } from "@/lib/env";
import { rateLimit } from "@/lib/rateLimit";

/*
 * Opens in a browser as a short plain-text report: can this server save to and
 * read from the real database? See lib/dbCheck.ts.
 *
 * Only the link with the right key runs it. This is the SHA-256 of that key,
 * so the key can't be worked out from the code. The key gives access to this
 * report only. To change it, put the SHA-256 of a new long random key here.
 */
const KEY_SHA256 = "77139a9ec8b134926790069773cf11e462e7708b6dabfaa7bcfc2ed86e78ecca";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function text(body: string, status: number) {
  return new Response(`${body}\n`, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

export async function GET(request: Request) {
  const given = createHash("sha256")
    .update(new URL(request.url).searchParams.get("key") ?? "")
    .digest();
  if (!timingSafeEqual(given, Buffer.from(KEY_SHA256, "hex"))) return text("Not found", 404);
  if (!rateLimit("db-check", 5, 60_000)) return text("Please wait a minute and try again.", 429);

  const { ok, steps } = await checkDatabase();
  const lines = [
    "People's Article: database check",
    "",
    ...steps.map((s) => `${s.ok ? "OK     " : "FAILED "}${s.text}`),
    "",
    ok
      ? "Result: this site can save to and read from the database."
      : "Result: the database is not working with this site yet.",
    env.demoMode
      ? "Demo mode is on: visitors still see the demo, and nothing they write is saved."
      : "Demo mode is off: what visitors write is saved in this database.",
  ];
  return text(lines.join("\n"), ok ? 200 : 503);
}
