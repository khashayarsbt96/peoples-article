import "server-only";
import { NextResponse } from "next/server";
import { headers } from "next/headers";

export function jsonError(code: string, status: number) {
  return NextResponse.json({ error: code }, { status });
}

/** Best-effort client IP for rate limiting only. Never stored. */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}

/** Reject cross-site form posts: the request must come from our own origin. */
export async function sameOrigin(): Promise<boolean> {
  const h = await headers();
  const origin = h.get("origin");
  const host = h.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
