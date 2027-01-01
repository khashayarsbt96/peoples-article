import { notFound } from "next/navigation";
import { env } from "@/lib/env";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import { canWriteHere } from "@/lib/location";
import { getSession } from "@/lib/session";
import PlaceClosed from "./_components/PlaceClosed";
import PublishedStories from "./_components/PublishedStories";
import WriteChat from "./_components/WriteChat";

export default async function Home({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const t = getDictionary(lang);
  const signedIn = (await getSession()) !== null;

  return (
    <>
      <section className="hero container">
        {(await canWriteHere()) ? (
          <>
            <p className="hero-prompt">{t.write.botWelcome}</p>
            <WriteChat lang={lang} t={t.write} demoNotice={t.demo.draftNotice} signedIn={signedIn} demoCheck={env.demoMode} checkT={t.check} />
          </>
        ) : (
          <div className="narrow stack">
            <PlaceClosed lang={lang} />
          </div>
        )}
      </section>

      <section className="published container" aria-labelledby="published-title">
        <h2 id="published-title">{t.published.title}</h2>
        <PublishedStories lang={lang} limit={5} />
      </section>
    </>
  );
}
