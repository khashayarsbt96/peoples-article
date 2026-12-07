-- People's Article: initial schema (Phase 1, first milestone).
--
-- Privacy rules baked into the schema:
--   * No phone numbers. contributors.phone_hash is an HMAC-SHA256 of the
--     number keyed with a server-only pepper that is NOT stored here.
--   * No names, emails or IP addresses anywhere.
--   * Row Level Security is on with no policies, so the public anon key can
--     read or write nothing. Only the server (service role key) has access.

create extension if not exists pgcrypto;
-- pgvector is used in a later step to group accounts about the same event.
create extension if not exists vector;

create table public.contributors (
  id          uuid primary key default gen_random_uuid(),
  phone_hash  text not null unique check (phone_hash ~ '^[0-9a-f]{64}$'),
  locale      text not null default 'en' check (locale in ('en', 'fa', 'he')),
  created_at  timestamptz not null default now()
);

create type public.account_status as enum (
  'submitted',      -- saved by the writer, waiting to be grouped
  'grouped',        -- attached to a story
  'withdrawn'       -- the writer took it back
);

create table public.accounts (
  id              uuid primary key default gen_random_uuid(),
  contributor_id  uuid not null references public.contributors(id) on delete cascade,
  ui_locale       text not null check (ui_locale in ('en', 'fa', 'he')),
  country         text check (country in ('IL', 'IR')),
  approx_place    text check (char_length(approx_place) <= 120),
  event_date      date,
  raw_text        text not null check (char_length(raw_text) <= 10000),
  approved_title  text check (char_length(approved_title) <= 300),
  approved_text   text not null check (char_length(approved_text) <= 20000),
  polished_by_ai  boolean not null,
  status          public.account_status not null default 'submitted',
  created_at      timestamptz not null default now()
);

create index accounts_contributor_idx on public.accounts (contributor_id);
create index accounts_country_date_idx on public.accounts (country, event_date);

alter table public.contributors enable row level security;
alter table public.accounts enable row level security;
-- Intentionally no policies: deny everything except the service role.
revoke all on public.contributors, public.accounts from anon, authenticated;
