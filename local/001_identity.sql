create table local_control.users (
  id uuid primary key references auth.users(id) on delete restrict,
  email text not null unique check (email = lower(email)),
  password_hash text not null,
  active boolean not null default true,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  password_changed_at timestamptz not null default now()
);
create table local_control.sessions (
  token_hash text primary key,
  user_id uuid not null references local_control.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  terminal_id text
);
create index sessions_active_user on local_control.sessions(user_id,expires_at)
  where revoked_at is null;
create table local_control.access_log (
  id bigint generated always as identity primary key,
  user_id uuid references local_control.users(id),
  email text not null,
  result text not null check (result in ('success','failure','locked','logout')),
  terminal_id text,
  created_at timestamptz not null default now()
);
revoke all on schema local_control from public, authenticated;
revoke all on all tables in schema local_control from public, authenticated;

