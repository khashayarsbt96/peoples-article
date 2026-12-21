-- People's Article: automatic fact check results (one per account).
--
-- The report holds the account's claims (with short quotes from the account),
-- the outside sources found, a verdict per claim and the outside-check result.
-- It is as sensitive as the account itself, so it lives under the same rules:
-- Row Level Security on with no policies, server access only, and it is
-- deleted together with its account.

create type public.fact_check_status as enum (
  'pending',         -- waiting to run (just saved, or over the per-person daily limit)
  'done',            -- finished; see report
  'failed',          -- the AI step failed; retried by the scheduled job
  'not_configured'   -- no AI key yet; runs once a key is set
);

create table public.fact_checks (
  account_id       uuid primary key references public.accounts(id) on delete cascade,
  status           public.fact_check_status not null default 'pending',
  attempts         integer not null default 0 check (attempts >= 0),
  provider         text check (char_length(provider) <= 100),
  submission_kind  text check (submission_kind in ('first_hand', 'news_report', 'hearsay')),
  outside_result   text check (outside_result in ('confirmed', 'partial', 'no_coverage', 'contradicted')),
  -- Status if this account were its own story; writers see a plain version of it.
  story_status     text check (story_status in ('gathering', 'verified', 'witness_corroborated', 'held_for_review')),
  report           jsonb,
  error            text check (char_length(error) <= 200),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index fact_checks_status_idx on public.fact_checks (status, created_at);

alter table public.fact_checks enable row level security;
-- Intentionally no policies: deny everything except the service role.
revoke all on public.fact_checks from anon, authenticated;
