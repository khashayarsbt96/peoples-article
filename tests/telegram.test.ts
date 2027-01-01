import { createHash } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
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

describe("the whole sign-in", () => {
  // Every field the real Telegram sent on January 1, 2027, with made-up values.
  const profile = {
    id: 5550001,
    name: "Sara Example",
    given_name: "Sara",
    family_name: "Example",
    preferred_username: "sara_example",
    picture: "https://t.me/i/sara.jpg",
  };

  it("saves only the hash, and lets nothing else reach the database, cookies or logs", async () => {
    const jar = new Map<string, string>([["pa_tg", "the-state.the-verifier.fa"]]);
    const upsert = vi.fn(async (_hash: string, _lang: string) => "contributor-1");
    vi.stubEnv("DEMO_MODE", "true"); // the mode that logs the most
    vi.resetModules();
    vi.doMock("next/headers", () => ({
      headers: async () => new Headers(),
      cookies: async () => ({
        get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined),
        set: (k: string, v: string) => jar.set(k, v),
        delete: (o: { name: string }) => jar.delete(o.name),
      }),
    }));
    vi.doMock("@/lib/db", () => ({ getStore: () => ({ upsertContributor: upsert }) }));
    const logged: unknown[][] = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, m).mockImplementation((...a) => void logged.push(a));
    }

    const jwk = { ...(await exportJWK(keys.publicKey)), alg: "RS256", kid: "k" };
    const idToken = await new SignJWT({ ...profile, phone_number: "989123456789", phone_number_verified: true })
      .setProtectedHeader({ alg: "RS256", kid: "k" })
      .setIssuer("https://oauth.telegram.org")
      .setAudience("12345")
      .setSubject("5550001")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(keys.privateKey);
    vi.stubGlobal("fetch", async (url: string | URL) =>
      Response.json(String(url).endsWith("/token") ? { id_token: idToken, access_token: "secret-token" } : { keys: [jwk] }),
    );

    const { NextRequest } = await import("next/server");
    const { GET } = await import("@/app/api/auth/telegram/callback/route");
    const res = await GET(
      new NextRequest(`${ORIGIN}/api/auth/telegram/callback?state=the-state&code=the-code`, {
        headers: { cookie: "pa_tg=the-state.the-verifier.fa" },
      }),
    );
    vi.doUnmock("next/headers");
    vi.doUnmock("@/lib/db");

    expect(res.headers.get("location")).toBe(`${ORIGIN}/fa`);
    expect(upsert.mock.calls).toEqual([[expect.stringMatching(/^[0-9a-f]{64}$/), "fa"]]);
    expect([...jar.keys()]).toEqual(["pa_session"]);
    const session = Buffer.from(jar.get("pa_session")!.split(".")[1]!, "base64url").toString();
    expect(Object.keys(JSON.parse(session)).sort()).toEqual(["exp", "iat", "sub"]);

    const everything = JSON.stringify([logged, upsert.mock.calls, session, [...res.headers]]);
    expect(logged).toHaveLength(1);
    for (const value of [...Object.values(profile).map(String), "989123456789", "secret-token", idToken]) {
      expect(everything).not.toContain(value);
    }
  });
});
