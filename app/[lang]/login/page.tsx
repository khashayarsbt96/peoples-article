import { notFound, redirect } from "next/navigation";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";
import LoginForm from "./LoginForm";

export default async function LoginPage({ params }: PageProps<"/[lang]/login">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  if (await getSession()) redirect(`/${lang}/write`);
  const t = getDictionary(lang).login;

  return (
    <div className="stack narrow">
      <h1>{t.title}</h1>
      <p className="muted">{t.explain}</p>
      <LoginForm lang={lang} t={t} />
    </div>
  );
}
