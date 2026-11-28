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
| T1 | S1 | inline | done | `6d60eb0` · RED: `parseMoney is not a function` → GREEN 13/13 · assess: medium, under_budget |
| T2 | S2, S3, S4, S5, S6, S13 | delegated (writer reason: parallel units, disjoint surfaces) | done | `f8619f6` (Risk items 1, 2, 4) · RED 10 failing → GREEN `tests/db` 72/72; full `npm test` 188/188; differential check of ~65 DB operations base vs HEAD identical |
| T3 | S7 | delegated (writer reason: parallel units, disjoint surfaces) | done | `40ead7f` (Risk item 3: shared cart helpers used by VariantPicker; new public endpoint) · RED 11 failing → GREEN 30/30 (`cart.test.ts`, `cart-check.test.ts`) · dev-demo: tampered cart (price 1, qty 99999, ghost line) reconciled to $3.890 × 10 = $38.900, ghost removed, notice "Actualizamos precios o stock de tu pedido." |
| T4 | S8, S9 | inline | done | `36ffc7d` (S8, Risk item 2), `c9625e2` (S9) · RED 7 failing → GREEN 12/12 · assess: high (escalated item 2), review due |
| T5 | S10, S11, S12 | inline | done | `f3d4e72` (S10, S12; Risk item 3: shared `applyAdjustment`), `bffa007` (S11) · RED `expected 3899.38 to be 3899.37` → GREEN; dev-demo: `/tienda?page=99&orden=precio-asc` → `/tienda?orden=precio-asc` (12 products), payment prices OK |
| T6 | all | verifier for T2/T4 (Risk items 1–3) | done | independent verifier: no blockers; advisories in L9 · native RDD review of `36ffc7d`/`f8619f6`: pending candidate consent |
| T7 | S11 | inline | done | `d0f824e` (verifier advisory: a valid page whose list query failed redirected to itself) · RED `pageOverflowTarget is not a function` → GREEN 18/18; full `npm test` 191/191 |

## Log

- L1 (2026-11-26): "intenta buscar vulnerabilidad,errores en casos de uso y usa todos tus medios paraa romper la aplicacion buscando errores"
- L2 (2026-11-26): audit delivered in chat (1 high, 7 medium, several low; no critical). Asked "¿Arranco con los fixes, empezando por los de prioridad alta?" — user: "Sí, arrancá".
- L3: branch `fix/qa-audit-develop` created from `develop` @ 677b743. RDD is on (default). Baseline: `npm test` 145/145, `tests/db` 62/62.
- L4: S1 also needed the money inputs to stop being `type="number"` (the browser rejects or normalizes "1.500,50"); they are text inputs with `inputMode="decimal"` now, like the POS and cash screens. Promo price keeps "empty = 0" so the form error message is unchanged.
- L5: S8 design: per-IP limit counts every attempt (30/15 min) and is checked first; account lock counts only failures, per account+IP (8) plus a 100-failure cap per account across IPs. Eviction never clears the whole map. Live check on develop: Traefik overwrites `X-Forwarded-For`, so the IP key is trustworthy there.
- L7: S2 design: NaN CHECKs are added NOT VALID then validated; rows that already hold NaN leave the constraint unvalidated with a WARNING (no data is auto-cleaned). Before deploying, check for NaN rows (`sales`, `cash_sessions`, `product_variants`, `store_settings`), or editing them will fail. S5 uses a global `alter default privileges revoke execute on functions from public` (a per-schema revoke cannot undo the global PUBLIC default); functions the migration role creates later in any schema need explicit grants.
- L8: S7 design: POST /api/carrito (never cached), per-line availability so one fake line cannot block the check, unavailable lines are removed and named; sending waits for the check. `npm run lint` fails only on the git-ignored `playwright-report/` bundles (pre-existing); `npx eslint src tests next.config.ts` is clean.
- L6: S10: an existing test encoded the bug (`applyAdjustment(93887.5, -15)` = 79804.38); Postgres stores 79804.37, test updated with a comment.
- L9: independent verifier over T1–T5: no blockers. Advisories: (a) S8 trade-off: 13 IPs × 8 failures reach the 100-failure cap per account and lock the admin out for the window, and that lock can only be evicted by ~9000 blocking buckets; (b) NaN rows already in production would make editing them or closing their cash session fail (see L7, check before deploying); (c) S11 redirected a valid page to itself when its list query failed but the count worked → fixed in T7; (d) POST /api/carrito can run up to ~50 queries for a full cart; (e) `parseMoney("0.500")` is 500 (Argentine thousands reading); (f) the global default-privilege revoke means future functions need explicit grants (L7).
- L10 (2026-11-28): "diajte de pushear y terminar los cambios de la ramaa de qaa"
- L11: merged `origin/develop` @ a95dc9d (Instagram fallback link, POS cart width, Excel export) into the branch with no conflicts; `npm test` 196/196, typecheck and `eslint src tests next.config.ts` clean. Branch pushed; PR and merge remain the user's decision.
