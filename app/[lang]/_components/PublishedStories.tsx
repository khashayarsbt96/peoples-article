import { getStoryStore } from "@/lib/db";
import { getDictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n/config";
import { publicStory } from "@/lib/stories/public";
import StoryCard from "./StoryCard";

/** The newest published stories. */
export default async function PublishedStories({ lang, limit }: { lang: Locale; limit: number }) {
  const t = getDictionary(lang).published;
  const stories = (await getStoryStore().listPublished(limit)).flatMap((s) => publicStory(s, lang) ?? []);
  if (stories.length === 0) return <p className="empty">{t.empty}</p>;
  return stories.map((story) => <StoryCard key={story.id} story={story} t={t} lang={lang} />);
}
