import "server-only";
import { randomInt } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { jwtVerify, SignJWT } from "jose";
import type { Passkey } from "./db";
import { requireSecret } from "./env";

/*
 * Passkeys: a second way to sign in, for writers without Telegram or who don't
 * want to share a number. The writer's device makes a key pair and keeps the
 * private half. We get the public half and a random id, and no name, number,
 * email or device model: we don't ask for the model ("attestation").
 *
 * A passkey does not show that a writer is a separate person, because anyone
 * can make as many as they like.
 *
 * A passkey belongs to the web address it was made on. If the site moves to a
 * new address, old passkeys stop working.
 */

export type PasskeyMode = "create" | "use";

/** Carries the challenge from the first request to the second. Signed, so it can't be chosen by the browser. */
export const PASSKEY_COOKIE = "pa_passkey";
export const PASSKEY_COOKIE_PATH = "/api/auth/passkey";
export const PASSKEY_MINUTES = 5;

const SITE_NAME = "People's Article";
const TIMEOUT_MS = PASSKEY_MINUTES * 60_000;
/** ES256, RS256 (Windows) and EdDSA. Fixed here, because the library's default depends on the Node version. */
const ALGORITHMS = [-7, -257, -8];
const AUDIENCE = "passkey";

const key = () => new TextEncoder().encode(requireSecret("sessionSecret"));

/** The name the device lists the passkey under, so that a writer can tell two apart. It is not saved here. */
function label(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return `Writer ${Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join("")}`;
}

/** What the browser needs to make or use a passkey, and the signed challenge for the cookie. */
export async function beginPasskey(mode: PasskeyMode, host: string) {
  const options =
    mode === "create"
      ? await generateRegistrationOptions({
          rpName: SITE_NAME,
          rpID: host,
          // The library adds a random user id, which we don't keep either.
          userName: label(),
          timeout: TIMEOUT_MS,
          attestationType: "none",
          // "Resident" keys can be found without typing a user name first.
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
          supportedAlgorithmIDs: ALGORITHMS,
        })
      : await generateAuthenticationOptions({ rpID: host, timeout: TIMEOUT_MS, userVerification: "required" });
  const ticket = await new SignJWT({ challenge: options.challenge, mode })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(AUDIENCE)
    .setExpirationTime(`${PASSKEY_MINUTES}m`)
    .sign(key());
  return { options, ticket };
}

/** The challenge in the cookie, if we made it for this step and it has not expired. */
export async function readTicket(ticket: string | undefined, mode: PasskeyMode): Promise<string | null> {
  if (!ticket) return null;
  try {
    const { payload } = await jwtVerify(ticket, key(), { algorithms: ["HS256"], audience: AUDIENCE });
    return payload.mode === mode && typeof payload.challenge === "string" ? payload.challenge : null;
  } catch {
    return null;
  }
}

interface Site {
  /** The full address the browser shows, such as https://example.org */
  origin: string;
  host: string;
}

/** Check a new passkey. Returns what to save, or null if anything is off. */
export async function checkNewPasskey(
  response: RegistrationResponseJSON,
  challenge: string,
  site: Site,
): Promise<Omit<Passkey, "contributorId"> | null> {
  try {
    const { verified, registrationInfo } = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: site.origin,
      expectedRPID: site.host,
      supportedAlgorithmIDs: ALGORITHMS,
    });
    if (!verified) return null;
    const { id, publicKey, counter } = registrationInfo.credential;
    return { id, publicKey: Buffer.from(publicKey).toString("base64url"), counter };
  } catch {
    return null;
  }
}

/** Check a sign-in with a known passkey. Returns its new counter, or null if anything is off. */
export async function checkPasskey(
  response: AuthenticationResponseJSON,
  passkey: Passkey,
  challenge: string,
  site: Site,
): Promise<number | null> {
  try {
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: site.origin,
      expectedRPID: site.host,
      credential: {
        id: passkey.id,
        publicKey: new Uint8Array(Buffer.from(passkey.publicKey, "base64url")),
        counter: passkey.counter,
      },
    });
    return verified ? authenticationInfo.newCounter : null;
  } catch {
    return null;
  }
}
