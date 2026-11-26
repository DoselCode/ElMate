# QA audit fixes (develop @ 677b743)

Objective: fix the bugs and weaknesses found in the 2026-11-26 QA/security audit of develop, starting with the high-priority one.
Branch: `fix/qa-audit-develop` (from `develop`) · Delivery: ask-on-risk (forecast ~800 authored lines; chain strategy asked before the first PR) · Runners: Vitest (`npm test`, `tests/db` on PGlite), `npm run lint`, `npm run typecheck`.

## Specs

- S1. Admin money inputs accept the Argentine format the app itself prints: `"1.500"` → 1500, `"1.500,50"` → 1500.5, `"1500"`, `"1500,5"` and `"$ 1.500"` also work. Today `"1.500"` is saved as $1,50 and `"1.500,50"` is rejected. Applies to product cost/price, stock-in cost, POS amount discounts and the cash-only peso discount, cash open/close/movements and promo prices. Quantities (kg) and percentages keep the current decimal parsing.
- S2. The database rejects `NaN` in sale quantities, prices, discounts and every money/quantity column (today `create_sale` with `"quantity":"NaN"` stores `{"subtotal":"NaN","total":"NaN"}` and poisons cash and income totals; `save_product` accepts `price:"NaN"`).
- S3. `supabase/migraciones-completas.sql` contains every migration in `supabase/migrations/` (today it stops at `20261113` and bootstrapping from it makes an unconfirmed self-signup an active `empleado`).
- S4. A sale or cash movement can never land in a session that is being closed or already closed, and two concurrent closes cannot overwrite each other (lock the session row; close only while `status = 'abierta'`).
- S5. New functions in `public` are not executable by `PUBLIC`/`anon` by default; `save_promotion` loses its PUBLIC execute grant.
- S6. Public promotion views (`public_promotion_products`, `public_promotions.product_count`) only count/list products that are visible, not archived and active, like `public_products`.
- S7. The web cart is revalidated against the server: price, availability and stock cap come from the catalog, lines whose product/variant no longer exists or is not sellable are removed or flagged, price must be > 0, and the WhatsApp message and "Total estimado" use the revalidated values (today a tampered cart sends "Total estimado: −$9.901"). Adding from a product card respects the stock cap.
- S8. The login brute-force limiter cannot be reset by flooding distinct keys, the IP limit is checked before a per-account counter is created, and a correct password is not blocked by someone else's failed attempts on that account (only failures count toward the account lock).
- S9. The image optimizer only accepts the image buckets (no videos), rejects arbitrary query strings, and caps the upstream body size.
- S10. The POS total shown before confirming equals the total the database stores (same half-away-from-zero cent rounding; today list $4.587,50 by Transferencia shows 3899,38 and stores 3899,37).
- S11. A shop page past the last page does not show "Todavía no hay productos" with "(0)"; it shows the real total and a way back (clamp to the last page).
- S12. Picking a variant without its own photo shows the product's photo instead of the previously picked variant's photo.
- S13. A product cannot be switched from `kg` to `unidad` while its stock has decimals.

Deferred (need a product decision, not in scope yet): voiding a sale from a closed cash session; cap on employee discounts; enforcing the cash-only discount in the DB; exposing exact stock (`max_quantity` up to 98) on the web; activating admin-created users (`registro_seguro` never sees `email_confirmed_at`); "Menor/Mayor precio" always putting products with photo first.

## Tasks

| ID | Specs | Route | Status | Commit / evidence |
|---|---|---|---|---|
| T1 | S1 | inline | in progress | |
| T2 | S2, S3, S4, S5, S6, S13 | delegated (writer reason: parallel units, disjoint surfaces) | in progress | |
| T3 | S7 | delegated (writer reason: parallel units, disjoint surfaces) | in progress | |
| T4 | S8, S9 | inline | pending | |
| T5 | S10, S11, S12 | inline | pending | |
| T6 | all | verifier for T2/T4 (Risk items 1–3) | pending | |

## Log

- L1 (2026-11-26): "intenta buscar vulnerabilidad,errores en casos de uso y usa todos tus medios paraa romper la aplicacion buscando errores"
- L2 (2026-11-26): audit delivered in chat (1 high, 7 medium, several low; no critical). Asked "¿Arranco con los fixes, empezando por los de prioridad alta?" — user: "Sí, arrancá".
- L3: branch `fix/qa-audit-develop` created from `develop` @ 677b743. RDD is on (default). Baseline: `npm test` 145/145, `tests/db` 62/62.
