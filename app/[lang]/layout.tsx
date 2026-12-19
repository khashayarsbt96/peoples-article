import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isEditor } from "@/lib/editors";
import { env } from "@/lib/env";
import { getDictionary } from "@/lib/i18n";
import { isLocale, localeInfo, locales } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";
import LanguageSwitcher from "./LanguageSwitcher";
import LogoutButton from "./LogoutButton";
import "../globals.css";

export function generateStaticParams() {
  return locales.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  if (!isLocale(lang)) return {};
  const t = getDictionary(lang);
  return {
    title: t.meta.title,
    description: t.meta.description,
    // Keep contributor pages out of search engines during the pilot.
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const t = getDictionary(lang);
  const me = await getSession();
  const signedIn = me !== null;

  return (
    <html lang={lang} dir={localeInfo[lang].dir}>
      <body>
        {env.demoMode && (
          <div className="demo-banner" role="note">
            {t.demo.banner}
          </div>
        )}
        <header className="site-header">
          <Link href={`/${lang}`} className="brand">
            {t.meta.title}
          </Link>
          <nav aria-label="main">
            <Link href={`/${lang}/write`}>{t.nav.write}</Link>
            {signedIn && <Link href={`/${lang}/accounts`}>{t.nav.accounts}</Link>}
            {isEditor(me) && <Link href={`/${lang}/editor`}>{t.nav.editor}</Link>}
            {signedIn ? (
              <LogoutButton lang={lang} label={t.nav.logout} />
            ) : (
              <Link href={`/${lang}/login`}>{t.nav.login}</Link>
            )}
            <LanguageSwitcher current={lang} label={t.nav.language} />
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
