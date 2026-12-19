import { notFound, redirect } from "next/navigation";
import { env } from "@/lib/env";
import { getDictionary } from "@/lib/i18n";
import { isLocale } from "@/lib/i18n/config";
import { getSession } from "@/lib/session";
import WriteChat from "./WriteChat";

export default async function WritePage({ params }: PageProps<"/[lang]/write">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  if (!(await getSession())) redirect(`/${lang}/login`);
  const dict = getDictionary(lang);
  const t = dict.write;

  return (
    <div className="stack">
      <h1>{t.title}</h1>
      <WriteChat lang={lang} t={t} demoNotice={dict.demo.draftNotice} demoCheck={env.demoMode} checkT={dict.check} />
    </div>
  );
}
