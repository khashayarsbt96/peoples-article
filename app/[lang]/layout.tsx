import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isEditor } from "@/lib/editors";
import { env } from "@/lib/env";
import { getDictionary } from "@/lib/i18n";
import { isLocale, localeInfo, locales } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";
import Clock from "./_components/Clock";
import LanguageSwitcher from "./_components/LanguageSwitcher";
import LogoutButton from "./_components/LogoutButton";
// Fonts are bundled with the site rather than loaded from Google, so pages
// work where Google is blocked and readers' visits are not shared with it.
import "@fontsource-variable/inter";
import "@fontsource-variable/vazirmatn";
import "@fontsource-variable/noto-sans-hebrew";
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
        <div className={env.demoMode ? "top-strip demo" : "top-strip"} role="note">
          <div className="container">{env.demoMode ? t.demo.banner : t.home.pilot}</div>
        </div>

        <header className="site-header">
          <div className="container header-row">
            <div className="header-start">
              <LanguageSwitcher current={lang} label={t.nav.language} />
              <span className="divider" aria-hidden="true" />
              <Clock lang={lang} />
              <span className="divider" aria-hidden="true" />
              {signedIn && <Link href={`/${lang}/accounts`}>{t.nav.accounts}</Link>}
              {isEditor(me) && <Link href={`/${lang}/editor`}>{t.nav.editor}</Link>}
              {signedIn ? (
                <LogoutButton lang={lang} label={t.nav.logout} />
              ) : (
                <Link href={`/${lang}/login`}>{t.nav.login}</Link>
              )}
            </div>
            <nav className="header-end" aria-label="main">
              <Link href={`/${lang}/fake-news`}>{t.nav.fakeNews}</Link>
              <Link href={`/${lang}/on-review`}>{t.nav.onReview}</Link>
              <Link href={`/${lang}/latest`}>{t.nav.latest}</Link>
              <Link href={`/${lang}`} className="logo" aria-label={t.nav.home}>
                {t.meta.title}
              </Link>
            </nav>
          </div>
        </header>

        <main>{children}</main>

        <footer className="site-footer">
          <div className="container">
            <h2>{t.home.aboutTitle}</h2>
            <p>{t.home.about}</p>
            <h2>{t.home.privacyTitle}</h2>
            <ul>
              <li>{t.home.privacy1}</li>
              <li>{t.home.privacy2}</li>
              <li>{t.home.privacy3}</li>
            </ul>
          </div>
        </footer>
      </body>
    </html>
  );
}
