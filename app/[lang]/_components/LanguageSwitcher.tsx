"use client";

import { usePathname, useRouter } from "next/navigation";
import { localeInfo, locales, type Locale } from "@/lib/i18n/config";

export default function LanguageSwitcher({ current, label }: { current: Locale; label: string }) {
  const router = useRouter();
  const pathname = usePathname();

  function change(next: string) {
    document.cookie = `pa_locale=${next}; path=/; max-age=31536000; samesite=lax`;
    const rest = pathname.split("/").slice(2).join("/");
    router.push(`/${next}${rest ? `/${rest}` : ""}`);
  }

  return (
    <select className="language" aria-label={label} value={current} onChange={(e) => change(e.target.value)}>
      {locales.map((l) => (
        <option key={l} value={l} lang={l}>
          {localeInfo[l].name}
        </option>
      ))}
    </select>
  );
}
