import { notFound } from "next/navigation";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import PublishedStories from "./PublishedStories";

/** Shared layout for the Fake news, On review and Latest pages. Only Latest has stories so far. */
export default async function StoryListPage({
  params,
  page,
}: {
  params: Promise<{ lang: string }>;
  page: "fakeNews" | "onReview" | "latest";
}) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const t = getDictionary(lang);
  const intro = { fakeNews: t.pages.fakeNewsIntro, onReview: t.pages.onReviewIntro, latest: t.pages.latestIntro }[page];

  return (
    <div className="page container">
      <h1>{t.nav[page]}</h1>
      <p className="muted">{intro}</p>
      {page === "latest" ? <PublishedStories lang={lang} limit={50} /> : <p className="empty">{t.pages.nothingYet}</p>}
    </div>
  );
}
