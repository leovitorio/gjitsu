/*
 * Um Postgres em memória (PGlite) com o mínimo do Supabase em volta: papéis,
 * auth, storage e um net.http_post que só anota os pedidos. O schema.sql roda
 * inteiro nele, sem tocar no banco de verdade.
 */
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import fs from 'fs'
export async function banco(schema) {
  const db = new PGlite({ extensions: { pgcrypto, unaccent } })
  await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls; create role supabase_auth_admin;
  create schema extensions; create schema auth; create schema storage; create schema net;
  grant usage on schema public, auth, extensions to anon, authenticated, service_role;
  create table auth.users(id uuid primary key default gen_random_uuid(), email text, phone text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', encrypted_password text, email_confirmed_at timestamptz, last_sign_in_at timestamptz, banned_until timestamptz, created_at timestamptz default now(), updated_at timestamptz default now());
  create table auth.identities(id uuid default gen_random_uuid(), user_id uuid, provider text);
  create table auth.sessions(id uuid default gen_random_uuid(), user_id uuid);
  create table auth.refresh_tokens(id bigserial, user_id text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true),'')::uuid $$;
  create function auth.role() returns text language sql stable as $$ select current_setting('app.role', true) $$;
  create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now());
  alter table storage.objects enable row level security;
  create function storage.foldername(n text) returns text[] language sql immutable as $$ select string_to_array(n,'/') $$;
  create function storage.filename(n text) returns text language sql immutable as $$ select n $$;
  create schema realtime; grant usage on schema realtime to anon, authenticated, service_role;
  create table realtime.messages(id uuid default gen_random_uuid(), topic text, extension text, payload jsonb, event text, private boolean default false, inserted_at timestamptz default now());
  alter table realtime.messages enable row level security; grant select on realtime.messages to authenticated;
  create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '')::text $$;
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql as $$ insert into realtime.messages(payload, event, topic, private, extension) values ($1, $2, $3, $4, 'broadcast') $$;
  create table net.pedidos(id bigserial, url text, headers jsonb, body jsonb);
  create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ insert into net.pedidos(url,headers,body) values ($1,$4,$2) returning id $$;
  `)
  await db.exec(fs.readFileSync(schema, 'utf8'))
  return db
}
