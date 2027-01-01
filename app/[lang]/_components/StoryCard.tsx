import Link from "next/link";
import type { Dictionary } from "@/lib/i18n/en";
import type { Locale } from "@/lib/i18n/config";
import type { PublicStory } from "@/lib/stories/public";
import { fill } from "../FactCheckView";

/** How many people reported a story, and what the news says. Every story shows this. */
export function StoryLabel({ story, t, lang }: { story: PublicStory; t: Dictionary["published"]; lang: Locale }) {
  return (
    <p className="story-meta">
      {fill(t.people, { n: new Intl.NumberFormat(lang).format(story.people) })} ·{" "}
      <span className={`chip verdict-${story.outside}`}>{t.labels[story.outside]}</span>
    </p>
  );
}

/** One published story in a list: picture on one side, headline, label and summary on the other. */
export default function StoryCard({ story, t, lang }: { story: PublicStory; t: Dictionary["published"]; lang: Locale }) {
  const href = `/${lang}/stories/${story.id}`;
  return (
    <article className="story">
      <div className="story-image" aria-hidden="true" />
      <div className="story-text">
        {story.example && <p className="story-badge">{t.exampleBadge}</p>}
        <h3 dir="auto">
          <Link href={href}>{story.headline}</Link>
        </h3>
        <p className="story-brief" dir="auto">
          {story.summary}
        </p>
        <StoryLabel story={story} t={t} lang={lang} />
        <p dir="auto">{story.body.split(/\n\s*\n/)[0]}</p>
        <p className="story-note">{t.noteShort}</p>
        <p>
          <Link href={href}>{t.readMore}</Link>
        </p>
      </div>
    </article>
  );
}
