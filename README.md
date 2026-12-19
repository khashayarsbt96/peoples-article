# People's Article

A browser app where ordinary people write first-hand accounts of what is happening around them (war, protests, strikes, politics, the economy). An AI assistant turns each account into a clear article draft that the writer approves, and accounts about the same event are later compared and validated before anything is published.

**Pilot:** Israel and Iran. **Languages:** Hebrew, Persian (Farsi), English, with right-to-left layout.

## What works now (Phase 1, first milestone)

- `/en`, `/fa`, `/he` with automatic language detection, a language switcher and full RTL support.
- Phone sign-in with a one-time SMS code (Twilio Verify). **The phone number is never stored**: only an HMAC-SHA256 hash keyed with a server-only pepper.
- The writing screen: the writer types an account (optional country, rough place, date), the assistant (Claude) rewrites it in article style in the same language, lists anything unclear instead of guessing, and the writer edits and approves before it is saved. They can also keep their original text.
- "Never add facts" is enforced twice: by the assistant's instructions, and by a deterministic check that flags any number in the draft that was not in the original.

- **Automatic fact check** (see below): after an account is saved, the app pulls out its claims, searches approved news outlets, gives each claim a verdict and the account an outside-check result. Results are stored in the `fact_checks` table.
- **Your accounts** (`/[lang]/accounts`): each writer sees their own accounts with a plain status only (received, being compared with other accounts, waiting for an editor). No verdicts or sources, so the check can't be used to tune a story until it passes.
- **Editor screens** (`/[lang]/editor`): every account with its full fact-check report, claim by claim with sources. Only the people listed in `EDITOR_IDS` can open them.

Not yet built (next steps in the plan): grouping accounts into stories and the consistency score, the editor screen (to read fact-check results), the public story page.

## Running locally

```bash
npm install
cp .env.example .env.local   # DEV_FAKE_OTP=true is already set
npm run dev                  # http://localhost:3000
```

With no keys set, development mode uses an in-memory database and accepts the code `000000` without sending an SMS. The writing assistant needs `ANTHROPIC_API_KEY`; without it the screen says it is not set up yet, and the writer can still save the original text.

```bash
npm test          # unit tests
npm run build     # production build and type check
```

## Automatic fact check

