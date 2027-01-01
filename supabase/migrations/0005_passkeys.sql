-- People's Article: passkeys, a second way to sign in that needs no number.
--
-- A contributor who signs in with a passkey has no phone number, so their
-- phone_hash is empty. That is also how such a contributor is recognised: a
-- passkey is free to make, so it does not show that they are a separate person.
--
-- A passkey row holds only what is needed to check a sign-in. The public key is
-- no secret, and nothing here says who the writer is or which device they use.

alter table public.contributors alter column phone_hash drop not null;

create table public.passkeys (
  id              text primary key check (length(id) between 1 and 1400), -- chosen by the device
  contributor_id  uuid not null references public.contributors(id) on delete cascade,
  public_key      text not null,
  -- Some devices count their sign-ins; a number that goes back means a copied key.
  counter         bigint not null default 0 check (counter >= 0)
);

create index passkeys_contributor_idx on public.passkeys (contributor_id);
-- For the daily limit on new contributors without a number.
create index contributors_no_phone_idx on public.contributors (created_at) where phone_hash is null;

alter table public.passkeys enable row level security;
revoke all on public.passkeys from anon, authenticated;
grant select, insert, update, delete on public.passkeys to service_role;
