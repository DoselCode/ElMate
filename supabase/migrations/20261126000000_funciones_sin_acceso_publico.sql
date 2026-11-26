-- ElMate · las funciones de public dejan de ser ejecutables por PUBLIC (y por lo tanto por anon).
-- Es aditivo: no cambia datos ni los permisos explícitos que usa la app.
--
-- core_schema hizo "alter default privileges in schema public revoke execute on functions from public",
-- pero en Postgres un REVOKE por schema no saca el permiso global por defecto (EXECUTE para PUBLIC en
-- toda función nueva): solo deshace un GRANT por schema. Por eso las funciones creadas después
-- (save_promotion, web_key, shop_option_match, shop_facets) quedaron ejecutables por cualquiera.
-- save_promotion valida el rol adentro (no era explotable), pero una función nueva sin esa validación lo sería.

-- 1. Lo que cree desde ahora el rol que corre las migraciones arranca sin EXECUTE para PUBLIC (anon y
--    authenticated ya no lo reciben por schema desde core_schema): hay que concederlo de forma explícita.
alter default privileges revoke execute on functions from public;

-- 2. Se saca PUBLIC de las que ya existen.
revoke execute on all functions in schema public from public;

-- 3. Lo que sí usa la web pública (anon) y el panel, explícito (ya estaba concedido así; se reafirma).
grant execute on function
  public.variant_label(jsonb, text[]), public.web_key(text),
  public.shop_option_match(text[], jsonb, text), public.shop_facets(jsonb)
  to anon, authenticated;
grant execute on function public.save_promotion(jsonb) to authenticated;
