-- People's Article: stories (accounts of one event, compared and published).
--
-- A story holds the claims its accounts share, the scores, one news check and
-- the published article. It never holds who wrote what: the link between an
-- account and a story lives in story_accounts and goes when the account goes.
-- Same rules as the other tables: Row Level Security on with no policies, so
-- only the server can read or write. The public pages are rendered by the
-- server, which only sends the published fields.

create table public.stories (
  id                uuid primary key default gen_random_uuid(),
  country           text not null check (country in ('IL', 'IR', 'other')),
  event_type        text not null check (char_length(event_type) <= 40),
  place             text check (char_length(place) <= 200),
  event_date        date not null,
  summary           text not null check (char_length(summary) <= 2000),
  -- [{id, role, text, versions}]
  claims            jsonb not null default '[]',
  status            text not null default 'gathering'
                    check (status in ('gathering', 'verified', 'witness_corroborated', 'held_for_review', 'not_published')),
  reasons           jsonb not null default '[]',
  -- Different people with a first-hand account. Copied from evaluation for sorting.
  people            integer not null default 0 check (people >= 0),
  evaluation        jsonb,
  -- The news check: one per story, not one per account, because it costs money.
  news_check        jsonb,
  check_state       text not null default 'none' check (check_state in ('none', 'running', 'done', 'failed')),
  checks_run        integer not null default 0 check (checks_run >= 0),
  check_started_at  timestamptz,
  article           jsonb,
  editor_decision   text not null default 'none' check (editor_decision in ('none', 'publish', 'reject')),
  -- Set while the story is public.
  published_at      timestamptz,
  log               jsonb not null default '[]',
  -- When an account last joined or an editor last decided. The scheduled job
  -- looks at stories by this, because it changes updated_at itself.
  active_at         timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index stories_event_date_idx on public.stories (event_date);
create index stories_published_idx on public.stories (published_at desc) where published_at is not null;
create index stories_active_idx on public.stories (active_at);

create table public.story_accounts (
  account_id  uuid primary key references public.accounts(id) on delete cascade,
  story_id    uuid not null references public.stories(id) on delete cascade,
  -- {"C1": "supports", "C2": "differs", "C4": "contradicts"}
  stances     jsonb not null default '{}',
  created_at  timestamptz not null default now()
);

create index story_accounts_story_idx on public.story_accounts (story_id);

-- One row per news check started, retries included. The daily limit counts
-- these, because every start can cost money. Kept if the story is deleted.
create table public.news_check_starts (
  id          bigint generated always as identity primary key,
  story_id    uuid references public.stories(id) on delete set null,
  started_at  timestamptz not null
);

create index news_check_starts_time_idx on public.news_check_starts (started_at);

-- How often comparing an account failed; it is given up on after a few tries.
alter table public.fact_checks add column compare_attempts integer not null default 0 check (compare_attempts >= 0);

-- Accounts join stories one at a time, so two accounts of one new event saved
-- together do not start two stories. Whoever holds the lock does the waiting
-- accounts; it expires on its own if that server dies.
create table public.job_locks (
  name        text primary key,
  holder      uuid,
  expires_at  timestamptz not null default '-infinity'
);
insert into public.job_locks (name) values ('compare-accounts');

alter table public.stories enable row level security;
alter table public.story_accounts enable row level security;
alter table public.news_check_starts enable row level security;
alter table public.job_locks enable row level security;
-- Intentionally no policies: deny everything except the service role.
revoke all on public.stories, public.story_accounts, public.news_check_starts, public.job_locks from anon, authenticated;
