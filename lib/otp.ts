import "server-only";
import twilio from "twilio";
import { env, fakeOtp } from "./env";

export type OtpResult = "ok" | "invalid" | "not_configured" | "error";

function client() {
  if (!env.twilioAccountSid || !env.twilioAuthToken || !env.twilioVerifyServiceSid) return null;
  return twilio(env.twilioAccountSid, env.twilioAuthToken);
}

/** True when the text-message form can be offered: Twilio is set up, or codes are faked. */
export function smsConfigured(): boolean {
  return fakeOtp || Boolean(env.twilioAccountSid && env.twilioAuthToken && env.twilioVerifyServiceSid);
}

/**
 * Twilio Verify sends and checks the code. We pass the number to Twilio only
 * for delivery; our own database never sees it.
 */
export async function sendOtp(e164: string, locale: string): Promise<OtpResult> {
  if (fakeOtp) return "ok";
  const c = client();
  if (!c) return "not_configured";
  try {
    await c.verify.v2.services(env.twilioVerifyServiceSid!).verifications.create({
      to: e164,
      channel: "sms",
      // Twilio Verify has Hebrew and English SMS templates; Persian falls back to English.
      locale: locale === "he" ? "he" : "en",
    });
    return "ok";
  } catch {
    // Do not log the error object: it contains the phone number.
    console.error("otp: send failed");
    return "error";
  }
}

export async function checkOtp(e164: string, code: string): Promise<OtpResult> {
  if (fakeOtp) return code === "000000" ? "ok" : "invalid";
  const c = client();
  if (!c) return "not_configured";
  try {
    const check = await c.verify.v2
      .services(env.twilioVerifyServiceSid!)
      .verificationChecks.create({ to: e164, code });
    return check.status === "approved" ? "ok" : "invalid";
  } catch {
    // Twilio returns 404 for expired or already-used verifications.
    return "invalid";
  }
}
