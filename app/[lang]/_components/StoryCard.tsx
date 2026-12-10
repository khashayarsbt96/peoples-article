export interface StoryCardProps {
  headline: string;
  brief: string;
  body: string;
  witnesses: string;
  label: string;
  badge?: string;
}

/** One published story: picture on one side, headline, summary and text on the other. */
export default function StoryCard({ headline, brief, body, witnesses, label, badge }: StoryCardProps) {
  return (
    <article className="story">
      <div className="story-image" aria-hidden="true" />
      <div className="story-text">
        {badge && <p className="story-badge">{badge}</p>}
        <h3 dir="auto">{headline}</h3>
        <p className="story-brief" dir="auto">
          {brief}
        </p>
        <p className="story-meta">
          {witnesses} · {label}
        </p>
        <p dir="auto">{body}</p>
      </div>
    </article>
  );
}
