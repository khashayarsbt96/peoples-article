import Link from "next/link";
import { getStoryStore } from "@/lib/db";
import { isEditor } from "@/lib/editors";
import { getDictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";
import { publicFalseReport } from "@/lib/stories/public";
import { fill } from "../FactCheckView";

/** Claims that several news outlets contradict, each with what the outlets say. */
export default async function FalseReports({ lang, limit }: { lang: Locale; limit: number }) {
  const dict = getDictionary(lang);
  const t = dict.falseReports;
  const reports = (await getStoryStore().listFalse(limit)).flatMap((s) => publicFalseReport(s, lang) ?? []);
  const owner = isEditor(await getSession());
  const day = new Intl.DateTimeFormat(lang, { dateStyle: "long" });

  return (
    <div className="stack reading listing">
      {reports.length === 0 ? (
        <p className="empty">{t.empty}</p>
      ) : (
        <ul className="entries">
          {reports.map((r) => (
            <li key={r.id} className="card">
              {r.example && <p className="story-badge">{dict.published.exampleBadge}</p>}
              <h2 className="entry-label">{t.claim}</h2>
              <p className="claim-text" dir="auto">
                {r.claim}
              </p>
              <h3 className="entry-label">{t.fact}</h3>
              <p dir="auto">{r.fact}</p>
              <p className="muted small">
                {r.sources.length > 0 && (
                  <>
                    {dict.published.sourcesTitle}:{" "}
                    {r.sources.map((s, i) => (
                      <span key={s.url}>
                        {i > 0 && ", "}
                        <a href={s.url} target="_blank" rel="noopener noreferrer" title={s.title ?? undefined}>
                          <bdi>{s.outlet}</bdi>
                        </a>
                      </span>
                    ))}{" "}
                    ·{" "}
                  </>
                )}
                {fill(t.checkedOn, { date: day.format(new Date(r.checkedAt)) })}
              </p>
              <p className="story-note">{t.note}</p>
              {owner && (
                <p className="small">
                  <Link href={`/${lang}/editor/stories/${r.id}`}>{dict.editor.stories.manage}</Link>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <section className="card stack">
        <h2>{t.howTitle}</h2>
        <p>{t.how}</p>
        <p>{t.people}</p>
      </section>
    </div>
  );
}
