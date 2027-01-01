import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORIGIN = "https://example.test";
const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest();
const b64 = (data: string | Uint8Array) => Buffer.from(data).toString("base64url");

/** A pretend phone that keeps one passkey and signs like a real one. */
class Phone {
  readonly id = randomBytes(16);
  private keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  counter = 0;
  constructor(readonly origin = ORIGIN) {}

  private authData(extra = Buffer.alloc(0)) {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.counter);
    // User present and verified; the third flag says that a new key follows.
    const flags = Buffer.from([extra.length ? 0x45 : 0x05]);
    return Buffer.concat([sha256(new URL(this.origin).hostname), flags, count, extra]);
  }

  private answer(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }));
  }

  create({ challenge }: { challenge: string }) {
    const { x, y } = this.keys.publicKey.export({ format: "jwk" });
    const publicKey = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, new Uint8Array(Buffer.from(x!, "base64url"))],
        [-3, new Uint8Array(Buffer.from(y!, "base64url"))],
      ]),
    );
    const authData = this.authData(Buffer.concat([Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, publicKey]));
    const attestation = new Map<string, unknown>([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", new Uint8Array(authData)],
    ]);
    return {
      id: b64(this.id),
      rawId: b64(this.id),
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(this.answer("webauthn.create", challenge)),
        attestationObject: b64(isoCBOR.encode(attestation as never)),
        transports: ["internal"],
      },
    };
  }

  use({ challenge }: { challenge: string }, key: KeyObject = this.keys.privateKey) {
    const authData = this.authData();
    const clientData = this.answer("webauthn.get", challenge);
    return {
      id: b64(this.id),
      rawId: b64(this.id),
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(clientData),
        authenticatorData: b64(authData),
        signature: b64(sign("sha256", Buffer.concat([authData, sha256(clientData)]), key)),
      },
    };
  }
}

type Mode = "create" | "use";
let jar: Map<string, string>;
let site: Awaited<ReturnType<typeof open>>;

/** The site, freshly started with an empty database, seen from one browser. */
async function open(settings: Record<string, string> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  jar = new Map();
  vi.doMock("next/headers", () => ({
    headers: async () => new Headers({ origin: ORIGIN, host: "example.test" }),
    cookies: async () => ({
      get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
      set: (name: string, value: string) => void jar.set(name, value),
      delete: (name: string | { name: string }) => void jar.delete(typeof name === "string" ? name : name.name),
    }),
  }));
  const { NextRequest } = await import("next/server");
  const options = await import("@/app/api/auth/passkey/options/route");
  const verify = await import("@/app/api/auth/passkey/verify/route");
  const { MemoryStore, getStore } = await import("@/lib/db");
  const store = getStore() as InstanceType<typeof MemoryStore>;

  const send = (route: typeof options | typeof verify, body: object) =>
    route.POST(new NextRequest(`${ORIGIN}/api`, { method: "POST", body: JSON.stringify(body) }));
  return {
    store,
    async begin(mode: Mode) {
      const res = await send(options, { mode });
      const cookie = res.cookies.get("pa_passkey");
      if (cookie) jar.set(cookie.name, cookie.value);
      return { status: res.status, body: await res.json() };
    },
    async finish(mode: Mode, response: object) {
      const res = await send(verify, { mode, response, locale: "fa" });
      const body = (await res.json()) as { ok?: boolean; error?: string };
      return body.ok ? "ok" : body.error;
    },
  };
}

/** Who the browser is signed in as. */
function signedInAs(): string | null {
  const session = jar.get("pa_session");
  return session ? JSON.parse(Buffer.from(session.split(".")[1]!, "base64url").toString()).sub : null;
}

beforeEach(async () => {
  delete (globalThis as { __peoplesArticleMemoryStore?: unknown }).__peoplesArticleMemoryStore;
  site = await open();
});

const create = async (phone: Phone) => site.finish("create", phone.create((await site.begin("create")).body));
const use = async (phone: Phone) => site.finish("use", phone.use((await site.begin("use")).body));

describe("signing in with a passkey", () => {
  it("creates a writer, and finds the same writer again", async () => {
    const phone = new Phone();
    expect(await create(phone)).toBe("ok");
    const writer = signedInAs();
    expect(writer).toMatch(/^[0-9a-f-]{36}$/);
    expect([...jar.keys()]).toEqual(["pa_session"]); // the challenge is gone

    jar.clear();
    phone.counter = 7;
    expect(await use(phone)).toBe("ok");
    expect(signedInAs()).toBe(writer);
    expect((await site.store.findPasskey(b64(phone.id)))?.counter).toBe(7);

    jar.clear();
    expect(await create(new Phone())).toBe("ok");
    expect(signedInAs()).not.toBe(writer);
  });

  it("asks for no name and no device model, and saves only the key", async () => {
    const { body } = await site.begin("create");
    expect(body.attestation).toBe("none");
    expect(body.rp).toEqual({ name: "People's Article", id: "example.test" });
    expect(body.user.name).toMatch(/^Writer [A-Z0-9]{4}$/);
    expect(body.user.displayName).toBe("");
    expect(body.authenticatorSelection).toMatchObject({ residentKey: "required", userVerification: "required" });

    const phone = new Phone();
    expect(await site.finish("create", phone.create(body))).toBe("ok");
    const saved = await site.store.findPasskey(b64(phone.id));
    expect(Object.keys(saved!).sort()).toEqual(["contributorId", "counter", "id", "publicKey"]);
    expect(JSON.stringify(saved)).not.toContain(body.user.id);
  });

  it("does not know a passkey it never saw", async () => {
    expect(await use(new Phone())).toBe("passkey_unknown");
    expect(signedInAs()).toBeNull();
  });
});

