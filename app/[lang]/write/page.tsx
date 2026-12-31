import { redirect } from "next/navigation";

/** Writing now happens on the home page; keep old links working. */
export default async function WritePage({ params }: PageProps<"/[lang]/write">) {
  const { lang } = await params;
  redirect(`/${lang}`);
}
