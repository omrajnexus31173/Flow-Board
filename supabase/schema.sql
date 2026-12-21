-- Flow Board — Supabase (Postgres) schema
-- Run this in the Supabase SQL editor (or `supabase db push`) for a fresh
-- project. It is idempotent: safe to re-run.
--
-- Tables mirror the former Mongoose models:
--   user       -> public.users
--   session    -> public.sessions
--   org        -> public.orgs
--   orgMember  -> public.org_members
--   board      -> public.boards
--   card       -> public.cards
--
-- Row Level Security is enabled with NO policies: the backend connects with
-- the service-role key (which bypasses RLS), and the anon/publishable key
-- gets no access at all. Never expose the service-role key to the browser.

create table if not exists public.users (
  id         uuid primary key default gen_random_uuid(),
  username   text not null unique check (char_length(username) between 3 and 30),
  email      text not null unique,
  password   text not null,
  role       text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sessions (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.users (id) on delete cascade,
  refresh_token_hash text not null,
  ip                 text not null default 'unknown',
  user_agent         text not null default 'unknown',
  revoked            boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists sessions_user_idx on public.sessions (user_id, revoked);

create table if not exists public.orgs (
  id          uuid primary key default gen_random_uuid(),
  org_name    text not null check (char_length(org_name) <= 80),
  description text not null default '',
  created_by  uuid not null references public.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (org_name, created_by)
);

create table if not exists public.org_members (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.orgs (id) on delete cascade,
  user_id    uuid not null references public.users (id) on delete cascade,
  role       text not null default 'user' check (role in ('user', 'admin')),
  username   text,
  created_at timestamptz not null default now(),
  unique (org_id, user_id)
);
create index if not exists org_members_user_idx on public.org_members (user_id, org_id);
create index if not exists org_members_org_idx on public.org_members (org_id);

create table if not exists public.boards (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text not null default '',
  org_id      uuid not null references public.orgs (id) on delete cascade,
  created_by  uuid not null references public.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists boards_org_idx on public.boards (org_id);

create table if not exists public.cards (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  description text not null default '',
  status      text not null default 'up_next' check (status in ('up_next', 'in_progress', 'done')),
  board_id    uuid not null references public.boards (id) on delete cascade,
  created_by  uuid not null references public.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists cards_board_status_idx on public.cards (board_id, status);

-- Keep updated_at current on UPDATEs.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists users_set_updated_at on public.users;
create trigger users_set_updated_at
  before update on public.users
  for each row execute function public.set_updated_at();

drop trigger if exists sessions_set_updated_at on public.sessions;
create trigger sessions_set_updated_at
  before update on public.sessions
  for each row execute function public.set_updated_at();

drop trigger if exists orgs_set_updated_at on public.orgs;
create trigger orgs_set_updated_at
  before update on public.orgs
  for each row execute function public.set_updated_at();

drop trigger if exists boards_set_updated_at on public.boards;
create trigger boards_set_updated_at
  before update on public.boards
  for each row execute function public.set_updated_at();

drop trigger if exists cards_set_updated_at on public.cards;
create trigger cards_set_updated_at
  before update on public.cards
  for each row execute function public.set_updated_at();

-- Backend uses the service-role key only; anon key gets nothing.
alter table public.users enable row level security;
alter table public.sessions enable row level security;
alter table public.orgs enable row level security;
alter table public.org_members enable row level security;
alter table public.boards enable row level security;
alter table public.cards enable row level security;