describe("what it refuses", () => {
  it("a passkey made or used on another website", async () => {
    const elsewhere = new Phone("https://example.test.evil.test");
    expect(await create(elsewhere)).toBe("passkey_failed");

    const phone = new Phone();
    await create(phone);
    jar.clear();
    Object.assign(phone, { origin: "https://evil.test" });
    expect(await use(phone)).toBe("passkey_failed");
    expect(signedInAs()).toBeNull();
  });

  it("an answer signed with another key", async () => {
    const phone = new Phone();
    await create(phone);
    jar.clear();
    const { body } = await site.begin("use");
    const stranger = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    expect(await site.finish("use", phone.use(body, stranger))).toBe("passkey_failed");
    expect(signedInAs()).toBeNull();
  });

  it("an old answer sent again, and a counter that goes back", async () => {
    const phone = new Phone();
    await create(phone);
    phone.counter = 5;
    const answer = phone.use((await site.begin("use")).body);
    expect(await site.finish("use", answer)).toBe("ok");
    jar.clear();
    expect(await site.finish("use", answer)).toBe("passkey_failed"); // no challenge waiting
    await site.begin("use");
    expect(await site.finish("use", answer)).toBe("passkey_failed"); // another challenge waiting
    phone.counter = 3;
    expect(await use(phone)).toBe("passkey_failed");
    expect(signedInAs()).toBeNull();
  });

  it("a challenge we did not make, or made for the other step", async () => {
    const phone = new Phone();
    const made = phone.create({ challenge: b64("chosen by the browser") });
    jar.set("pa_passkey", b64("chosen by the browser"));
    expect(await site.finish("create", made)).toBe("passkey_failed");
    expect(await site.finish("create", phone.create((await site.begin("use")).body))).toBe("passkey_failed");
  });

  it("new passkeys past the daily limit, before the phone saves one", async () => {
    site = await open({ MAX_NEW_PASSKEYS_PER_DAY: "1" });
    const first = new Phone();
    expect(await create(first)).toBe("ok");
    expect(await site.begin("create")).toMatchObject({ status: 429, body: { error: "passkey_limit" } });
    expect(await use(first)).toBe("ok"); // old ones still work
  });
});

describe("accounts from passkey writers", () => {
  it("are marked for the owner, and for the rules that count people", async () => {
    await create(new Phone());
    const withPasskey = signedInAs()!;
    const withPhone = await site.store.upsertContributor("a".repeat(64));
    const ids: string[] = [];
    for (const contributorId of [withPasskey, withPhone]) {
      const id = await site.store.saveAccount({
        contributorId,
        uiLocale: "en",
        country: "IL",
        approxPlace: null,
        eventDate: null,
        rawText: "No buses today.",
        approvedTitle: null,
        approvedText: "No buses today.",
        polishedByAi: false,
      });
      ids.push(id);
      await site.store.saveCheck(id, {
        status: "done",
        attempts: 1,
        report: {
          submissionKind: "first_hand",
          claims: [{ id: "A1", role: "core", basis: "witnessed", text: "Buses stopped." }],
          event: { country: "IL", type: "strike", place: null, date: null },
          eventSummary: "Buses stopped.",
          safety: { deaths_or_injuries: false, names_private_individual: false },
        } as never,
      });
    }
    const marks = new Map((await site.store.listForEditor(10)).map((a) => [a.id, a.phoneConfirmed] as const));
    expect(ids.map((id) => marks.get(id))).toEqual([false, true]);
    expect((await site.store.getForEditor(ids[0]))?.phoneConfirmed).toBe(false);

    const stories = site.store.stories;
    expect(await stories.nextToPlace(new Set())).toMatchObject({ accountId: ids[0], phoneConfirmed: false });
    expect(await stories.nextToPlace(new Set([ids[0]]))).toMatchObject({ accountId: ids[1], phoneConfirmed: true });
  });

  it("share one daily limit for what the AI reads right away", async () => {
    vi.stubEnv("MAX_PASSKEY_READS_PER_DAY", "1");
    const read = vi.fn();
    vi.resetModules();
    vi.doMock("@/lib/stories/process", () => ({ readSavedAccount: read, moveStories: async () => {} }));
    vi.doMock("next/server", async (original) => ({ ...(await original<object>()), after: (run: () => Promise<void>) => run() }));
    const { POST } = await import("@/app/api/accounts/route");
    const save = () =>
      POST(
        new Request(`${ORIGIN}/api/accounts`, {
          method: "POST",
          body: JSON.stringify({
            locale: "en",
            country: "IL",
            approxPlace: null,
            eventDate: null,
            placeConfirmed: true,
            text: "No buses at all in our street this morning.",
            approvedTitle: null,
            approvedText: "No buses at all in our street this morning.",
            polishedByAi: false,
          }),
        }),
      );
    for (let i = 0; i < 2; i++) {
      await create(new Phone()); // a new passkey each time
      expect((await save()).status).toBe(200);
    }
    expect(read).toHaveBeenCalledTimes(1);

    // Writers with a number are not held back by it.
    const { createSession } = await import("@/lib/session");
    await createSession(await site.store.upsertContributor("b".repeat(64)));
    await save();
    expect(read).toHaveBeenCalledTimes(2);
    vi.doUnmock("@/lib/stories/process");
    vi.doUnmock("next/server");
  });
});
