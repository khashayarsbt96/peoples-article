import { OUTLETS, type Outlet } from "./outlets";
import type { CheckedSource, FoundSource } from "./types";

/*
 * Counting independent origins, not copies.
 *
 * Many outlets reprint the same agency story (the Hormuz test found four
 * outlets carrying one AFP report). Counting each reprint as a separate
 * confirmation would let one report look like many, the same way one person
 * posting many times would. So every source is traced to its origin: the
 * agency it copies, or the outlet itself for its own reporting. Confirmation
 * counts origins.
 */

/** The bare host name of a URL, without "www.", or null if it is not a URL. */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** The approved outlet a URL belongs to. Subdomains count (parsi.euronews.com is Euronews). */
export function outletForUrl(url: string, outlets: Outlet[] = OUTLETS): Outlet | null {
  const host = hostOf(url);
  if (!host) return null;
  return outlets.find((o) => o.domains.some((d) => host === d || host.endsWith(`.${d}`))) ?? null;
}

/** Same page, different tracking: drop the fragment, tracking parameters and a trailing slash. */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|ref$|at_)/i.test(key)) u.searchParams.delete(key);
    }
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    const s = u.toString();
    return s.endsWith("/") && u.pathname !== "/" ? s.slice(0, -1) : s;
  } catch {
    return url.trim();
  }
}

const agencies = () => OUTLETS.filter((o) => o.tier === "agency");

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Match an alias as a whole word. Short all-caps acronyms (AP, AFP) are matched
 * case-sensitively so that "ap" or "Afp" inside other words never count.
 */
function aliasPattern(alias: string): RegExp {
  const caseSensitive = alias.length <= 4 && alias === alias.toUpperCase();
  // \b does not work for Persian or Hebrew letters, so use explicit boundaries.
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(alias)}($|[^\\p{L}\\p{N}])`, caseSensitive ? "u" : "iu");
}

/** The news agency whose name appears in a piece of text, if any (earliest mention wins). */
export function agencyMentionedIn(text: string): string | null {
  let best: { name: string; index: number } | null = null;
  for (const agency of agencies()) {
    for (const alias of [agency.name, ...(agency.aliases ?? [])]) {
      const match = aliasPattern(alias).exec(text);
      if (match && (!best || match.index < best.index)) best = { name: agency.name, index: match.index };
    }
  }
  return best?.name ?? null;
}

/** Map a free-text origin ("Agence France-Presse", "خبرگزاری فرانسه", "BBC Persian") to a canonical name. */
export function canonicalOrigin(origin: string): string {
  const trimmed = origin.trim();
  const lower = trimmed.toLowerCase();
  for (const outlet of OUTLETS) {
    const names = [outlet.name, ...(outlet.aliases ?? [])];
    if (names.some((n) => n.toLowerCase() === lower)) return outlet.name;
  }
  return agencyMentionedIn(trimmed) ?? trimmed;
}

/**
 * Decide each source's origin. Leans towards fewer origins: if either the AI or
 * the text itself points to an agency, the source counts as that agency's copy.
 * Being wrong in that direction only understates support; the other direction
 * would let copies pass as independent confirmation.
 */
export function resolveOrigin(source: FoundSource, outlet: Outlet | null, aiOrigin: string | null): string {
  if (outlet?.tier === "agency") return outlet.name;

  const fromAi = aiOrigin ? canonicalOrigin(aiOrigin) : null;
  const aiAgency = fromAi && agencies().some((a) => a.name === fromAi) ? fromAi : null;
  if (aiAgency) return aiAgency;

  const textAgency = agencyMentionedIn([source.title ?? "", ...source.quotes].join("\n"));
  if (textAgency) return textAgency;

  return outlet?.name ?? fromAi ?? hostOf(source.url) ?? source.url;
}

/** Number the sources and attach outlet, tier and origin. */
export function checkSources(found: FoundSource[], aiOrigins: Map<string, string> = new Map()): CheckedSource[] {
  return found.map((source, i) => {
    const id = `S${i + 1}`;
    const outlet = outletForUrl(source.url);
    return {
      ...source,
      id,
      outlet: outlet?.name ?? hostOf(source.url) ?? source.url,
      tier: outlet?.tier ?? "unlisted",
      origin: resolveOrigin(source, outlet, aiOrigins.get(id) ?? null),
    };
  });
}

/** The distinct origins behind a set of sources. */
export function independentOrigins(sources: CheckedSource[]): string[] {
  return [...new Set(sources.map((s) => s.origin))];
}
