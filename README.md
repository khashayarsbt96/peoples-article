# People's Article

A browser app where ordinary people write first-hand accounts of what is happening around them (war, protests, strikes, politics, the economy). An AI assistant turns each account into a clear article draft that the writer approves, and accounts about the same event are later compared and validated before anything is published.

**Pilot:** Israel and Iran. **Languages:** Hebrew, Persian (Farsi), English, with right-to-left layout.

## What works now (Phase 1, first milestone)

- `/en`, `/fa`, `/he` with automatic language detection, a language switcher and full RTL support.
- Phone sign-in with a one-time SMS code (Twilio Verify). **The phone number is never stored**: only an HMAC-SHA256 hash keyed with a server-only pepper.
- The writing screen: the writer types an account (optional country, rough place, date), the assistant (Claude) rewrites it in article style in the same language, lists anything unclear instead of guessing, and the writer edits and approves before it is saved. They can also keep their original text.
- "Never add facts" is enforced twice: by the assistant's instructions, and by a deterministic check that flags any number in the draft that was not in the original.

Not yet built (next steps in the plan): claim extraction, grouping into stories, the editor screen, the public story page.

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

## Demo link (no keys needed)

To look at the site before any service is set up, deploy it on Vercel with a single environment variable, `DEMO_MODE=true`. In demo mode no SMS is sent (sign in with any number and the code `000000`), nothing is stored, and a banner on every page says so. If `ANTHROPIC_API_KEY` is also set, the real AI drafts are used; otherwise the draft is the writer's own text.

Never set `DEMO_MODE` on the real site: anyone can sign in with any number.

## Configuration

Every secret is an environment variable; see [.env.example](.env.example). In production, add them in **Vercel → Project → Settings → Environment Variables**. Never commit them or paste them into chat.

| Variable | Where to get it |
|---|---|
| `SESSION_SECRET`, `PHONE_HASH_PEPPER` | Generate each with `openssl rand -base64 48`. Back up the pepper: changing it gives every contributor a new identity. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` | Twilio console → Verify → create a service |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API |
| `ANTHROPIC_API_KEY` | console.anthropic.com → API keys |
| `CLAUDE_POLISH_MODEL` | Optional, defaults to `claude-sonnet-5-5` |

Database: run [supabase/migrations/0001_init.sql](supabase/migrations/0001_init.sql) in the Supabase SQL editor (or `supabase db push`). Host the Supabase project in a region outside the pilot countries (for example Frankfurt).

## Privacy design

Contributor safety is the top risk, so:

- **No phone numbers in our database.** Sign-in goes straight to Twilio Verify; we keep only `HMAC(number, pepper)`. We deliberately do not use Supabase's built-in phone login, because it stores the number in plain text. (Twilio itself keeps verification logs; review its data retention settings.)
- No names, emails or IP addresses are stored. IPs are used in memory for rate limiting only.
- Row Level Security is on with no policies, so the public Supabase key can read nothing; only the server uses the service role key.
- Account text is never written to server logs, and errors from Twilio are not logged because they contain the number.
- Only the account text, rough place and date are sent to the AI; never the phone number or contributor id.
- Strict headers: no referrer, no framing, no geolocation/camera/microphone, and pages are marked `noindex` during the pilot.

Known gaps before public launch: the rate limiter is in memory (move it to a shared store), and the Persian and Hebrew interface text was machine-drafted and needs review by native speakers.

## Stack

Next.js 16 (App Router, TypeScript) on Vercel, Supabase Postgres (with pgvector for the grouping step), Twilio Verify, Claude API via `@anthropic-ai/sdk`.
