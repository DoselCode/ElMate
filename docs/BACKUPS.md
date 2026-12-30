# Copias de seguridad

Todas las noches (04:17 de Argentina, puede demorarse unos minutos) GitHub Actions copia ElMate a un espacio privado de Cloudflare R2: `elmate-backups`.

| Carpeta | Qué tiene | Cuánto dura |
| --- | --- | --- |
| `base/` | Un archivo por día con todos los datos (productos, stock, ventas, caja, promos) y los usuarios del panel | 30 días. Nunca quedan menos de 7 copias, aunque el proceso se corte |
| `fotos/` | Fotos y videos de la web | No se borran. Si una foto se borra en el panel, sigue acá |

Cada copia se restaura en una base vacía antes de subirla: si no se puede restaurar, el proceso falla y GitHub le avisa por mail a quien lo configuró.

- Proceso: `.github/workflows/backup.yml` y `scripts/backup/`.
- El repositorio es público: las claves van solo en *Secrets* de GitHub, y las copias nunca se guardan en GitHub.
- El espacio `doselcode-backups` es del servidor viejo (Coolify). Este proceso no lo toca.

## Configuración (una sola vez)

En GitHub: repositorio → **Settings → Secrets and variables → Actions → New repository secret**.

| Secreto | De dónde sale |
| --- | --- |
| `R2_ACCESS_KEY_ID` y `R2_SECRET_ACCESS_KEY` | Cloudflare → R2 → **Manage API Tokens → Create Account API token**. Permiso **Object Read & Write**, solo para el bucket `elmate-backups`. Se muestran una única vez |
| `SUPABASE_DB_URL` | Supabase → proyecto → **Connect → Session pooler** (puerto 5432). Reemplazar `[YOUR-PASSWORD]`, corchetes incluidos, por la contraseña de la base (no la de la cuenta de Supabase). Si tiene símbolos como `@`, `#` o `/`, van codificados (`@` es `%40`) |

La conexión tiene que ser la de `pooler.supabase.com` con puerto **5432**: la directa (`db.….supabase.co`) no funciona desde GitHub y la del puerto 6543 no sirve para copias.

Si se cambia la contraseña de la base, hay que actualizar también `SUPABASE_DB_URL`: si no, las copias empiezan a fallar. Estas claves no se cargan en Vercel; las usa solo GitHub Actions.

## Hacer una copia ahora

GitHub → **Actions → Backup diario → Run workflow**. Conviene antes de una migración o de borrar datos.

## Restaurar

Para técnicos. Restaurar siempre en un **proyecto nuevo de Supabase** y recién después apuntar la web ahí; así no se pierde lo que haya en el actual. Estos pasos se probaron contra Postgres 17, todavía no contra un proyecto nuevo de Supabase.

1. Bajar de R2 el archivo de `base/` del día que se necesita y descomprimirlo: `tar -xzf elmate-AAAA-MM-DD-HHMM.tar.gz`.
2. Con las herramientas de Postgres 17 y la conexión *Session pooler* del proyecto nuevo en `$DB` (sin correr las migraciones antes):

   ```bash
   pg_restore -d "$DB" --data-only --no-owner --schema=auth --table=users auth.dump
   pg_restore -d "$DB" --data-only --no-owner --schema=auth --table=identities auth.dump
   pg_restore -d "$DB" --no-owner public.dump
   ```

   Son esperables los avisos de que `public` ya existe y de permisos por defecto de `supabase_admin`. Cualquier otro error hay que mirarlo.
3. En el SQL Editor, lo que no vive en `public`:

   ```sql
   create trigger on_auth_user_created after insert on auth.users
     for each row execute function public.handle_new_user();
   ```

   y después `supabase/migrations/20261002000001_storage.sql` y `20261125000001_storage_videos.sql`.
4. Subir `fotos/product-images` y `fotos/web-media` a los buckets con el mismo nombre. Las direcciones guardadas en la base tienen el proyecto viejo adentro: hay que reemplazarlas por las del nuevo.
5. Cambiar las variables de Supabase en Vercel y hacer un redeploy.
