import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getStoryStore } from "@/lib/db";
import { isEditor } from "@/lib/editors";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";
import { canPublish } from "@/lib/stories/decide";
import { canListFalse } from "@/lib/stories/falseReport";
import type { Dictionary } from "@/lib/i18n/en";
import { SourceList, fill } from "../../../FactCheckView";
import DecisionButtons, { type Choice } from "./DecisionButtons";

/** Editors only: one story, why it has its status, the article, and what its people say. */
export default async function EditorStoryPage({ params }: PageProps<"/[lang]/editor/stories/[id]">) {
  const { lang, id } = await params;
  if (!isLocale(lang)) notFound();
  const me = await getSession();
  if (!me) redirect(`/${lang}/login`);
  if (!isEditor(me)) notFound();
  const store = getStoryStore();
  const story = await store.getStory(id);
  if (!story) notFound();
  const members = await store.getMembers(id);

  const dict = getDictionary(lang);
  const t = dict.editor.stories;
  const num = new Intl.NumberFormat(lang);
  const percent = new Intl.NumberFormat(lang, { style: "percent" });
  const moment = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" });
  const e = story.evaluation;
  const live = story.publishedAt !== null;
  const rejected = story.status === "not_published";
  const publishable = canPublish(story);
  const waiting = story.editorDecision === "publish" && !live;
  const tallies = new Map(e?.tallies.map((x) => [x.claimId, x]));
  const verdicts = new Map(story.check?.verdicts.map((v) => [v.claimId, v]));
  const sources = new Map(story.check?.sources.map((s) => [s.id, s]));
  const falseReport = story.check?.falseReport;
  const choices: Choice[] = [];
  if (!live && !waiting && publishable) choices.push({ decision: "publish", label: t.publish });
  if (!rejected) choices.push({ decision: "reject", label: live ? t.takeDown : t.reject, secondary: true });
  const reason = (r: string) => dict.check.reasons[r as keyof Dictionary["check"]["reasons"]] ?? r;

  const facts: [string, string][] = [
    [t.facts.people, num.format(e?.people ?? 0)],
    [t.facts.weight, num.format(e?.effectiveWitnesses ?? 0)],
    [t.facts.agreement, e?.consistency == null ? "–" : percent.format(e.consistency)],
    [t.facts.outside, story.check ? dict.check.verdicts[story.check.outside.result] : t.notChecked],
    [t.facts.place, story.place ?? dict.editor.none],
    [t.facts.eventDate, story.eventDate],
  ];
  if (e && e.copies > 0) facts.splice(1, 0, [t.facts.copies, num.format(e.copies)]);

  return (
    <div className="page container stack factcheck">
      <p>
        <Link href={`/${lang}/editor`}>{dict.editor.back}</Link>
      </p>
      <h1 dir="auto">{story.article?.headline[lang] ?? story.summary}</h1>

      <section className="card stack">
        <p className="row">
          <span className={`chip status-${story.status}`}>{dict.check.statuses[story.status]}</span>
          {live && (
            <Link href={`/${lang}/stories/${story.id}`}>{fill(t.liveSince, { date: moment.format(new Date(story.publishedAt!)) })}</Link>
          )}
        </p>
        {story.reasons.length > 0 && (
          <div>
            <strong>{live ? t.attention : t.why}</strong>
            <ul>
              {story.reasons.map((r) => (
                <li key={r}>{reason(r)}</li>
              ))}
            </ul>
          </div>
        )}
        {waiting && <p>{t.approvedWaiting}</p>}
        {!live && !publishable && <p className="muted">{t.tooFew}</p>}
        <DecisionButtons id={story.id} t={t} choices={choices} />
      </section>

      {story.check?.outside.result === "contradicted" && (
        <section className="card stack">
          <h2>{t.falseTitle}</h2>
          {falseReport ? (
            <>
              <p>{falseReport.listedAt ? fill(t.falseListed, { date: moment.format(new Date(falseReport.listedAt)) }) : t.falseSuggested}</p>
              <p>
                <strong>{dict.falseReports.claim}:</strong> <span dir="auto">{falseReport.claim[lang]}</span>
              </p>
              <p>
                <strong>{dict.falseReports.fact}:</strong> <span dir="auto">{falseReport.fact[lang]}</span>
              </p>
              {falseReport.problems.map((p) => (
                <p key={p} className="warning">
                  {t.falseProblems[p]}
                </p>
              ))}
              <DecisionButtons
                id={story.id}
                t={t}
                choices={
                  falseReport.listedAt
                    ? [{ decision: "unlist_false", label: t.falseUnlist, secondary: true }]
                    : canListFalse(story)
                      ? [{ decision: "list_false", label: t.falseList, secondary: true, text: falseReport.writtenAt }]
                      : []
                }
              />
            </>
          ) : (
            <p className="muted">{t.falseWriting}</p>
          )}
        </section>
      )}

      <dl className="facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd dir="auto">{value}</dd>
          </div>
        ))}
      </dl>

      <section className="card stack">
        <h2>{t.articleTitle}</h2>
        {story.article ? (
          <>
            <p className="story-brief" dir="auto">
              {story.article.summary[lang]}
            </p>
            <p className="pre" dir="auto">
              {story.article.body[lang]}
            </p>
          </>
        ) : (
          <p className="muted">{t.articleNone}</p>
        )}
      </section>

      <section className="card stack">
        <h2>{t.pointsTitle}</h2>
        <ol className="claims">
          {story.claims.map((claim) => {
            const tally = tallies.get(claim.id);
            const verdict = verdicts.get(claim.id);
            return (
              <li key={claim.id} className="claim">
                <div className="row small">
                  <strong>{fill(t.say, { n: num.format(tally?.people ?? 0) })}</strong>
                  {tally && tally.against > 0 && <span>{fill(t.sayOtherwise, { n: num.format(tally.against) })}</span>}
                  {tally?.disputed && <span className="chip verdict-partial">{t.disputed}</span>}
                  {tally && !tally.shared && <span className="chip">{t.leftOut}</span>}
                  {verdict && <span className={`chip verdict-${verdict.result}`}>{dict.check.verdicts[verdict.result]}</span>}
                  <span className="muted">{claim.role === "core" ? dict.check.core : dict.check.detail}</span>
                </div>
                <p dir="ltr" lang="en">
                  {claim.text}
                </p>
                {claim.versions.length > 0 && (
                  <div className="small muted">
                    {t.versions}
                    <ul dir="ltr" lang="en">
                      {claim.versions.map((v) => (
                        <li key={v}>{v}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {verdict?.correction && (
                  <div className="correction small">
                    <strong>{dict.check.correction}</strong>
                    <p dir="ltr" lang="en">
                      {verdict.correction}
                    </p>
                  </div>
                )}
                {verdict && <SourceList verdict={verdict} sources={sources} t={dict.check} />}
              </li>
            );
          })}
        </ol>
        <p className="muted small">{dict.check.aiLanguage}</p>
      </section>

      <section className="card stack">
        <h2>{t.accountsTitle}</h2>
        <ul>
          {members.map((m) => (
            <li key={m.accountId}>
              <Link href={`/${lang}/editor/${m.accountId}`} dir="auto">
                {m.text.length > 110 ? `${m.text.slice(0, 110).trimEnd()}…` : m.text}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
