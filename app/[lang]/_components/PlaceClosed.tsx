import Link from "next/link";
import { getDictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n/config";

/** In place of signing in and writing, for people who can't do that from where they are. */
export default function PlaceClosed({ lang }: { lang: Locale }) {
  const t = getDictionary(lang).placeClosed;
  return (
    <>
      <h1>{t.title}</h1>
      <p>{t.text}</p>
      <p>
        <Link href={`/${lang}/latest`}>{t.read}</Link>
      </p>
    </>
  );
}
