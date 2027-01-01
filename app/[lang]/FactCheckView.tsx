import type { CheckedSource, ClaimVerdict, FactCheckReport } from "@/lib/factcheck/types";
import type { Dictionary } from "@/lib/i18n/en";

type T = Dictionary["check"];

/** Fill {name} placeholders in a dictionary string. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}

/** Links come from web search results: only ever link to web pages. */
function safeHref(url: string): string | null {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

export function SourceList({ verdict, sources, t }: { verdict: ClaimVerdict; sources: Map<string, CheckedSource>; t: T }) {
  const listed = [
    ...verdict.supportingSourceIds.map((id) => ({ id, against: false })),
    ...verdict.contradictingSourceIds.map((id) => ({ id, against: true })),
  ].flatMap(({ id, against }) => {
    const source = sources.get(id);
    return source ? [{ source, against }] : [];
  });
  if (listed.length === 0) return null;
  return (
    <div className="small">
      <span className="muted">{t.sourcesLabel}</span>
      <ul className="sources">
        {listed.map(({ source, against }) => {
          const href = safeHref(source.url);
          return (
            <li key={`${source.id}-${against}`}>
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer" title={source.title ?? undefined}>
                  {source.outlet}
                </a>
              ) : (
                <span>{source.outlet}</span>
              )}
              {source.tier === "unlisted" ? (
                <span className="muted"> ({t.notCounted})</span>
              ) : (
                source.origin !== source.outlet && <span className="muted"> ({fill(t.copyOf, { origin: source.origin })})</span>
              )}
              {against && <span className="muted"> · {t.against}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * What the AI found in one account. Normally the account is only read here,
 * and the news check happens once for its whole story; on the demo link a
 * single account is also checked on its own. Shown to the owner, and to writers
 * on the demo link only. Claims, notes and
 * corrections are written by the AI in English; quotes are the account's own
 * words in its own language.
 */
export default function FactCheckView({ report, t, lang }: { report: FactCheckReport; t: T; lang: string }) {
  const num = new Intl.NumberFormat(lang);
  const checkedOn = new Intl.DateTimeFormat(lang, { dateStyle: "medium" }).format(new Date(report.checkedAt));
  const sources = new Map(report.sources.map((s) => [s.id, s]));
  const verdicts = new Map(report.verdicts.map((v) => [v.claimId, v]));
  const status = report.provisionalStatus;
  const outside = report.outside;
  const cited = [...report.citedOutlets, ...report.citedUrls];
  const safety = (Object.keys(t.safety) as (keyof T["safety"])[]).filter((k) => report.safety[k]);

  return (
    <div className="factcheck stack">
      {status && (
        <section className="card stack">
          <h3>{t.provisionalTitle}</h3>
          <p>
            <span className={`chip status-${status.status}`}>{t.statuses[status.status]}</span>
          </p>
          {status.reasons.length > 0 && (
            <ul>
              {status.reasons.map((r) => (
                <li key={r}>{t.reasons[r as keyof T["reasons"]] ?? r}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="card stack">
        <h3>{t.kindTitle}</h3>
        <p>{t.kinds[report.submissionKind]}</p>
        {cited.length > 0 && (
          <p className="small">
            <span className="muted">{t.cited}</span>{" "}
            {cited.map((c, i) => (
              <span key={c}>
                {i > 0 && " · "}
                <bdi>{c}</bdi>
              </span>
            ))}
          </p>
        )}
        {safety.length > 0 && (
          <p className="warning">
            <strong>{t.safetyTitle}</strong> {safety.map((k) => t.safety[k]).join(" ")}
          </p>
        )}
      </section>

      {outside && (
        <section className="card stack">
          <h3>{t.outsideTitle}</h3>
          <p>
            <span className={`chip verdict-${outside.result}`}>{t.verdicts[outside.result]}</span>{" "}
            {t.outsideExplain[outside.result]}
          </p>
          {outside.coreOrigins.length > 0 && (
            <p>
              {t.origins} <strong dir="auto">{outside.coreOrigins.join(", ")}</strong>
            </p>
          )}
          <p className="muted small">{t.copiesNote}</p>
        </section>
      )}

      <section className="card stack">
        <h3>{t.claimsTitle}</h3>
        <ol className="claims">
          {report.claims.map((claim) => {
            const verdict = verdicts.get(claim.id);
            return (
              <li key={claim.id} className="claim stack">
                <div className="row">
                  {verdict && <span className={`chip verdict-${verdict.result}`}>{t.verdicts[verdict.result]}</span>}
                  <span className="muted small">{claim.role === "core" ? t.core : t.detail}</span>
                </div>
                <p className="quote" dir="auto">
                  {claim.quote}
                </p>
                <p className="small" dir="ltr" lang="en">
                  {claim.text}
                </p>
                {verdict?.explanation && (
                  <p className="small muted" dir="ltr" lang="en">
                    {verdict.explanation}
                  </p>
                )}
                {verdict?.correction && (
                  <div className="correction small">
                    <strong>{t.correction}</strong>
                    <p dir="ltr" lang="en">
                      {verdict.correction}
                    </p>
                  </div>
                )}
                {verdict?.adjustedBecause && (
                  <p className="small muted">
                    {fill(t.ruleChanged, { proposed: t.verdicts[verdict.proposed], reason: verdict.adjustedBecause })}
                  </p>
                )}
                {verdict && <SourceList verdict={verdict} sources={sources} t={t} />}
              </li>
            );
          })}
        </ol>
        {report.droppedClaims > 0 && <p className="muted small">{fill(t.dropped, { n: num.format(report.droppedClaims) })}</p>}
        <p className="muted small">{t.aiLanguage}</p>
      </section>

      <p className="muted small">
        {fill(outside ? t.footer : t.footerRead, { provider: report.provider, date: checkedOn, searches: num.format(report.searches) })}
      </p>
    </div>
  );
}
