import { afterEach, describe, expect, it, vi } from "vitest";
import { isOpenTo } from "@/lib/location";

const ORIGIN = "https://example.test";
const TEXT = "I saw a large crowd in the main square this morning, and the shops around it were closed.";

/** The live site (production, demo mode, with an AI key), opened from one place. */
async function openFrom(place: Record<string, string>) {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("DEMO_MODE", "true");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("TELEGRAM_CLIENT_ID", "12345");
  vi.stubEnv("TELEGRAM_CLIENT_SECRET", "s3cret");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const outside = vi.fn(async () => Response.json({}, { status: 400 }));
  vi.stubGlobal("fetch", outside);
  vi.doMock("next/headers", () => ({
    headers: async () => new Headers({ origin: ORIGIN, host: "example.test", ...place }),
    cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  }));
  vi.doMock("@/lib/session", () => ({ getSession: async () => "me", createSession: async () => {} }));
  const { NextRequest } = await import("next/server");

  const post = (route: { POST: (r: InstanceType<typeof NextRequest>) => Promise<Response> }, body: object) =>
    route.POST(new NextRequest(`${ORIGIN}/api`, { method: "POST", body: JSON.stringify(body) }));
  const errorOf = async (res: Response) => ({ status: res.status, error: (await res.json()).error as string });
  const account = { text: TEXT, locale: "fa", placeConfirmed: true };
  return {
    outside,
    json: {
      polish: async (body: object = account) => errorOf(await post(await import("@/app/api/polish/route"), body)),
      save: async (body: object = {}) => errorOf(await post(await import("@/app/api/accounts/route"), body)),
      check: async (body: object = account) => errorOf(await post(await import("@/app/api/factcheck/preview/route"), body)),
      sendCode: async () => errorOf(await post(await import("@/app/api/auth/start/route"), {})),
      checkCode: async () => errorOf(await post(await import("@/app/api/auth/verify/route"), {})),
      passkeyOptions: async () => errorOf(await post(await import("@/app/api/auth/passkey/options/route"), {})),
      passkeyVerify: async () => errorOf(await post(await import("@/app/api/auth/passkey/verify/route"), {})),
    },
    async telegram(step: "start" | "callback") {
      const url = `${ORIGIN}/api/auth/telegram/${step}?lang=fa&state=s&code=c`;
      const request = new NextRequest(url, { headers: { cookie: "pa_tg=s.v.fa" } });
      const { GET } = await (step === "start"
        ? import("@/app/api/auth/telegram/start/route")
        : import("@/app/api/auth/telegram/callback/route"));
      return (await GET(request)).headers.get("location");
    },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.doUnmock("next/headers");
  vi.doUnmock("@/lib/session");
});

describe("where people may write from", () => {
  it("is closed for Iran and every other place where Claude may not be used", () => {
    for (const c of ["IR", "AF", "BY", "CN", "HK", "MO", "CU", "EH", "KP", "MM", "RU", "SY", "VE", "XK", "YE"]) {
      expect(isOpenTo(c, null), c).toBe(false);
    }
  });

  it("is open for Israel, and for Iranians living elsewhere", () => {
    for (const c of ["IL", "PS", "IT", "DE", "TR", "US"]) expect(isOpenTo(c, null), c).toBe(true);
  });

  it("is closed when the place is not known", () => {
    for (const c of [null, "", "ir", "T1", "unknown"]) expect(isOpenTo(c, null), String(c)).toBe(false);
  });

  it("looks at the region in Ukraine", () => {
    expect(isOpenTo("UA", "30")).toBe(true); // Kyiv
    expect(isOpenTo("UA", "43")).toBe(false); // Crimea
    expect(isOpenTo("UA", null)).toBe(false);
  });
});

describe.each([
  ["Iran", { "x-vercel-ip-country": "IR" }],
  ["an unknown place", {}],
])("a visitor from %s", (_name, place: Record<string, string>) => {
  it("can't sign in or send text, and nothing leaves the site", async () => {
    const site = await openFrom(place);
    for (const [name, send] of Object.entries(site.json)) {
      expect(await send(), name).toEqual({ status: 403, error: "place_closed" });
    }
    for (const step of ["start", "callback"] as const) {
      expect(await site.telegram(step), step).toBe(`${ORIGIN}/fa/login?error=place_closed`);
    }
    expect(site.outside).not.toHaveBeenCalled();
  });
});

describe("a visitor from Israel", () => {
  const israel = { "x-vercel-ip-country": "IL" };

  it("gets past the location check everywhere", async () => {
    const site = await openFrom(israel);
    for (const [name, send] of Object.entries(site.json)) expect((await send()).error, name).not.toBe("place_closed");
    expect(await site.telegram("start")).toContain("https://oauth.telegram.org/auth");
    expect(site.outside).toHaveBeenCalled(); // so the test above would notice a call to the AI
  });

  it("must confirm where they are before any text goes to the AI", async () => {
    const site = await openFrom(israel);
    const account = { text: TEXT, locale: "fa", approvedText: TEXT, polishedByAi: false };
    for (const placeConfirmed of [undefined, false, "true"]) {
      for (const name of ["polish", "save", "check"] as const) {
        expect(await site.json[name]({ ...account, placeConfirmed }), name).toEqual({ status: 400, error: "invalid_input" });
      }
    }
    expect(site.outside).not.toHaveBeenCalled();
  });
});
