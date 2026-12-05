-- ElMate · Instagram conectado por la API oficial de Meta (Instagram API con inicio de sesión de Instagram).
-- Es aditivo: no toca datos existentes. Los links pegados a mano (store_settings.instagram_posts) siguen
-- funcionando como respaldo cuando no hay conexión.
--
-- El token de acceso es un secreto: con él se lee la cuenta de Instagram. Por eso esta tabla no tiene
-- políticas de RLS ni permisos para anon/authenticated: solo la lee y la escribe el servidor de la web con
-- la clave de servicio (SUPABASE_SERVICE_ROLE_KEY), después de comprobar que quien conecta es admin.
-- El token dura 60 días; la web lo renueva sola antes de que venza (refreshed_at).

create table if not exists public.instagram_connection (
  id smallint primary key default 1 check (id = 1),
  access_token text not null check (char_length(access_token) between 20 and 1000),
  user_id text,
  username text,
  -- Cuándo vence el token según Instagram (aproximado hasta la primera renovación)
  expires_at timestamptz,
  -- Última vez que se renovó (o se cargó): se renueva cuando pasa una semana
  refreshed_at timestamptz not null default now(),
  connected_at timestamptz not null default now()
);

alter table public.instagram_connection enable row level security;
revoke all on public.instagram_connection from anon, authenticated;
grant select, insert, update, delete on public.instagram_connection to service_role;
