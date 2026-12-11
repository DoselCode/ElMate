#!/usr/bin/env bash
# Copia diaria de ElMate a Cloudflare R2 (ver docs/BACKUPS.md). La corre .github/workflows/backup.yml.
#   1. pg_dump de los datos (esquema public) y de los usuarios del panel (auth).
#   2. Restaura la copia en una base vacía: si no se puede restaurar, falla y no se sube.
#   3. Sube la copia, baja las fotos nuevas y recién al final borra las copias viejas.
# El repositorio es público: acá no se imprimen claves, datos ni cantidades del negocio.
set -euo pipefail

: "${SUPABASE_DB_URL:?Falta el secreto SUPABASE_DB_URL}"
: "${R2_ACCESS_KEY_ID:?Falta el secreto R2_ACCESS_KEY_ID}"
: "${R2_SECRET_ACCESS_KEY:?Falta el secreto R2_SECRET_ACCESS_KEY}"
: "${R2_ENDPOINT:?}" "${R2_BUCKET:?}" "${SUPABASE_URL:?}" "${VERIFY_DB_URL:?}"
KEEP_DAYS="${KEEP_DAYS:-30}"
# Aunque sean viejas, siempre quedan al menos estas copias
KEEP_MIN="${KEEP_MIN:-7}"

if [[ "$SUPABASE_DB_URL" == *:6543/* ]]; then
  echo "SUPABASE_DB_URL usa el puerto 6543, que no sirve para copias: usar la conexión 'Session pooler' (puerto 5432)." >&2
  exit 1
fi
# Los parámetros que agrega Vercel (?supa=...) no los entiende pg_dump
DB="${SUPABASE_DB_URL%%\?*}?sslmode=${DB_SSLMODE:-require}"

export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" AWS_DEFAULT_REGION=auto
# R2 no soporta los checksums que las versiones nuevas de aws mandan por defecto
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
r2() { aws --endpoint-url "$R2_ENDPOINT" "$@"; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
name="elmate-$(date -u +%Y-%m-%d-%H%M)"
mkdir "$work/$name"

echo "1/5 Copiando la base"
pg_dump "$DB" --format=custom --no-owner --schema=public --file="$work/$name/public.dump"
pg_dump "$DB" --format=custom --no-owner --no-privileges --table=auth.users --table=auth.identities --file="$work/$name/auth.dump"

echo "2/5 Probando que la copia se puede restaurar"
bash "$(dirname "$0")/verificar.sh" "$work/$name" "$VERIFY_DB_URL"

echo "3/5 Subiendo la copia"
tar -C "$work" -czf "$work/$name.tar.gz" "$name"
r2 s3 cp "$work/$name.tar.gz" "s3://$R2_BUCKET/base/$name.tar.gz" --only-show-errors

echo "4/5 Copiando fotos y videos nuevos"
# Solo se suma lo que falta o cambió de tamaño: una foto borrada por error en la web sigue en la copia
r2 s3api list-objects-v2 --bucket "$R2_BUCKET" --prefix "fotos/" --output json > "$work/r2.json"
[[ -s "$work/r2.json" ]] || echo '{}' > "$work/r2.json"
jq -r '.Contents[]? | "\(.Size)\t\(.Key | ltrimstr("fotos/"))"' "$work/r2.json" | LC_ALL=C sort > "$work/have.txt"
psql "$DB" -XAtq -v ON_ERROR_STOP=1 -F $'\t' -c \
  "select metadata->>'size', bucket_id || '/' || name from storage.objects where bucket_id in ('product-images', 'web-media') and metadata is not null" \
  | LC_ALL=C sort > "$work/want.txt"
failed=0
while IFS=$'\t' read -r _ path; do
  url="$SUPABASE_URL/storage/v1/object/public/$(jq -rn --arg p "$path" '$p | split("/") | map(@uri) | join("/")')"
  if curl -fsS --retry 3 -o "$work/file" "$url"; then
    r2 s3 cp "$work/file" "s3://$R2_BUCKET/fotos/$path" --only-show-errors
  else
    failed=1
  fi
done < <(LC_ALL=C comm -13 "$work/have.txt" "$work/want.txt")

echo "5/5 Borrando copias de más de $KEEP_DAYS días"
limit="elmate-$(date -u -d "$KEEP_DAYS days ago" +%Y-%m-%d)"
r2 s3api list-objects-v2 --bucket "$R2_BUCKET" --prefix "base/elmate-" --output json \
  | jq -r '.Contents[]?.Key' | LC_ALL=C sort -r | tail -n "+$((KEEP_MIN + 1))" \
  | while read -r key; do
      if [[ "${key#base/}" < "$limit" ]]; then r2 s3 rm "s3://$R2_BUCKET/$key" --only-show-errors; fi
    done

if [[ "$failed" == 1 ]]; then
  echo "La base se guardó bien, pero no se pudieron copiar algunas fotos." >&2
  exit 1
fi
echo "Listo: base/$name.tar.gz"
