# Instagram feed via Meta Unified Login

Objective: make the home's Instagram feed work with tokens from new Meta apps, which only offer "API setup with Unified login".
Branch: `feat/instagram-unified-login` (from `origin/develop`). Delivery: single PR into `develop`. Test runner: Vitest (`npm test`).

## Specs

- S1. New Meta apps show "La configuración de la API con inicio de sesión con Instagram no está disponible en las apps más recientes. Tu app usa la configuración de la API con inicio de sesión unificado." The integration must work with the Unified Login token (Business Integration System User Access Token) on `graph.facebook.com`, not `graph.instagram.com`.
- S2. Connecting in "Datos del local" validates the token against `GET /me/assigned_instagram_accounts?fields=id,username` (with this token `/me` is the system user, not the Instagram account) and stores the Instagram account id and username. If the token gives access to several accounts, pick the one matching the profile link in "Datos del local"; if none matches, reject it and name the accounts it gives access to.
- S3. The home reads the latest posts from `GET /{ig-user-id}/media` with the same fields as before, keeps the 30-minute cache, and falls back to the manual links when there is no connection or the API fails.
- S4. No automatic token refresh: Unified Login tokens are configured with expiry "Nunca" and the `ig_refresh_token` endpoint does not apply. The admin panel keeps showing when the token stops working.
- S5. When Instagram rejects a token, the admin sees Instagram's own error message, so a bad paste (for example "Invalid OAuth access token - Cannot parse access token") can be told apart from a missing permission.
- S6. Admin instructions describe the Unified Login steps (create a configuration with expiry "Nunca", generate the token for the store's account).

Assumption: Unified Login is the only setup to support; Instagram Login tokens (`graph.instagram.com`) are dropped because new apps cannot create them and no connection was ever stored in production (`instagram_connection` had 0 rows on 2026-12-09).

## Tasks

| ID | Specs | Route | Status | Commit |
|----|-------|-------|--------|--------|
| T1 | S1-S6 | inline | done | `feat/instagram-unified-login` (see Log) |

## Log

- L1 (2026-12-09, user): "Sí, adaptalo" — in reply to: "¿Adapto el código de Brian al login unificado en una rama desde `develop`?"
- L2: Evidence: Meta dashboard banner (S1 quote); `curl graph.instagram.com/me` with the generated token returned `{"error":{"message":"Invalid OAuth access token - Cannot parse access token","type":"OAuthException","code":190}}`. Meta docs (instagram-api-with-unified-login/get-started, authentication): host `graph.facebook.com`, `/me/assigned_instagram_accounts`, permission `instagram_basic`, expiry chosen in the configuration.
- L3: RED: 9 new tests in `src/shared/instagram.test.ts` failed before the change; GREEN: `npx vitest run` 163/163 passed. `npx eslint` clean. `npx tsc --noEmit`: only the pre-existing stale `.next/dev/types/validator.ts` (api/carrito) error.
- L4: Independent verifier: S1-S6 PASS, no blockers. Advisory fixed: a stored connection without `user_id` now shows as not working in the panel. Not verified live: needs a real Unified Login token from Meta.
