import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getStore } from "@/lib/db";
import { isEditor } from "@/lib/editors";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";
import FactCheckView, { fill } from "../../FactCheckView";

/** Editors only: one account, what was checked, and the full fact-check report. */
export default async function EditorAccountPage({ params }: PageProps<"/[lang]/editor/[id]">) {
  const { lang, id } = await params;
  if (!isLocale(lang)) notFound();
  const me = await getSession();
  if (!me) redirect(`/${lang}/login`);
  if (!isEditor(me)) notFound();
  const account = await getStore().getForEditor(id);
  if (!account) notFound();
  const dict = getDictionary(lang);
  const t = dict.editor;
  const date = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" });
  const check = account.check;

  return (
    <div className="page container stack">
      <p>
        <Link href={`/${lang}/editor`}>{t.back}</Link>
      </p>
      <h1 dir="auto">{account.approvedTitle ?? dict.accounts.untitled}</h1>
      <p className="muted small">
        {t.saved}: {date.format(new Date(account.createdAt))} · {t.country}:{" "}
        {account.country ? dict.write.countries[account.country] : t.none} · {t.place}:{" "}
        <bdi>{account.approxPlace ?? t.none}</bdi> · {t.eventDate}: {account.eventDate ?? t.none} · {t.signedIn}:{" "}
        {t.signedInWith[account.phoneConfirmed ? "phone" : "passkey"]}
      </p>

      <section className="card stack">
        <h2>{t.approvedTitle}</h2>
        <p className="muted small">{account.polishedByAi ? t.polished : t.notPolished}</p>
        <p className="pre" dir="auto">
          {account.approvedText}
        </p>
      </section>

      {account.polishedByAi && (
        <section className="card stack">
          <h2>{t.rawTitle}</h2>
          <p className="pre" dir="auto">
            {account.rawText}
          </p>
        </section>
      )}

      <section className="stack">
        <h2>{t.checkTitle}</h2>
        {check?.report ? (
          <FactCheckView report={check.report} t={dict.check} lang={lang} />
        ) : (
          <div className="card stack">
            <p>
              {t.checkNotDone} {t.checkStates[check?.status ?? "none"]}
            </p>
            {check?.error && (
              <p className="muted small">
                {fill(t.checkError, { error: check.error, attempts: check.attempts })}
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
