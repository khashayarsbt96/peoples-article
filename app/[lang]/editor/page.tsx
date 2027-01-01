import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getStore, getStoryStore } from "@/lib/db";
import { isEditor } from "@/lib/editors";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";
import { canListFalse } from "@/lib/stories/falseReport";

/** The owner only: the stories with their scores, and the accounts behind them. */
export default async function EditorPage({ params }: PageProps<"/[lang]/editor">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const me = await getSession();
  if (!me) redirect(`/${lang}/login`);
  if (!isEditor(me)) notFound();
  const dict = getDictionary(lang);
  const t = dict.editor;
  const [stories, accounts] = await Promise.all([getStoryStore().listForEditor(100), getStore().listForEditor(100)]);
  // What readers can see comes first, and of that, stories where something changed since.
  const rank = (s: (typeof stories)[number]) => (s.publishedAt !== null ? 2 + Number(s.reasons.length > 0) : Number(canListFalse(s)));
  stories.sort((a, b) => rank(b) - rank(a));
  const date = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" });
  const num = new Intl.NumberFormat(lang);
  const percent = new Intl.NumberFormat(lang, { style: "percent" });

  return (
    <div className="page container stack">
      <h1>{t.title}</h1>
      <p>{t.intro}</p>

      <h2>{t.stories.title}</h2>
      {stories.length === 0 ? (
        <p className="muted">{t.stories.empty}</p>
      ) : (
        <div className="table-wrap">
          <table className="list">
            <thead>
              <tr>
                <th>{t.stories.columns.story}</th>
                <th>{t.stories.columns.people}</th>
                <th>{t.stories.columns.agreement}</th>
                <th>{t.stories.columns.outside}</th>
                <th>{t.stories.columns.status}</th>
              </tr>
            </thead>
            <tbody>
              {stories.map((s) => (
                <tr key={s.id}>
                  <td>
                    <Link href={`/${lang}/editor/stories/${s.id}`} dir="auto">
                      {s.article?.headline[lang] ?? s.summary}
                    </Link>
                  </td>
                  <td>{num.format(s.evaluation?.people ?? 0)}</td>
                  <td>{s.evaluation?.consistency == null ? "–" : percent.format(s.evaluation.consistency)}</td>
                  <td>
                    {s.check ? (
                      <span className={`chip verdict-${s.check.outside.result}`}>{dict.check.verdicts[s.check.outside.result]}</span>
                    ) : (
                      <span className="muted small">{t.stories.notChecked}</span>
                    )}
                  </td>
                  <td>
                    <span className={`chip status-${s.status}`}>{dict.check.statuses[s.status]}</span>{" "}
                    {s.publishedAt && <span className="small">{t.stories.live}</span>}
                    {canListFalse(s) && <span className="small">{t.stories.onFalsePage}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>{t.accountsTitle}</h2>
      {accounts.length === 0 ? (
        <p className="muted">{t.empty}</p>
      ) : (
        <div className="table-wrap">
          <table className="list">
            <thead>
              <tr>
                <th>{t.columns.date}</th>
                <th>{t.columns.account}</th>
                <th>{t.columns.kind}</th>
                <th>{t.columns.status}</th>
                <th>{t.columns.story}</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id}>
                  <td className="small">{date.format(new Date(a.createdAt))}</td>
                  <td>
                    <Link href={`/${lang}/editor/${a.id}`} dir="auto">
                      {a.title ?? a.preview}
                    </Link>{" "}
                    {!a.phoneConfirmed && <span className="chip">{t.passkeyChip}</span>}
                  </td>
                  <td className="small">{a.submissionKind ? t.kinds[a.submissionKind] : "–"}</td>
                  <td>
                    <span className={`chip check-${a.checkStatus ?? "none"}`}>{t.checkStates[a.checkStatus ?? "none"]}</span>
                  </td>
                  <td>
                    {a.story ? (
                      <Link href={`/${lang}/editor/stories/${a.story.id}`} className={`chip status-${a.story.status}`}>
                        {dict.check.statuses[a.story.status]}
                      </Link>
                    ) : (
                      "–"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
