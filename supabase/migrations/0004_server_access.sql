-- People's Article: give the server access to its tables.
--
-- Supabase projects created since mid-2026 no longer hand out table access by
-- itself, not even to the service role (https://supabase.com/changelog/45329).
-- Row Level Security being bypassed is not enough: without these grants every
-- query fails with "permission denied for table ...". On older projects they
-- change nothing.
--
-- Only the service role gets access. anon and authenticated (the public keys)
-- stay locked out, as in the earlier migrations. A new table needs its own
-- grant like these.

grant usage on schema public to service_role;

grant select, insert, update, delete on
  public.contributors,
  public.accounts,
  public.fact_checks,
  public.stories,
  public.story_accounts,
  public.news_check_starts,
  public.job_locks
to service_role;
