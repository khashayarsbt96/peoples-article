import Link from "next/link";
import { notFound } from "next/navigation";
import { getStoryStore } from "@/lib/db";
import { isEditor } from "@/lib/editors";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";
import { publicStory } from "@/lib/stories/public";
import { StoryLabel } from "../../_components/StoryCard";
import { fill } from "../../FactCheckView";

/** A published story, open to everyone: the article, how it was checked, and its changes. */
export default async function StoryPage({ params }: PageProps<"/[lang]/stories/[id]">) {
  const { lang, id } = await params;
  if (!isLocale(lang)) notFound();
  const record = await getStoryStore().getStory(id);
  const story = record && publicStory(record, lang);
  if (!story) notFound();
  const dict = getDictionary(lang);
  const t = dict.published;
  const day = new Intl.DateTimeFormat(lang, { dateStyle: "long", timeZone: "UTC" });
  const moment = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" });

  return (
    <article className="page container reading stack">
      <p>
        <Link href={`/${lang}/latest`}>{t.back}</Link>
      </p>
      {isEditor(await getSession()) && (
        <p>
          <Link href={`/${lang}/editor/stories/${story.id}`}>{dict.editor.stories.manage}</Link>
        </p>
      )}
      {story.example && <p className="story-badge">{t.exampleBadge}</p>}
      <h1 dir="auto">{story.headline}</h1>
      <StoryLabel story={story} t={t} lang={lang} />
      <p className="muted small">{t.byline}</p>
      <p className="muted small">{fill(t.eventDate, { date: day.format(new Date(`${story.eventDate}T12:00:00Z`)) })}</p>
      <p className="story-brief" dir="auto">
        {story.summary}
      </p>
      <p className="pre" dir="auto">
        {story.body}
      </p>
      <p className="story-note">{story.outside === "no_coverage" ? t.noteNoNews : t.note}</p>

      <section className="card stack">
        <h2>{t.howTitle}</h2>
        <p>{fill(t.howPeople, { n: new Intl.NumberFormat(lang).format(story.people) })}</p>
        <p>{t.howOutside[story.outside]}</p>
        <p>{t.howAi}</p>
        {story.sources.length > 0 && (
          <>
            <h3>{t.sourcesTitle}</h3>
            <ul>
              {story.sources.map((s) => (
                <li key={s.url}>
                  <a href={s.url} target="_blank" rel="noopener noreferrer" title={s.title ?? undefined}>
                    <bdi>{s.outlet}</bdi>
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
        <h3>{t.logTitle}</h3>
        <ul>
          {story.log.map((entry, i) => (
            <li key={i}>
              {moment.format(new Date(entry.at))}: {t.log[entry.kind]}
            </li>
          ))}
        </ul>
      </section>
    </article>
  );
}
