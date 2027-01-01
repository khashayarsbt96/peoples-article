import { notFound, redirect } from "next/navigation";
import { env, fakeOtp } from "@/lib/env";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import { canWriteHere } from "@/lib/location";
import { smsConfigured } from "@/lib/otp";
import { getSession } from "@/lib/session";
import { telegramConfigured } from "@/lib/telegram";
import PlaceClosed from "../_components/PlaceClosed";
import LoginForm from "./LoginForm";
import PasskeySignIn from "./PasskeySignIn";

export default async function LoginPage({ params, searchParams }: PageProps<"/[lang]/login">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  if (await getSession()) redirect(`/${lang}`);
  if (!(await canWriteHere())) {
    return (
      <div className="narrow stack">
        <PlaceClosed lang={lang} />
      </div>
    );
  }
  const t = getDictionary(lang).login;
  const telegram = telegramConfigured();
  const sms = smsConfigured();

  // Set when Telegram sends the writer back without a completed sign-in.
  const { error } = await searchParams;
  const message =
    typeof error === "string" && Object.hasOwn(t.errors, error) ? t.errors[error as keyof typeof t.errors] : null;

  return (
    <div className="narrow stack">
      <h1>{t.title}</h1>
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}

      {telegram && (
        <>
          <p className="muted">{t.telegram.explain}</p>
          <p className="warning" role="note">
            {t.telegram.trace}
          </p>
          <div className="row">
            {/* A plain link: this leaves our site, so it must not be prefetched. */}
            <a className="button" href={`/api/auth/telegram/start?lang=${lang}`}>
              {t.telegram.button}
            </a>
          </div>
        </>
      )}

      {telegram && <h2 className="login-or">{t.passkey.heading}</h2>}
      <p className="muted">{t.passkey.explain}</p>
      <p className="warning" role="note">
        {t.passkey.trace}
      </p>
      <p className="muted">{t.passkey.rule}</p>
      {env.demoMode && <p className="muted">{t.passkey.demo}</p>}
      <PasskeySignIn lang={lang} t={t} />

      {sms && <h2 className="login-or">{fakeOtp ? t.telegram.orDemo : t.telegram.or}</h2>}

      {sms && (
        <>
          <p className="muted">{fakeOtp ? t.demoExplain : t.explain}</p>
          <LoginForm lang={lang} t={t} />
        </>
      )}
    </div>
  );
}
