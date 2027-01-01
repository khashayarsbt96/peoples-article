import { createHash } from "node:crypto";
import { generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const ORIGIN = "https://example.test";
type Keys = Awaited<ReturnType<typeof generateKeyPair>>;
let keys: Keys;
let otherKeys: Keys;
let telegram: typeof import("@/lib/telegram");

beforeAll(async () => {
  vi.stubEnv("TELEGRAM_CLIENT_ID", "12345");
  vi.stubEnv("TELEGRAM_CLIENT_SECRET", "s3cret");
  vi.resetModules();
  telegram = await import("@/lib/telegram");
  keys = await generateKeyPair("RS256");
  otherKeys = await generateKeyPair("RS256");
});
afterEach(() => vi.unstubAllGlobals());

interface Options {
  key?: Keys;
  iss?: string;
  aud?: string;
  exp?: string;
  status?: number;
}

/** Pretend to be Telegram's token address, and finish a sign-in against it. */
async function finish(claims: Record<string, unknown>, o: Options = {}) {
  const idToken = await new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(o.iss ?? "https://oauth.telegram.org")
    .setAudience(o.aud ?? "12345")
    .setSubject("777")
    .setIssuedAt()
    .setExpirationTime(o.exp ?? "1h")
    .sign((o.key ?? keys).privateKey);
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ id_token: idToken }, { status: o.status ?? 200 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const result = await telegram.finishTelegram(ORIGIN, "the-code", "the-verifier", async () => keys.publicKey);
  return { result, fetchMock };
}

describe("beginTelegram", () => {
  it("asks for the number only, and ties the attempt to this browser", () => {
    const a = telegram.beginTelegram(ORIGIN);
    const url = new URL(a.url);
    expect(url.origin + url.pathname).toBe("https://oauth.telegram.org/auth");
    const q = url.searchParams;
    expect(q.get("client_id")).toBe("12345");
    expect(q.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/telegram/callback`);
    expect(q.get("scope")).toBe("openid phone");
    expect(q.get("state")).toBe(a.state);
    expect(q.get("code_challenge")).toBe(createHash("sha256").update(a.verifier).digest("base64url"));
    expect(a.url).not.toContain(a.verifier);
    expect(a.url).not.toContain("s3cret");
    expect(telegram.beginTelegram(ORIGIN).state).not.toBe(a.state);
  });
});

describe("finishTelegram", () => {
  it("returns the number with a plus sign, as a text-message sign-in would", async () => {
    const { result, fetchMock } = await finish({ phone_number: "989123456789", phone_number_verified: true });
    expect(result).toEqual({ ok: true, phone: "+989123456789" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://oauth.telegram.org/token");
    expect(new Headers(init.headers).get("authorization")).toBe(
      `Basic ${Buffer.from("12345:s3cret").toString("base64")}`,
    );
    expect(Object.fromEntries(init.body as URLSearchParams)).toMatchObject({
      grant_type: "authorization_code",
      code: "the-code",
      code_verifier: "the-verifier",
      redirect_uri: `${ORIGIN}/api/auth/telegram/callback`,
    });
  });

  it("uses only the number, and never logs what Telegram sent", async () => {
    const log = ["info", "log", "warn", "error"].map((m) => vi.spyOn(console, m as "log").mockImplementation(() => {}));
    const { result } = await finish({ phone_number: "989123456789", name: "Sara", picture: "https://t.me/p.jpg" });
    expect(result).toEqual({ ok: true, phone: "+989123456789" });
    for (const spy of log) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("lists field names but no values in demo mode", async () => {
    const live = telegram;
    vi.stubEnv("DEMO_MODE", "true");
    vi.resetModules();
    telegram = await import("@/lib/telegram");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await finish({ phone_number: "989123456789", name: "Sara" });
    expect(info.mock.calls).toEqual([["telegram: fields received: aud, exp, iat, iss, name, phone_number, sub"]]);
    vi.restoreAllMocks();
    vi.stubEnv("DEMO_MODE", "");
    telegram = live;
  });

  it("says so when the writer did not share a confirmed number", async () => {
    const noPhone = { ok: false, reason: "no_phone" };
    expect((await finish({})).result).toEqual(noPhone);
    expect((await finish({ phone_number: "" })).result).toEqual(noPhone);
    expect((await finish({ phone_number: "989123456789", phone_number_verified: false })).result).toEqual(noPhone);
  });

  it("refuses a statement that is forged, expired, for another site or from another issuer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const phone = { phone_number: "989123456789" };
    const failed = { ok: false, reason: "failed" };
    expect((await finish(phone, { key: otherKeys })).result).toEqual(failed);
    expect((await finish(phone, { exp: "-1h" })).result).toEqual(failed);
    expect((await finish(phone, { aud: "999" })).result).toEqual(failed);
    expect((await finish(phone, { iss: "https://evil.test" })).result).toEqual(failed);
    expect((await finish(phone, { status: 400 })).result).toEqual(failed);
  });
});
