import Link from "next/link";
import { getStoryStore } from "@/lib/db";
import { getDictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n/config";
import { TOPIC_MIN_PEOPLE, publicTopics } from "@/lib/stories/public";

const noon = (day: string) => new Date(`${day}T12:00:00Z`);

/** Topics still gathering accounts. Shows only what publicTopics lets through. */
export default async function Topics({ lang }: { lang: Locale }) {
  const dict = getDictionary(lang);
  const t = dict.topics;
  const topics = publicTopics(await getStoryStore().listGathering(TOPIC_MIN_PEOPLE, 300));
  const week = new Intl.DateTimeFormat(lang, { dateStyle: "long", timeZone: "UTC" });

  return (
    <div className="stack reading listing">
      {topics.length === 0 ? (
        <p className="empty">{t.empty}</p>
      ) : (
        <ul className="entries">
          {topics.map((topic) => (
            <li key={`${topic.eventType} ${topic.country} ${topic.weekStart} ${topic.example}`} className="card">
              {topic.example && <p className="story-badge">{dict.published.exampleBadge}</p>}
              <h2>{t.types[topic.eventType]}</h2>
              <p className="muted">
                {topic.example ? t.madeUpCountry : t.countries[topic.country]} ·{" "}
                <bdi>{week.formatRange(noon(topic.weekStart), noon(topic.weekEnd))}</bdi>
              </p>
              <p>
                <span className="chip">{t.status}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
      <p>
        {t.invite} <Link href={`/${lang}`}>{t.inviteLink}</Link>
      </p>
      <section className="card stack">
        <h2>{t.whyTitle}</h2>
        <p>{t.why}</p>
        <p>{t.rules}</p>
      </section>
    </div>
  );
}
