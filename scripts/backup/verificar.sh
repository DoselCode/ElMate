#!/usr/bin/env bash
# Restaura una copia en una base VACÍA de prueba y comprueba que estén los datos.
#   bash scripts/backup/verificar.sh <carpeta con public.dump y auth.dump> <url de la base de prueba>
# No usar contra Supabase: crea roles y funciones de mentira. Para eso, ver docs/BACKUPS.md.
set -euo pipefail
dir="$1" db="$2"
sql() { psql "$db" -XAtq -v ON_ERROR_STOP=1 "$@"; }
restore() { pg_restore --dbname="$db" --no-owner --exit-on-error "$@"; }

# Lo que Supabase ya trae y la copia da por hecho
sql <<'SQL'
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role', 'authenticator', 'supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin', 'dashboard_user'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I', r); end if;
  end loop;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as 'select null::uuid';
create function auth.role() returns text language sql stable as 'select null::text';
create function auth.jwt() returns jsonb language sql stable as 'select null::jsonb';
drop schema public;
SQL

# La copia puede traer o no el "create schema public" según cómo esté configurado en el origen
if ! pg_restore --list "$dir/public.dump" | grep -q ' SCHEMA - public '; then sql -c 'create schema public'; fi
restore --section=pre-data --section=data "$dir/auth.dump"
# La clave de auth.users tiene que existir antes: public.profiles la referencia
sql -c 'alter table auth.users add constraint verificar_users_id unique (id)'
restore "$dir/public.dump"

ok="$(sql -c "select (select count(*) from public.products) > 0 and (select count(*) from public.profiles) > 0 and (select count(*) from auth.users) > 0")"
[[ "$ok" == t ]] || { echo "La copia se restauró pero le faltan productos o usuarios." >&2; exit 1; }
echo "   La copia se restaura bien"
