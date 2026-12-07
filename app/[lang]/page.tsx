import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";

export default async function Home({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const t = getDictionary(lang).home;

  return (
    <div className="stack">
      <h1>{t.headline}</h1>
      <p className="lead">{t.intro}</p>
      <p className="muted">{t.pilot}</p>
      <p>
        <Link href={`/${lang}/write`} className="button">
          {t.cta}
        </Link>
      </p>
      <section className="card">
        <h2>{t.privacyTitle}</h2>
        <ul>
          <li>{t.privacy1}</li>
          <li>{t.privacy2}</li>
          <li>{t.privacy3}</li>
        </ul>
      </section>
    </div>
  );
}
