import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getStore } from "@/lib/db";
import { isEditor } from "@/lib/editors";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";

/** Editors only: every recent account with the result of its automatic fact check. */
export default async function EditorPage({ params }: PageProps<"/[lang]/editor">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const me = await getSession();
  if (!me) redirect(`/${lang}/login`);
  if (!isEditor(me)) notFound();
  const dict = getDictionary(lang);
  const t = dict.editor;
  const items = await getStore().listForEditor(100);
  const date = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="page container stack">
      <h1>{t.title}</h1>
      <p>{t.intro}</p>
      {items.length === 0 ? (
        <p className="muted">{t.empty}</p>
      ) : (
        <div className="table-wrap">
          <table className="list">
            <thead>
              <tr>
                <th>{t.columns.date}</th>
                <th>{t.columns.account}</th>
                <th>{t.columns.kind}</th>
                <th>{t.columns.outside}</th>
                <th>{t.columns.status}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id}>
                  <td className="small">{date.format(new Date(a.createdAt))}</td>
                  <td>
                    <Link href={`/${lang}/editor/${a.id}`} dir="auto">
                      {a.title ?? a.preview}
                    </Link>
                  </td>
                  <td className="small">{a.submissionKind ? t.kinds[a.submissionKind] : "–"}</td>
                  <td>
                    {a.outsideResult ? (
                      <span className={`chip verdict-${a.outsideResult}`}>{dict.check.verdicts[a.outsideResult]}</span>
                    ) : (
                      "–"
                    )}
                  </td>
                  <td>
                    {a.checkStatus === "done" && a.storyStatus ? (
                      <span className={`chip status-${a.storyStatus}`}>{dict.check.statuses[a.storyStatus]}</span>
                    ) : (
                      <span className={`chip check-${a.checkStatus ?? "none"}`}>{t.checkStates[a.checkStatus ?? "none"]}</span>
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
