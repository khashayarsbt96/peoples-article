import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getStore } from "@/lib/db";
import { env } from "@/lib/env";
import { writerStatus } from "@/lib/factcheck/writerStatus";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";

/**
 * The writer's own accounts with a plain status each. On purpose this shows
 * no claim verdicts, sources or scores (Khashayar, 19 December 2026): only
 * the site's owner sees those, so the check can't be used to tune a story until it passes.
 */
export default async function AccountsPage({ params }: PageProps<"/[lang]/accounts">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const contributorId = await getSession();
  if (!contributorId) redirect(`/${lang}/login`);
  const t = getDictionary(lang).accounts;
  const accounts = await getStore().listMyAccounts(contributorId, 50);
  const date = new Intl.DateTimeFormat(lang, { dateStyle: "medium" });

  return (
    <div className="page container stack">
      <h1>{t.title}</h1>
      <p>{t.intro}</p>
      {env.demoMode && <p className="warning">{t.demoNote}</p>}
      {accounts.length === 0 ? (
        <p className="muted">{t.empty}</p>
      ) : (
        <ul className="account-list">
          {accounts.map((a) => {
            const status = writerStatus(a);
            return (
              <li key={a.id} className="card stack">
                <div className="row">
                  <span className={`chip writer-${status}`}>{t.statuses[status]}</span>
                  <span className="muted small">{date.format(new Date(a.createdAt))}</span>
                </div>
                <p dir="auto">
                  <strong>{a.title ?? t.untitled}</strong>
                </p>
                <p className="muted small" dir="auto">
                  {a.preview}
                </p>
                <p className="small">
                  {t.statusHelp[status]}{" "}
                  {status === "published" && a.story && <Link href={`/${lang}/stories/${a.story.id}`}>{t.readStory}</Link>}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      <p className="muted small">
        {t.idLabel} <code className="id" dir="ltr">{contributorId}</code>
        <br />
        {t.idHelp}
      </p>
    </div>
  );
}
