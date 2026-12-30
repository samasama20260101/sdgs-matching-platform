// 本番と同じ順番で移行(migrations/)をすべて流した、使い捨ての DB。退会・利用停止・団体の停止のように、多くの表と trigger が
// 一緒に動く処理を、本物の関数のまま確かめるときに使う。
// 飛ばすのは、pgvector が要る 2 本(掲載台帳の埋め込み)だけ。CI の Postgres には pgvector がない。ほかの移行はこの 2 本の列に触らない
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { disposablePostgres } from './postgres'

const BASELINE = '000_baseline_schema_20261105.sql'
const NEEDS_VECTOR = ['v2_18_directory_suggest_retrieval.sql', 'v2_23_consult_embedding_bge_m3.sql']

// Supabase が用意している土台のうち、移行が触る所だけ。持ち主を分けていないので、auth の権限の確かめには使わない
const PLATFORM = `
  CREATE ROLE anon LOGIN; CREATE ROLE authenticated LOGIN; CREATE ROLE service_role LOGIN BYPASSRLS; CREATE ROLE postgres; CREATE ROLE supabase_auth_admin;
  CREATE SCHEMA extensions; GRANT USAGE ON SCHEMA extensions TO PUBLIC; CREATE EXTENSION pgcrypto WITH SCHEMA extensions; CREATE EXTENSION "uuid-ossp" WITH SCHEMA extensions;
  ALTER DATABASE postgres SET search_path = "$user", public, extensions;
  -- Supabase は、public に作った表の権限を service_role などに渡しておく。移行が外し忘れると、ここで分かる
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  CREATE SCHEMA auth; CREATE SCHEMA storage; GRANT USAGE ON SCHEMA auth, storage TO service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid'; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS 'SELECT NULL::text';
  CREATE TYPE auth.one_time_token_type AS ENUM ('confirmation_token', 'reauthentication_token', 'recovery_token', 'email_change_token_new', 'email_change_token_current', 'phone_change_token');
  CREATE TABLE auth.users (id uuid PRIMARY KEY, email varchar(255), is_sso_user boolean NOT NULL DEFAULT false, email_confirmed_at timestamptz, phone text UNIQUE, confirmation_token varchar(255), recovery_token varchar(255),
    email_change_token_new varchar(255), email_change varchar(255), email_change_sent_at timestamptz, email_change_token_current varchar(255) DEFAULT '', email_change_confirm_status smallint DEFAULT 0, phone_change text DEFAULT '',
    phone_change_token varchar(255) DEFAULT '', phone_change_sent_at timestamptz, phone_confirmed_at timestamptz, raw_user_meta_data jsonb, last_sign_in_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz);
  CREATE TABLE auth.identities (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider_id text NOT NULL, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, identity_data jsonb NOT NULL, provider text NOT NULL,
    last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz, email text GENERATED ALWAYS AS (lower(identity_data ->> 'email')) STORED, UNIQUE (provider_id, provider));
  CREATE TABLE auth.one_time_tokens (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, token_type auth.one_time_token_type NOT NULL, token_hash text NOT NULL);
  CREATE TABLE auth.flow_state (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, provider_type text NOT NULL, authentication_method text NOT NULL, code_challenge text);
  CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects (id uuid DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id), name text);
  INSERT INTO storage.buckets (id, name, public) VALUES ('case-photos', 'case-photos', false);`

// before: この名前の移行より前までで止める(前の版との違いを比べるとき)
export function loadFullSchema(db: ReturnType<typeof disposablePostgres>, before?: string): void {
  db.ok(PLATFORM)
  const files = readdirSync(join(process.cwd(), 'migrations')).filter((f) => f.startsWith('v2_') && !NEEDS_VECTOR.includes(f)).sort()
  for (const f of [BASELINE, ...files.slice(0, before ? files.indexOf(before) : undefined)]) db.migrate(f)
}
