# El Mate

Landing + catálogo web + sistema de stock/caja en un solo proyecto.

**Stack:** Next.js 16 (App Router) · TypeScript · Tailwind v4 · Supabase (Postgres + Auth + Storage) · Zod · Vitest.

## Estado

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Modelo de datos + panel de stock (inventario, variantes, ingresos, ajustes, movimientos) | ✅ |
| 2 | Punto de venta, ventas, caja (arqueo/cierre), ticket | Modelado en la base y probado; falta la interfaz |
| 3 | Web pública (Diseño 2 de Figma): home, tienda, producto, carrito → WhatsApp, "Datos del local" | ✅ probada en modo demo; falta probar contra Supabase |

## Puesta en marcha

1. Crear un proyecto en [Supabase](https://supabase.com).
2. **Authentication → Sign In / Providers → desactivar "Allow new users to sign up"**. Los usuarios los crea el administrador; el primer usuario creado queda como `admin` y los siguientes como `empleado`.
3. Aplicar las migraciones, en orden, desde el SQL Editor (o con la CLI: `supabase link` + `supabase db push`):
   - `supabase/migrations/20261002000000_core_schema.sql`
   - `supabase/migrations/20261002000001_storage.sql`
   - `supabase/migrations/20261002000002_stock_views.sql`
   - `supabase/migrations/20261016000000_web_publica.sql`
   - `supabase/migrations/20261016000001_fix_search_path.sql`
   - `supabase/migrations/20261018000000_lista_de_precios_y_ventas.sql`
   - `supabase/migrations/20261021000000_descuentos.sql`
   - `supabase/migrations/20261022000000_web_sin_precio_cero.sql`
   - `supabase/migrations/20261031000000_web_configurable.sql`
   - `supabase/migrations/20261113000000_promociones_y_personalizacion.sql`
   - `supabase/migrations/20261116000000_instagram_posts.sql`
   - `supabase/migrations/20261116000001_sin_email_ni_facebook.sql`
   - `supabase/migrations/20261116000002_registro_seguro.sql`
   - `supabase/migrations/20261117000000_sku_automatico_sin_choques.sql`
   - `supabase/migrations/20261118000000_promo_imagen_de_fondo.sql`
   - `supabase/migrations/20261118000001_web_tope_de_stock.sql`
   - `supabase/migrations/20261119000000_tienda_filtros.sql`
   - `supabase/migrations/20261121000000_tienda_con_foto_primero.sql`
   - `supabase/migrations/20261125000000_web_editable.sql`
   - `supabase/migrations/20261125000001_storage_videos.sql`
   - `supabase/migrations/20261202000000_instagram_api.sql`
   - `supabase/migrations/20261229000000_ventas_sin_duplicados.sql`

   Una migración ya aplicada en la base real no se edita: los cambios van siempre en una migración nueva.
4. Crear el primer usuario en **Authentication → Users → Add user** (con "Auto Confirm"). Será el admin.
5. Copiar `.env.example` a `.env.local` y completar la URL y la clave *publishable* (Project Settings → API).
6. `npm install` y `npm run dev` → web en http://localhost:3000, panel en http://localhost:3000/admin
7. En el panel, **Datos del local**: cargar el WhatsApp de pedidos (sin eso el carrito no puede enviar), contacto, redes y horarios.
8. Opcional, solo desarrollo: `supabase/seed.sql` carga productos de ejemplo. **No usar en producción.**

**Ver la web sin base de datos:** con `ELMATE_DEMO=1` la web pública usa un catálogo de ejemplo en memoria
(en PowerShell: `$env:ELMATE_DEMO='1'; npm run dev`). El panel sigue necesitando Supabase.

## Scripts

```bash
npm run dev        # desarrollo
npm run build      # build de producción
npm run lint
npm run typecheck
npm test           # base de datos (Postgres en memoria) + validaciones
npm run test:e2e   # end-to-end con Playwright contra una instancia corriendo
```

### Tests end-to-end

Los specs viven en `e2e/` y cubren los casos de uso marcados **[E2E]** en [docs/qa/casos-de-uso.md](docs/qa/casos-de-uso.md).

- La primera vez: `npx playwright install chromium`.
- `E2E_BASE_URL` elige el destino (por defecto `http://localhost:3000`). Para correr contra develop en Coolify:
  `E2E_BASE_URL=<url de develop> npm run test:e2e` (en PowerShell: `$env:E2E_BASE_URL='<url>'; npm run test:e2e`).
- Los tests del panel usan `E2E_ADMIN_EMAIL` y `E2E_ADMIN_PASSWORD` desde `.env.local`; sin ellas se omiten.
- Los que crean datos (producto, ingreso, ajuste, venta y anulación) corren solo con `E2E_ALLOW_WRITES=1`. Usarlo únicamente contra develop.
- `e2e/a11y/` corre auditorías de accesibilidad WCAG 2.1 AA con axe-core.
- El reporte HTML queda en `playwright-report/` (`npx playwright show-report`).

Los tests de base de datos corren las migraciones reales sobre [PGlite](https://pglite.dev) con un stub de `auth` y los roles de Supabase, y prueban permisos (admin / empleado / anónimo), stock, ventas, caja y vistas públicas. No hace falta Docker ni internet.

## Cómo está armado

```
supabase/          base de datos: migraciones (tablas, RLS, funciones SQL, vistas) y seed
src/app/           rutas de Next.js: cada página pide datos al back y los dibuja con el front
src/front/         componentes React       → admin/ · landing/ · shared/ (ui y estilos)
src/back/          datos, permisos, acciones → admin/ · landing/ · shared/ (Supabase)
src/shared/        validaciones, tipos y formatos que usan front y back
tests/db/          tests de la base sobre Postgres en memoria
```

Detalle, reglas de qué puede importar qué y dónde va cada cosa nueva: [docs/ESTRUCTURA.md](docs/ESTRUCTURA.md).

### Decisiones de diseño

- **Un producto siempre tiene al menos una variante.** Precio, SKU, código de barras y stock viven en la variante. Las opciones (Color, Tamaño, Material…) son libres, hasta 3 por producto.
- **El stock solo se mueve con `stock_movements`** (inmutable, con saldo resultante y usuario). `product_variants.stock` es una caché mantenida por trigger; ningún rol de la API puede escribirla. Las correcciones son ajustes con motivo.
- **Costos y ganancia solo para admin.** Viven en tablas aparte (`variant_costs`, `sale_item_costs`) con RLS; el empleado recibe `null`.
- **Las operaciones sensibles son funciones SQL transaccionales** (`save_product`, `register_stock_in`, `adjust_stock`, `count_stock`, `create_sale`, `void_sale`, `open/close_cash_session`…). Validan el rol adentro y revocan el acceso a `anon`.
- **Precio único por variante** + recargo/descuento configurable por método de pago (`store_settings.surcharge_*`). **IVA discriminado configurable** (`show_vat`, `vat_rate`).
- **Cajas:** el modelo admite varias (`registers`); la interfaz arrancará con una.
- **Web pública** solo por las vistas `public_*`: sin costos ni cantidades exactas de stock.

### Permisos

| | Admin | Empleado |
|---|---|---|
| Ver inventario, movimientos e historial de ventas | ✅ | — (el panel solo le muestra Nueva venta y Caja) |
| Crear/editar productos, ingresos, ajustes, recuento | ✅ | — |
| Registrar ventas, ver e imprimir su ticket, abrir/cerrar caja | ✅ | ✅ |
| Anular ventas, ver costos y ganancias | ✅ | — |

## Pendiente / a definir

- Alta de empleados desde el panel (hoy se crean en Supabase Auth).
- Interfaz de POS, ventas, caja y ticket (el modelo y las funciones ya existen y están probados).
- Importación del Excel de productos del cliente (las variantes extra se cargan como opciones nuevas).
- Identidad visual de ElMate: hoy se usa la paleta de El Terruño como base; los colores están centralizados en `src/app/globals.css`.
