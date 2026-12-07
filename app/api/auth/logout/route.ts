import { NextResponse } from "next/server";
import { jsonError, sameOrigin } from "@/lib/http";
import { clearSession } from "@/lib/session";

export async function POST() {
  if (!(await sameOrigin())) return jsonError("forbidden", 403);
  await clearSession();
  return NextResponse.json({ ok: true });
}
