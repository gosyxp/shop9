-- Apply only to a fresh, dedicated local PostgreSQL database.
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create schema storage;
create table storage.buckets (
  id text primary key, name text not null, public boolean not null,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null
);
alter table storage.objects enable row level security;
grant usage on schema auth, storage, public to authenticated;
grant execute on function auth.uid() to authenticated;