Runs by itself in the background after each account is saved ([app/api/accounts/route.ts](app/api/accounts/route.ts)), following the [validation design](https://claude.ai/artifact/E6GU5AMsn4QzffVx14aRio). Code: [lib/factcheck/](lib/factcheck/).

1. **Claims** ([pipeline.ts](lib/factcheck/pipeline.ts)). The AI lists the checkable claims in the writer's *original* text (not the polished draft), each with a short exact quote, a role (core or detail) and how the writer knows it: *witnessed*, *reported* (relayed from an outlet or official) or *heard*. A claim whose quote cannot be found in the text is dropped.
2. **Outside research** ([claude.ts](lib/factcheck/claude.ts)). Claude's web search and page reader, limited to the approved outlets in [outlets.ts](lib/factcheck/outlets.ts) (a starter list to review). Search queries never include the writer's personal details.
3. **Verdicts** ([verdicts.ts](lib/factcheck/verdicts.ts)). The AI proposes Confirmed, Partial, No coverage or Contradicted per claim; code then keeps only sources that really were found and are on the list, and applies the rules: state media counts only for what officials said, credible sources that disagree make a claim Partial, and so on. The account gets one outside-check result: Contradicted if a core claim is, Confirmed if all core claims are (a wrong detail is listed for correction), Partial if anything is backed, otherwise No coverage.
4. **Status** ([status.ts](lib/factcheck/status.ts)). Gathering, Verified, Witness-corroborated or Held for review, using the design's thresholds. Until grouping is built, each account is scored as its own story, so this is provisional.

Two fixes from the first hand-run test (the Hormuz story, kept as a test case in [tests/factcheck/hormuz.test.ts](tests/factcheck/hormuz.test.ts)):

- **A pasted news report is not a witness.** If the writer witnessed none of the claims, the account is a *news report* (or *hearsay*) and adds nothing to the witness count. The outlets and links it names are passed to the research step as leads to look up; the pasted text itself is never evidence.
- **Copies count once.** Every source is traced to its origin: the news agency it reprints (spotted by the AI and by agency names in English, Persian and Hebrew, such as "(AFP)" or "خبرگزاری فرانسه"), otherwise the outlet itself. Confirmation counts independent origins, so four reprints of one AFP story count as one.

**When it runs.** Right after saving, up to 10 checks per person per day. A scheduled job ([app/api/cron/factcheck/route.ts](app/api/cron/factcheck/route.ts), daily in [vercel.json](vercel.json)) catches up on checks that failed (up to 3 tries), were over the daily limit, or were saved before an AI key was set. It needs `CRON_SECRET`.

**Cost.** Each check makes three AI calls and up to 15 web searches ($10 per 1,000 searches). With the default model this should be roughly $0.50 to $1.50 per account; measure it on the first real runs. Set a monthly spending limit in the Claude Console. Setting `CLAUDE_CHECK_MODEL=claude-sonnet-5-5` roughly halves the token cost.

**Who sees what.** Writers see only a plain status on their "Your accounts" page ([lib/factcheck/writerStatus.ts](lib/factcheck/writerStatus.ts)). Editors see the full report on the editor screens. To make someone an editor, they sign in, copy the private ID shown at the bottom of their "Your accounts" page, and you add it to `EDITOR_IDS` in Vercel (several IDs separated by commas), then redeploy.

**Swapping the AI.** The pipeline only needs the two interfaces in [ai.ts](lib/factcheck/ai.ts): a model that returns JSON matching a schema, and a search that returns notes plus sources. To use a self-hosted open model later, implement both (the search on top of a news search service) and return them from [provider.ts](lib/factcheck/provider.ts); prompts, rules and tests stay the same. The tests already run the whole pipeline on a pretend provider.

## Demo link (no keys needed)

To look at the site before any service is set up, deploy it on Vercel with a single environment variable, `DEMO_MODE=true`. In demo mode no SMS is sent (sign in with any number and the code `000000`), nothing is stored, and a banner on every page says so. If `ANTHROPIC_API_KEY` is also set, the real AI drafts are used; otherwise the draft is the writer's own text.

With `ANTHROPIC_API_KEY` set, the demo link also runs the fact check while the writer waits (1 to 3 minutes) and shows the full claim-by-claim result under the saved account ([app/api/factcheck/preview/route.ts](app/api/factcheck/preview/route.ts)), so the check can be tried out. Everyone signed in on the demo link can open the editor screens. The demo allows 5 checks per person per hour and 30 per server per day, since each one costs money. Accounts are kept in memory only and can disappear at any time.

Never set `DEMO_MODE` on the real site: anyone can sign in with any number.

## Configuration

Every secret is an environment variable; see [.env.example](.env.example). In production, add them in **Vercel → Project → Settings → Environment Variables**. Never commit them or paste them into chat.

| Variable | Where to get it |
|---|---|
| `SESSION_SECRET`, `PHONE_HASH_PEPPER` | Generate each with `openssl rand -base64 48`. Back up the pepper: changing it gives every contributor a new identity. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` | Twilio console → Verify → create a service |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API |
| `ANTHROPIC_API_KEY` | Claude Console (platform.claude.com) → API keys. Used for the writing assistant and the fact check |
| `CLAUDE_POLISH_MODEL` | Optional, defaults to `claude-sonnet-5-5` |
| `CLAUDE_CHECK_MODEL` | Optional, defaults to `claude-opus-5-5` |
| `FACTCHECK_PROVIDER` | Optional, defaults to `claude` (the only one so far) |
| `CRON_SECRET` | Generate a random string of letters and numbers (at least 16). Vercel sends it to the scheduled fact-check job |
| `EDITOR_IDS` | Private IDs of the editors, separated by commas. Each person finds theirs at the bottom of their "Your accounts" page |

Database: run [supabase/migrations/0001_init.sql](supabase/migrations/0001_init.sql) and then [0002_fact_checks.sql](supabase/migrations/0002_fact_checks.sql) in the Supabase SQL editor (or `supabase db push`). Host the Supabase project in a region outside the pilot countries (for example Frankfurt).

## Privacy design

Contributor safety is the top risk, so:

- **No phone numbers in our database.** Sign-in goes straight to Twilio Verify; we keep only `HMAC(number, pepper)`. We deliberately do not use Supabase's built-in phone login, because it stores the number in plain text. (Twilio itself keeps verification logs; review its data retention settings.)
- No names, emails or IP addresses are stored. IPs are used in memory for rate limiting only.
- Row Level Security is on with no policies, so the public Supabase key can read nothing; only the server uses the service role key.
- Account text is never written to server logs, and errors from Twilio are not logged because they contain the number.
- Only the account text, rough place and date are sent to the AI; never the phone number or contributor id.
- Fact-check web searches are about the public event only; the instructions forbid putting the writer's personal details or a private person's name in a query.
- Fact-check reports contain claims and short quotes from the account, so they get the same protection as accounts (no public access, deleted with the account).
- Strict headers: no referrer, no framing, no geolocation/camera/microphone, and pages are marked `noindex` during the pilot.

Known gaps before public launch: the rate limiter is in memory (move it to a shared store), and the Persian and Hebrew interface text was machine-drafted and needs review by native speakers.

## Stack

Next.js 16 (App Router, TypeScript) on Vercel, Supabase Postgres (with pgvector for the grouping step), Twilio Verify, Claude API via `@anthropic-ai/sdk`.
