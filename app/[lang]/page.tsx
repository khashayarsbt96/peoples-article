import { notFound } from "next/navigation";
import { env } from "@/lib/env";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";
import StoryCard from "./_components/StoryCard";
import WriteChat from "./_components/WriteChat";

export default async function Home({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const t = getDictionary(lang);
  const signedIn = (await getSession()) !== null;

  return (
    <>
      <section className="hero container">
        <p className="hero-prompt">{t.write.botWelcome}</p>
        <WriteChat lang={lang} t={t.write} demoNotice={t.demo.draftNotice} signedIn={signedIn} demoCheck={env.demoMode} checkT={t.check} />
      </section>

      <section className="published container" aria-labelledby="published-title">
        <h2 id="published-title">{t.published.title}</h2>
        {env.demoMode ? (
          <StoryCard
            badge={t.published.exampleBadge}
            headline={t.published.exampleHeadline}
            brief={t.published.exampleBrief}
            body={t.published.exampleBody}
            witnesses={t.published.witnesses.replace("{n}", new Intl.NumberFormat(lang === "fa" ? "fa-IR" : lang).format(3))}
            label={t.published.labelCorroborated}
          />
        ) : (
          <p className="empty">{t.published.empty}</p>
        )}
      </section>
    </>
  );
}
