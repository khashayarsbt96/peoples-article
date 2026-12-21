"use client";

import { useEffect, useState } from "react";
import type { Locale } from "@/lib/i18n/config";

// Persian uses the Iranian (Solar Hijri) calendar by default, which is what
// readers in Iran expect. Hebrew and English use the Gregorian calendar.
const intlLocale: Record<Locale, string> = { en: "en-GB", fa: "fa-IR", he: "he-IL" };

/**
 * Day, date, time and time zone in the reader's own time zone. Rendered only
 * in the browser (the server does not know the reader's time zone), so the
 * space is reserved until it appears.
 */
export default function Clock({ lang }: { lang: Locale }) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  if (!now) return <span className="clock" aria-hidden="true" />;

  const date = new Intl.DateTimeFormat(intlLocale[lang], {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(now);
  const time = new Intl.DateTimeFormat(intlLocale[lang], {
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(now);

  return (
    <time className="clock" dateTime={now.toISOString()}>
      {date} · {time}
    </time>
  );
}
