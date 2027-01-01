# People's Article

A browser app where ordinary people write first-hand accounts of what is happening around them (war, protests, strikes, politics, the economy). An AI assistant turns each account into a clear article draft that the writer approves, and accounts about the same event are compared, checked against the news, and published as one story when enough people agree.

**Pilot:** Israel. Iran was postponed on January 1, 2027 (see [Where writers can be](#where-writers-can-be)). **Languages:** Hebrew, Persian (Farsi), English, with right-to-left layout.

## What works now (Phase 1, first milestone)

- `/en`, `/fa`, `/he` with automatic language detection, a language switcher and full RTL support.
- Phone sign-in through Telegram, which confirms the number for free (see [Sign-in](#sign-in)). SMS codes through Twilio Verify are optional. **The phone number is never stored**: only an HMAC-SHA256 hash keyed with a server-only pepper. Writers who don't want to share a number can use a passkey instead.
- Sign-in and sending accounts are closed to people connecting from Iran and the other places where Claude may not be used. They see a short explanation and can still read everything. Every other writer confirms, for each account, that they are not in one of those places.
- The writing screen: the writer types an account (optional country, rough place, date), the assistant (Claude) rewrites it in article style in the same language, lists anything unclear instead of guessing, and the writer edits and approves before it is saved. They can also keep their original text.
- "Never add facts" is enforced twice: by the assistant's instructions, and by a deterministic check that flags any number in the draft that was not in the original.

- **Comparing accounts and publishing** (see below): accounts of the same event become one story. When enough people agree and the news has been checked, the AI writes the article and it goes on the site by itself.
- **Published stories** (home page, `/[lang]/latest`, `/[lang]/stories/[id]`): the article in all three languages, how many people reported it, what news sources say, and a log of changes. Never anything about the writers. A note under the headline says an AI wrote the article from people's accounts and that it is not the owner's view; a note under every story (shorter in the lists) says that several people sent the accounts and are responsible for them, what the AI did, and that AI can make mistakes; the footer of every page explains where the stories come from, and the writing form says that writers are responsible for what they write.
- **On review** (`/[lang]/on-review`): topics still waiting for enough accounts. Shows only the kind of event, the country and the week (see [Privacy design](#privacy-design)).
- **Fake news** (`/[lang]/fake-news`): claims that at least three independent news outlets contradict, with what the outlets report instead and a note that AI wrote it, that no person checked it and that AI can make mistakes.
- **Your accounts** (`/[lang]/accounts`): each writer sees their own accounts with a plain status only (received, being compared, on hold, published). No scores, verdicts or sources, so the check can't be used to tune a story until it passes.
- **Manage** (`/[lang]/editor`): for the site's owner. Every story with its score, points, news check and article, every account, and a button to take a story or a *Fake news* entry down. There is no button to publish: nobody approves stories. Only the people listed in `EDITOR_IDS` can open it, so set that before the site opens, or nobody can take anything down.

Not yet built: merging or splitting stories by hand, and pictures.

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

## From accounts to a published story

Runs by itself in the background after each account is saved ([app/api/accounts/route.ts](app/api/accounts/route.ts)), following the [validation design](https://claude.ai/artifact/E6GU5AMsn4QzffVx14aRio). The AI reads, compares, searches and writes; plain code counts people and decides the status.

1. **Read** ([pipeline.ts](lib/factcheck/pipeline.ts)). The AI lists the checkable claims in the writer's *original* text (not the polished draft), each with a short exact quote, a role (core or detail) and how the writer knows it: *witnessed*, *reported* or *heard*. A claim whose quote cannot be found in the text is dropped. It also notes the kind of event, the town and the day.
2. **Compare** ([match.ts](lib/stories/match.ts)). Code finds the stories within two days in the same country; the AI says which one, if any, is the same event, and for each claim whether the account supports it, differs on a detail or contradicts it. With no match the account starts a new story. Accounts are placed one at a time, so two people writing at the same moment don't start two stories.
3. **Score** ([score.ts](lib/stories/score.ts)). People are counted, not accounts: a second account by the same person, or a copied text, adds nothing. A new contributor weighs 0.2 and gains weight with each earlier story the news confirmed. Agreement is measured on the main claims. Many brand-new people within a few minutes is a *spike* and is held.
4. **News check** ([claude.ts](lib/factcheck/claude.ts), [verdicts.ts](lib/factcheck/verdicts.ts)). Once enough people agree, Claude searches the approved outlets in [outlets.ts](lib/factcheck/outlets.ts) (a starter list to review) for the claims several people share. The AI proposes Confirmed, Partial, No coverage or Contradicted per claim; code keeps only sources that really were found and are on the list, and applies the rules (state media counts only for what officials said, and so on).
5. **Publish** ([decide.ts](lib/stories/decide.ts), [article.ts](lib/stories/article.ts)). The AI writes the article from the shared points only, in all three languages. Nobody reads it first, so the text is checked ([textCheck.ts](lib/stories/textCheck.ts)): code looks for numbers that no account gave, and a second AI, which sees only the text, looks for private people. A fault gets one rewrite. If it is still there, the story stays off the site, and the article is written again a day later, three times at most.

**No editor.** Since January 1, 2027 no person approves anything. Whatever used to wait for an editor now stays off the site until the rules are met:

| Status | When |
|---|---|
| Gathering | Not enough people yet, or they share too little |
| Verified (published) | 15 new people with a confirmed phone number (weight 3), at least 70% agreement, and the news confirms it |
| Witness-corroborated (published, labelled "Not yet confirmed by any outside source") | 30 new people with a confirmed phone number (weight 6), at least 70% agreement, and the news has nothing or only part of it |
| Held back (not published) | Someone was hurt or killed and the news hasn't confirmed it, agreement is under 50%, the news says otherwise, a spike, or an article that failed its text check |
| Not published | The owner took it down |

- **Deaths and injuries.** One account that reports them is enough for this rule. The news must confirm the event *and* every shared claim about the harm: news of a protest doesn't confirm that someone died there. The writing AI never gets an unconfirmed death or injury.
- **Private people.** The reading AI leaves their names out of the claims, so they don't reach the news search or the writing AI. The text check above is the second barrier.
- **Passkey writers.** Anyone can make many passkeys, so they never change a story that enough people with a confirmed number carry: not its count, agreement, spike or wording. If there are too few confirmed people, everyone is counted together, and the story needs 30 people *and* news confirmation (`minPeopleWithPasskeys`). These stories can use at most half of the day's news checks.
- **Waiting for the news.** A story the news hasn't confirmed is checked again after 1, 3 and 7 more days (`CHECK_RULES`), then no more.

**When the news says otherwise** ([falseReport.ts](lib/stories/falseReport.ts)). If one approved outlet contradicts a main claim and no other supports it, the story stays off the site. If at least three independent news outlets do (`MIN_OUTLETS_AGAINST`; copies of one agency report count once, rights groups and state media don't count), the AI writes a short text for the *Fake news* page, and it is listed by itself: the claim, and what the outlets report. An outlet that only passes on an official denial is not a contradiction. "No coverage" is never treated as false, and neither is a wrong detail in a story that is otherwise right. The text is stored with the news check it rests on, so a newer check always drops it. It passes the same text check as an article.

**After publishing.** More accounts never take a published story down, so that a flood of false ones can't remove a true story; the *Manage* page shows what changed. News outlets that contradict it do take it down, and it comes back by itself if a later check confirms it. The owner can take any story down at any time. It then stays down until they hand it back to the rules.

The thresholds are in `STATUS_RULES` ([status.ts](lib/factcheck/status.ts)) and `STORY_RULES` ([score.ts](lib/stories/score.ts)).

Two fixes from the first hand-run test (the Hormuz story, kept as a test case in [tests/factcheck/hormuz.test.ts](tests/factcheck/hormuz.test.ts)):

- **A pasted news report is not a witness.** If the writer witnessed none of the claims, the account is a *news report* (or *hearsay*) and adds nothing to the witness count. The outlets and links it names are passed to the research step as leads to look up; the pasted text itself is never evidence.
- **Copies count once.** Every source is traced to its origin: the news agency it reprints (spotted by the AI and by agency names in English, Persian and Hebrew, such as "(AFP)" or "خبرگزاری فرانسه"), otherwise the outlet itself. Confirmation counts independent origins, so four reprints of one AFP story count as one.

**When it runs.** Right after saving, for up to 10 accounts per person per day. A scheduled job ([app/api/cron/factcheck/route.ts](app/api/cron/factcheck/route.ts), daily in [vercel.json](vercel.json)) catches up: accounts that failed or were saved before an AI key was set, news checks to repeat (1, 3 and 7 days after one that didn't confirm the story, at most 4 per story), and articles still to be written. It needs `CRON_SECRET`.

**Cost.** Reading and comparing run for every account, on a cheaper model. The expensive part, the news check, runs once per story and only after enough people agree. Rough estimates, not measured yet: $0.02 to $0.04 per account, $0.50 to $1.50 per news check, $0.05 to $0.10 per article. `MAX_NEWS_CHECKS_PER_DAY` (default 10) caps the checks; set a monthly spending limit in the Claude Console as well.

**Who sees what.** Writers see only a plain status on their "Your accounts" page ([lib/factcheck/writerStatus.ts](lib/factcheck/writerStatus.ts)). Readers see the article, the number of people, the news sources and the change log ([lib/stories/public.ts](lib/stories/public.ts)). The owner sees everything on the *Manage* page. To give someone access to it, they sign in, copy the private ID shown at the bottom of their "Your accounts" page, and you add it to `EDITOR_IDS` in Vercel (several IDs separated by commas), then redeploy.

**Swapping the AI.** The app only needs the interfaces in [ai.ts](lib/factcheck/ai.ts): a model that returns JSON matching a schema, and a search that returns notes plus sources. To use a self-hosted open model later, implement both (the search on top of a news search service) and return them from [provider.ts](lib/factcheck/provider.ts); prompts, rules and tests stay the same. The tests already run the whole pipeline on a pretend provider.

## Demo link (no keys needed)

To look at the site before any service is set up, deploy it on Vercel with a single environment variable, `DEMO_MODE=true`. In demo mode nothing is stored, and a banner on every page says so. No SMS is sent: the sign-in page says to use any number and the code `000000`, next to the Telegram button if Telegram is set up. It starts with six made-up example stories, clearly marked ([lib/stories/example.ts](lib/stories/example.ts)): two published, one on the *Fake news* page, and three still gathering (two are on the *On review* page; the third has too few people to be listed). If `ANTHROPIC_API_KEY` is also set, the real AI drafts are used; otherwise the draft is the writer's own text.

With `ANTHROPIC_API_KEY` set, the demo link also runs the fact check while the writer waits (1 to 3 minutes) and shows the full claim-by-claim result under the saved account ([app/api/factcheck/preview/route.ts](app/api/factcheck/preview/route.ts)), so the check can be tried out. Everyone signed in on the demo link can open the *Manage* page. The demo allows 5 checks per person per hour and 30 per server per day, since each one costs money. Accounts are kept in memory only and can disappear at any time.

Never set `DEMO_MODE` on the real site: anyone can sign in with any number.

## Where writers can be

Anthropic's [supported-regions policy](https://www.anthropic.com/legal/supported-regions) doesn't allow Claude to be used by people who are in a country missing from its list, and its support answered on January 1, 2027 that text written in Iran can't go to Claude, even through a server elsewhere. So:

- **The check** ([lib/location.ts](lib/location.ts)). Vercel works out the country from the connection ([`x-vercel-ip-country`](https://vercel.com/docs/headers/request-headers#x-vercel-ip-country)). Every sign-in route and every route that takes a writer's text asks `canWriteHere()` before it reads the request, so nothing typed there reaches the AI or the database. If the country is missing, the answer is no. On your own computer, where nobody sets it, the answer is yes.
- **The rule** is about where someone is now, not their nationality or phone number. An Iranian number works from anywhere that is open.
- **Which places.** Everything missing from Anthropic's list on January 1, 2027: Iran, Afghanistan, Belarus, China with Hong Kong and Macao, Cuba, Kosovo, Myanmar, North Korea, Russia, Syria, Venezuela, Western Sahara, Yemen, and the regions of Ukraine that the policy names.
- **The writer's word.** The country of a connection can be wrong, and a VPN hides the real one. So the form also asks each writer to confirm that they are not in one of these places, and the server refuses an account without it.
- **What is kept:** nothing. The country is neither stored nor logged, and the confirmation isn't stored either: an account that exists passed both checks.
- **Reading** stays open to everyone. We found nothing in Anthropic's or Vercel's terms that says otherwise (read January 1, 2027; the lawyer should confirm it).

Anthropic hasn't confirmed in writing yet that this is enough.

**Opening Iran later** needs an AI that may be used there, a host whose sites open there, and a lawyer's advice. Then: connect that AI for the draft ([lib/polish.ts](lib/polish.ts)) and the checks ([provider.ts](lib/factcheck/provider.ts)), remove `IR` from `CLOSED` in [lib/location.ts](lib/location.ts), add it to `pilotCountries` in [lib/i18n/config.ts](lib/i18n/config.ts), and change the texts (`home.pilot`, `write.place` and `PLACE_CLOSED` in [lib/i18n](lib/i18n)). The database already accepts Iran. Keep Claude away from those accounts for as long as its rules stay the same.

## Sign-in

Writers choose one of two ways. Telegram shows that they have a real phone number, which is what makes counting people meaningful. A passkey tells us nothing about them, so stories from passkey writers need stronger proof.

- **Telegram** ([lib/telegram.ts](lib/telegram.ts)), the main way: [Log in with Telegram](https://core.telegram.org/bots/telegram-login) gives us the number Telegram has already confirmed. It is free and works for Israeli and Iranian numbers. We ask for the number only. In BotFather, open the bot's *Login Widget* and register both `https://YOUR-SITE` and `https://YOUR-SITE/api/auth/telegram/callback`.
- **Passkeys** ([lib/passkeys.ts](lib/passkeys.ts)), without a number: see [Passkeys](#passkeys).
- **SMS codes** ([lib/otp.ts](lib/otp.ts)), optional: Twilio Verify. [Twilio has blocked all messages to Iran since March 15, 2025](https://www.twilio.com/en-us/guidelines/ir/sms), so this cannot be the only way in. The SMS form is hidden until the three Twilio settings exist.

Telegram and SMS produce the same hash, so one number is one contributor however they sign in. With the Telegram settings present, the Telegram button also appears in demo mode, so it can be tried before the site opens.

To add another way to confirm a number, write a module that ends with a confirmed `+`-number, then hash it and create the session as [the Telegram callback](app/api/auth/telegram/callback/route.ts) does, and add its button to [the sign-in page](app/[lang]/login/page.tsx).

Telegram is blocked inside Iran, so the site needs another main way to sign in there before it opens to Iran. Telegram itself knows that a writer signed in here. Anonymous +888 numbers bought from Telegram are accepted, like other virtual numbers.

**What a sign-in leaves on the writer's phone** (seen on a real sign-in, January 1, 2027): a message in the official Telegram chat naming the site and the bot, with the browser, IP address and city, and a session called *Telegram Widgets* under Settings → Devices, which does not name the site. The sign-in page warns about both and says how to remove them.

**What Telegram sends us.** We request only `openid phone`, the least that gives a number. Telegram sends the name, username, picture and account ID anyway (seen January 1, 2027), although [its documentation](https://core.telegram.org/bots/telegram-login) puts them under a separate `profile` scope, and describes no way to leave them out. [lib/telegram.ts](lib/telegram.ts) passes on the number and drops the rest, so none of it reaches the database, a cookie or the logs; [a test](tests/telegram.test.ts) checks this. To see what arrives now, sign in while demo mode is on and look for `telegram: fields received` in the Vercel logs: it lists field names, never values.

### Passkeys

The writer's device makes a key pair and unlocks it with a fingerprint, face or screen lock. We store a random key id, the public key, a sign-in counter, the language and the sign-up time. We ask for no name, number, email or device model. The device lists the passkey under a random label such as *Writer 7K2F*, which we don't store.

- **How they are marked.** A passkey writer has no `phone_hash` in `contributors`. The owner sees a *Passkey* mark on their accounts.
- **How they count.** One person can make any number of passkeys, so a story that needs these accounts is published only if 30 people agree and news outlets confirm it (see [From accounts to a published story](#from-accounts-to-a-published-story)).
- **Limits.** All passkey writers together share two daily limits, counted in the database, because every account costs AI money: `MAX_NEW_PASSKEYS_PER_DAY` and `MAX_PASSKEY_READS_PER_DAY`. Article drafts are limited per writer and per connection, in memory only, so also set a monthly spend limit in the Claude Console.
- **What it leaves on the writer's device.** An entry with this website's name in the saved passwords ([Apple](https://support.apple.com/en-gu/104955), [Google](https://support.google.com/chrome/answer/13168025)), which may be copied to the writer's Apple or Google account. Unlike Telegram's message, it can't be deleted without losing the account, because there is no other way back in.
- **Passkeys belong to the web address.** If the site moves to another address, existing passkeys stop working there, so choose the final address before real writers join. [Related origins](https://web.dev/articles/webauthn-related-origin-requests) can soften a later move, but not in every browser, and only while the old address stays online.

## Configuration

Every secret is an environment variable; see [.env.example](.env.example). In production, add them in **Vercel → Project → Settings → Environment Variables**. Never commit them or paste them into chat.

| Variable | Where to get it |
|---|---|
| `SESSION_SECRET`, `PHONE_HASH_PEPPER` | Generate each with `openssl rand -base64 48`. Back up the pepper: changing it gives every contributor a new identity. |
| `TELEGRAM_CLIENT_ID`, `TELEGRAM_CLIENT_SECRET` | @BotFather in Telegram → your bot → Login Widget |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` | Optional, for SMS codes. Twilio console → Verify → create a service |
| `SUPABASE_URL` | Supabase → **Connect** (top of the project page) → Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Settings → API Keys → **Secret key** (starts with `sb_secret_`). It replaces the older `service_role` key, which Supabase is retiring in early 2027 |
| `ANTHROPIC_API_KEY` | Claude Console (platform.claude.com) → API keys. Used for the writing assistant and the fact check |
| `CLAUDE_POLISH_MODEL` | Optional, defaults to `claude-sonnet-5-5` |
| `CLAUDE_READ_MODEL` | Optional, reads and compares accounts, defaults to `claude-sonnet-5-6` |
| `CLAUDE_CHECK_MODEL` | Optional, checks the news and writes the article, defaults to `claude-opus-5-5` |
| `MAX_NEWS_CHECKS_PER_DAY` | Optional, defaults to `10` |
| `FACTCHECK_PROVIDER` | Optional, defaults to `claude` (the only one so far) |
| `MAX_NEW_PASSKEYS_PER_DAY` | Optional, new passkey writers in 24 hours, defaults to `100` |
| `MAX_PASSKEY_READS_PER_DAY` | Optional, accounts from passkey writers read right away in 24 hours, defaults to `100` |
| `CRON_SECRET` | Generate a random string of letters and numbers (at least 16). Vercel sends it to the scheduled job |
| `EDITOR_IDS` | Private IDs of the people who can take stories down, separated by commas. Needed before the site opens. Each person finds theirs at the bottom of their "Your accounts" page |

Database: run [0001_init.sql](supabase/migrations/0001_init.sql), [0002_fact_checks.sql](supabase/migrations/0002_fact_checks.sql), [0003_stories.sql](supabase/migrations/0003_stories.sql), [0004_server_access.sql](supabase/migrations/0004_server_access.sql) and [0005_passkeys.sql](supabase/migrations/0005_passkeys.sql), in that order, in the Supabase SQL editor (or `supabase db push`). When creating the project, leave **Enable Data API** on, because the server talks to the database through it. Host the Supabase project in a region outside the pilot countries (for example Frankfurt).

**Checking the connection.** `/api/db-check?key=...` shows a short report: it saves a made-up account, story and passkey with the site's own code, reads them back and deletes them. It uses the real database even in demo mode, which otherwise ignores it. Only the link with the right key runs it; [the route](app/api/db-check/route.ts) holds the key's SHA-256 and says how to change it. Use it after changing a key, or to see whether a free Supabase project has gone to sleep.

## Privacy design

Contributor safety is the top risk, so:

- **No phone numbers in our database.** Telegram (or Twilio Verify) confirms the number; we keep only `HMAC(number, pepper)`. We deliberately do not use Supabase's built-in phone login, because it stores the number in plain text. (Twilio itself keeps verification logs; review its data retention settings.)
- No names, emails or IP addresses are stored. IPs are used in memory for rate limiting only.
- Row Level Security is on with no policies, so the public Supabase key can read nothing; only the server uses the secret (service role) key.
- The country of a writer's connection is looked at to apply [the location rule](#where-writers-can-be), and never stored or logged.
- Account text is never written to server logs, and errors from Telegram and Twilio are not logged because they can contain the number.
- Only the account text, rough place and date are sent to the AI; never the phone number or contributor id.
- Fact-check web searches are about the public event only; the instructions forbid putting the writer's personal details or a private person's name in a query.
- Published pages are built from a fixed list of fields, with no link to the accounts or who wrote them ([lib/stories/public.ts](lib/stories/public.ts)).
- The *On review* page is vague on purpose, because those people took a risk and nothing is published yet. It never shows the town, the exact day, the number of people or any text. A topic is listed only from 5 people on (`TOPIC_MIN_PEOPLE`), similar topics share one line, and topics where someone was hurt or a private person is named are never listed.
- Fact-check reports contain claims and short quotes from the account, so they get the same protection as accounts (no public access, deleted with the account).
- Strict headers: no referrer, no framing, no geolocation/camera/microphone, and pages are marked `noindex` during the pilot.

Known gaps before public launch: the rate limiter is in memory (move it to a shared store), and the Persian and Hebrew interface text was machine-drafted and needs review by native speakers.

## Stack

Next.js 16 (App Router, TypeScript) on Vercel, Supabase Postgres, Telegram sign-in (Twilio Verify optional), Claude API via `@anthropic-ai/sdk`.
