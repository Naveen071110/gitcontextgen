# Controlled-Beta Launch Checklist (`fix/prelaunch-security`)

**Updated:** `2026-12-30` *(Phase `C.2J-B.5` documentation reconciliation — authoritative source: [gitcontextgen_living_system_blueprint.md](../gitcontextgen_living_system_blueprint.md) §§4.38–4.45)*
**Branch / HEAD:** `fix/prelaunch-security` @ `05ea5ba9105fa13e4c95b8371258d5a19384779b` (`0` staged / `57` modified tracked / `45` untracked: `27` `.wrangler/` + `scripts/verify-mcp-stdio-11tools.mjs` + `4` `src/components/*` + `src/lib/sanitizer/l2CacheSanitizer.ts` + `12` `tests/*.test.ts` — NOT committed, tagged, published, or deployed)

## Overall Track Status (Keep Tracks Separate)

| Track | Current Explicit Status | Summary |
| :--- | :--- | :--- |
| **Milestone 1 — Founder live test (`workers.dev`, pre-`.com`)** | **`LIVE DEPLOYMENT NO-GO — EXTERNAL & DEPLOY BLOCKERS OPEN`** | Immediate milestone: secure live test via founder's existing GitHub account on `https://repopulse-ai.singhnaveen360.workers.dev` **before** purchasing a `.com` domain. Local code updates from `C.2J-B` (§4.43) & `C.2J-B.3` (§4.44) are complete (untruncated TypeSafe Stage C: `pass_with_warnings`, `3.08/4`, `live_deepseek_api_unverified` — NOT a clean pass). Still blocked by unset `FOUNDER_TEST_USER_IDS`, unverified live DeepSeek API compatibility, stale `.open-next/worker.js` (`2026-12-21`), stale live build (`2026-12-28`), and unverified Supabase/Cloudflare/Redis/Turnstile/OAuth settings. |
| **Web application beta (`workers.dev`)** | **`NO-GO — NOT READY FOR BETA`** | Retains historical Phase `10D-A` `2026-12-28` live failures (not re-probed in `0A`–`C.2J-B.5`) plus stale `.open-next/worker.js`, `5` root prod / **`11` root full** advisories (`5` prod + `6` non-prod; `+1` mod dev-only vs historical `10`), deferred `C.2J-B.1` code backlog, and paid-only billing/entitlement work (`PAYMENTS_ENABLED=false`). Do **not** infer web readiness from MCP CLI results or local tests. |
| **MCP CLI local validation (`@gitcontextgen/core`)** | **`VALIDATED LOCALLY (WINDOWS) — PASS WITH WARNINGS`** | Separate deferred workstream. `0`/`0` MCP audits, `engines.node >=22.12.0`, `index.ts:378` fixed & re-frozen, `README.md:9` aligned, `23/23` 11-tool stdio checks, and isolated Windows `npm pack` install test (`node:sqlite`, `67,814` B tarball). POSIX/Linux/macOS & remote GitHub tool path remain unverified. |
| **MCP CLI npm publication (`@gitcontextgen/core`)** | **`NOT RELEASED / NOT AUTHORIZED — DEFERRED`** | Local npm-only workflow hardened through Phase `10E.8F-B.2`, but release remains unpublished, externally gated, and decoupled from the web founder live test (`scripts/verify-mcp-stdio-11tools.mjs` untracked, `v1.0.1` tag points to older commit `01e234f`, GitHub Environment/branch-protection/`NPM_TOKEN`/npm 2FA unverified, real CI unexecuted). |
| **Standalone binary distribution (`pkg`)** | **`DISABLED / BLOCKED`** | Raw Node 22 `pkg` executable crashes at runtime (`MODULE_NOT_FOUND`); experimental `esbuild` bundle silently falls back to `fallback_json`. Removed from active `.github/workflows/release.yml`. |

> [!CAUTION]
> **Live Web Deployment Status (`https://repopulse-ai.singhnaveen360.workers.dev`, Phase `10D-A` `2026-12-28` — not re-probed in `0A`):**
> - Bare `GET /api/projects` returned `401`, **but spoofed `x-test-user-id` / `x-mock-user-id` headers returned `HTTP 200`** *(confirmed auth bypass on the stale deployed build; fixed in local source via `isTestHarnessEnabled()`, not yet deployed; response body intentionally unread)*.
> - `/privacy` and `/terms` returned **`HTTP 404`**; `/opengraph-image` returned **`HTTP 500`**; `Content-Security-Policy` was **absent**; `/api/mcp` returned `HTTP 200` `text/html` (`32,207` B).
> - **GitHub pushes do NOT automatically deploy the Cloudflare Worker** (`.github/workflows/ci-cd.yml` runs verification only; deployment is manual `npm run deploy`).
> - Never claim production readiness, deployment readiness, successful live founder testing, verified Cloudflare secrets, or verified Supabase migrations/RLS without direct evidence.

---

# Part 0 — Immediate Milestone: Founder Live Test (`workers.dev`, Pre-`.com`) — `LIVE DEPLOYMENT NO-GO`

Goal: Verify the web app end-to-end with the founder's existing GitHub account on `workers.dev` **before** buying a `.com` domain (commercial model remains **paid-only** with `PAYMENTS_ENABLED=false`; optional MCP CLI/npm publication is deferred).

| Step | Action / Gate | Current Status |
| :--- | :--- | :--- |
| **0.1** | Scoped Tier 2 waiver: [src/lib/services/deepseekService.ts](../src/lib/services/deepseekService.ts) — founder-only `FREE`-tier Turnstile exemption (`L824`), `'deepseek-flash'` + top-level `thinking: { type: 'disabled' }`, `MAX_COMPLETION_TOKENS = 1200` preserved, conservative V4 Flash peak rates & clamping, status-only `logFallbackDiagnostic()`. | **`IMPLEMENTED LOCALLY (C.2J-B §4.43) — LIVE API UNVERIFIED`** |
| **0.2** | Scoped Tier 2 waiver: [src/lib/actions.ts](../src/lib/actions.ts) (`+3/-3` provider-neutral `CLAUDE.md` phrases at `L350, L351, L357`; dead `L256` guard intentionally untouched) + Tier 4 [src/components/HeroSection.tsx](../src/components/HeroSection.tsx) & [src/components/RepoWorkspaceView.tsx](../src/components/RepoWorkspaceView.tsx) (static sample preview w/ zero fake `MIT`/`0` vuln/`0` secret/score claims, `403` rate-limit fix, neutral guest banner routing static sample to `/auth/login?next=/`). | **`IMPLEMENTED LOCALLY (C.2J-B §4.43 + C.2J-B.3 §4.44)`** |
| **0.3** | Tier 3 focused regression tests (`auth-ux-utils 8/8`, `founder-ai-access 15/15`, `founder-authorization 16/16`, `deepseek-guardrail 7/7`, `npm test 13/13`) + untruncated TypeSafe Stage C (`HTTP 200`, `jev-1.14.0`, **`pass_with_warnings`**, `conf: 0.93`, `3.08/4`, `primary_warning: live_deepseek_api_unverified` `0.95` — NOT a clean pass). *Note: React DOM mount/browser QA and live API check remain pending.* | **`COMPLETE WITH WARNINGS (LOCAL/MOCKED ONLY)`** |
| **0.4** | Founder sets `FOUNDER_TEST_USER_IDS` via `npx wrangler secret put FOUNDER_TEST_USER_IDS` (confirm `ALLOW_TEST_HEADERS` is **unset**; confirm `DEEPSEEK_API_KEY`, `GITHUB_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`, optional Turnstile/Redis). | **`UNVERIFIED / NOT SET`** |
| **0.5** | Founder verifies Supabase migrations (`202612120001`–`202612190001`), RLS queries (Part A §3), and GitHub OAuth `workers.dev/auth/callback` URL (Part A §5). | **`UNVERIFIED LIVE`** |
| **0.6** | Founder approves fresh `npx opennextjs-cloudflare build` (replacing stale `2026-12-21` `.open-next/worker.js`) and manual `npx wrangler deploy` (do **not** rely on GitHub push). | **`NOT AUTHORIZED`** |
| **0.7** | Execute 10-step live desktop + mobile (`390×844`) smoke test: bare/spoofed `/api/projects` `401`, `GET /api/analyze` `405` / `POST` `401`, `/privacy`/`/terms`/`/opengraph-image` `200`, CSP present, `/api/mcp` JSON, payment routes `503`, founder GitHub OAuth login, 1 live public-repo AI analysis (`engine: 'deepseek'`, zero provider leak in `CLAUDE.md`), non-founder denial, save/reload/delete project. | **`NOT EXECUTED`** |

---

# Part A — Web Application (`workers.dev`) — `NO-GO`

## 1. Local Repository and Code Review

| Item | Status | Evidence / Notes |
| :--- | :--- | :--- |
| Local static typecheck | **`PASS (local)`** | `npx tsc --noEmit` exited `0` (`0` errors; verified in `C.2J-B.3`, `2026-12-30`). |
| Local lint baseline | **`PASS WITH WARNINGS (local)`** | `npm run lint` exited `0` (`0` errors, **`359` warnings** — `C.2J-B.3`, `2026-12-30`); targeted ESLint on `HeroSection.tsx`, `RepoWorkspaceView.tsx`, and `auth-ux-utils.test.ts` = `0` errors / `43` pre-existing warnings. |
| Local automated root tests | **`PASS (local — 13/13 static + 7/7 standalone)`** | `npm test` exited `0` (**`13/13` static suites**; verified in `C.2J-B.3`, `2026-12-30`). Standalone suites (`auth-ux-utils 8/8`, `prior-baseline-isolation 7/7`, `codeviewer-state 6/6`, `workspace-content-utils 7/7`, `founder-ai-access 15/15`, `founder-authorization 16/16`, `deepseek-guardrail 7/7`) exited `0` separately; **`12` untracked `tests/*.test.ts` files are NOT executed by `npm test`**. |
| Founder-only AI enforcement | **`PASS (local source) / SECRET UNSET`** | `src/lib/env.ts` + `src/app/api/analyze/route.ts` + `src/lib/actions.ts` + `src/lib/services/deepseekService.ts` + `src/lib/ai-engine.ts` (`C.2I-B`, Blueprint §4.38) + Turnstile founder exemption (`C.2J-B` §4.43). `FOUNDER_TEST_USER_IDS` Wrangler secret is **not configured** in Cloudflare yet. |
| Root `engines.node` metadata | **`ALIGNED (local)`** | Root `package.json` & `package-lock.json` declare `>=22.13.0` (Phase 10E.4B; local Node `v22.13.1`, CI `node-version: 22`). *Package compatibility metadata only — does **not** change Cloudflare Workers `workerd` runtime.* |
| TypeSafe runtime isolation | **`PASS (local)`** | `0` hits across `src/`, `mcp-server/src/`, manifests, lockfiles, `wrangler.jsonc`, `next.config.ts`, `open-next.config.ts`, `.github/`, `scripts/`, and `1,518` `.open-next/` files (Phase 10E.7; `0` hits re-confirmed through `C.2J-B.3`). Strictly development-time only (`scratch/.env.typesafe`, never read/printed/copied/modified). |
| Founder diff review & checkpoint | **`PENDING EXPLICIT APPROVAL`** | **`src/lib/analyzer/engine.ts`**, **`src/lib/export/csvExporter.ts`**, **`src/lib/export/excelExporter.ts`**, and **`src/lib/types.ts`** (Dec 20 union widening) are **`PENDING EXPLICIT FOUNDER DIFF REVIEW AND APPROVAL`** (no checkpoint commit/push authorized). **Mandatory exclusions:** all **`27`** `.wrangler/state` & `.wrangler/tmp` runtime files + obsolete/broken **`scripts/build-binaries.mjs`** (do not `.gitignore`/delete in docs pass). |
| Schema, CI & frozen-file backlog | **`OPEN`** | `supabase/schema.sql:15` (`audience_tone IN ('technical', 'marketing')`) mismatches `src/app/api/projects/route.ts:14` (`'executive'`, `'client'`, `'developer'`); `.github/workflows/ci-cd.yml:84` runs `npm run lint \|\| true` with stale `MockStore` warning (`line 69`); frozen `src/lib/db.ts` retains `.select('*')`, `crypto.randomUUID().slice(0, 12)` `webhook_secret`, and 0-row delete/revoke returning `true`; frozen handlers (`webhooks/dodo/route.ts`, `webhook/github/route.ts`, `mcp-server/src/index.ts`, `github.ts`) require explicit Tier 1 waivers before enabling deferred features; `.env.example` omits `PAYMENTS_ENABLED`, `CHANGELOG_ENABLED`, `NEXT_PUBLIC_SUPPORT_EMAIL`, and `EMAIL_FROM`. |

## 2. Root Dependency Audit and Accepted Residual Risks

Audits freshly re-verified locally in Phase `0A` (`2026-12-30`; root `npm audit` exits `1`; MCP work does **not** affect root scopes):

| Scope | Historical (Phase 10D-A) | Current (`2026-12-30`) | Status |
| :--- | ---: | ---: | :--- |
| Root production (`npm audit --omit=dev`) | **5** | **5** (`0` crit, `2` high, `1` mod, `2` low) | **`OPEN — RESIDUAL RISK (founder sign-off pending)`** |
| Root full tree (`npm audit`) | **10** | **11** (`0` crit, `3` high, `6` mod, `2` low) | **`OPEN`** — `5` prod + **`6` non-prod** (`+1` moderate dev-only advisory vs historical `10`, package name not yet inspected); historical baseline included `4` build-chain (`terser`) + `1` test-only (`xlsx`) findings |

- **`PENDING FOUNDER SIGN-OFF` — Root production (`5` findings):** `exceljs@4.4.0` (`high`, via `unzipper` + nested `uuid`), `unzipper@0.10.14` (`GHSA-2756-j7rr-9464`, `high`, CVSS `8.1`; current export uses `writeBuffer()` + `JSZip`), nested `node_modules/exceljs/node_modules/uuid@8.3.2` (`GHSA-w5hq-g745-h8pq`, `mod`, CVSS `7.5`; `cf-rule-ext-xform.js` calls zero-arg `uuidv4()` only; root `uuid` is `14.0.1`), `katex@0.16.47` (`GHSA-238p-pmpm-9mq7`, `low`; `engine.ts` emits `0` `$$` blocks, Mermaid enforces `securityLevel: 'strict'` & `throwOnError: true`), and `mermaid@11.16.1` (`low`, solely via `katex`). Reassess if XLSX import is ever added.
- **`OPEN` — Root non-production (`6` findings — `5` historical + `1` newly surfaced moderate dev-only advisory pending package identification):** OpenNext/Terser build chain (`4` `mod`: `terser` `GHSA-6jpm-p5cq-9q44`, CVSS `5.3`; suggested fix downgrades `@opennextjs/cloudflare` to `0.2.1` — breaking, do not apply), test-only `xlsx@0.18.5` (`1` `high`: `GHSA-4r6h-8v6p-xvw6` / `GHSA-5pgg-2g8v-p4x9`; no npm patch; actively used in `tests/export-utility.test.ts` on local buffers only), plus `1` moderate dev-only finding introduced between historical `10` and Phase `0A` `11` *(specific package name not yet inspected)*.

## 3. Supabase Migrations and RLS Verification — `UNVERIFIED LIVE`

All five migrations exist locally and match `supabase/schema.sql`. **Whether they are applied to the live Supabase project is `UNVERIFIED`.**

- **`PENDING LIVE` — Execute in order in Supabase Dashboard → SQL Editor:**
  1. [`supabase/migrations/202612120001_lock_cache_store.sql`](../supabase/migrations/202612120001_lock_cache_store.sql) — locks `cache_store`, removes `WITH CHECK (true)` on `subscribers`, enables RLS on 7 tables, creates `security_invoker` `public_projects`.
  2. [`supabase/migrations/202612130001_project_memories.sql`](../supabase/migrations/202612130001_project_memories.sql) — creates `public.project_memories` with owner-only RLS.
  3. [`supabase/migrations/202612130002_user_mcp_tokens.sql`](../supabase/migrations/202612130002_user_mcp_tokens.sql) — creates `public.user_mcp_tokens` with owner-only RLS.
  4. [`supabase/migrations/202612160001_secure_public_projects_view.sql`](../supabase/migrations/202612160001_secure_public_projects_view.sql) — rebuilds `public.public_projects` with `security_invoker = true` and revokes `anon`/`PUBLIC`.
  5. [`supabase/migrations/202612190001_harden_mcp_tokens_and_grants.sql`](../supabase/migrations/202612190001_harden_mcp_tokens_and_grants.sql) — revokes `anon`/`PUBLIC` grants on private tables, hides `token_hash` from client `SELECT`, removes `UPDATE` policy, adds DB-level 5-token trigger, adds lowercase unique index on `subscribers`.
- **`PENDING LIVE` — Run the 4 RLS verification queries immediately after applying:**

```sql
-- 1. Confirm RLS is enabled (rowsecurity = true) on every public table
SELECT schemaname, tablename, rowsecurity
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;

-- 2. Confirm ZERO permissive write policies with qual/with_check = true for anon/authenticated
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname;

-- 3. Confirm anon/authenticated lack unauthorized grants
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('cache_store', 'subscribers', 'projects', 'public_projects', 'user_mcp_tokens', 'project_memories')
  AND grantee IN ('anon', 'authenticated')
ORDER BY table_name, grantee, privilege_type;

-- 4. Confirm public_projects enforces security_invoker = true
SELECT c.relname, c.reloptions
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'public_projects';
```

## 4. Cloudflare Secrets and Runtime Bindings — `UNVERIFIED LIVE`

> **CRITICAL (`NEXT_PUBLIC_*` Build-Time Baking):** `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and optional `NEXT_PUBLIC_SUPPORT_EMAIL` must be set in the build environment **before** running `opennextjs-cloudflare build`.

- **`UNVERIFIED LIVE` — Runtime secrets via `wrangler secret put <NAME>` (never store values in Git or `.env.production`):**
  - Required: `FOUNDER_TEST_USER_IDS` (**not configured** — live AI returns `403` fail-closed until set), `SUPABASE_SERVICE_ROLE_KEY`, `GITHUB_TOKEN`, `DEEPSEEK_API_KEY` *(live stale `/api/health` reported `supabase`, `resend`, and `aiEngine` bound on `2026-12-28`, but `SUPABASE_SERVICE_ROLE_KEY` and `GITHUB_TOKEN` remain **UNVERIFIED**)*.
  - Recommended: `CLOUDFLARE_TURNSTILE_SECRET_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` *(without Upstash, rate limiting falls back to per-isolate memory)*.
  - Deferred / leave unset for beta: `DODO_PAYMENTS_API_KEY`, `DODO_PAYMENTS_WEBHOOK_SECRET`, `DODO_PAYMENTS_WEBHOOK_KEY`, `GITHUB_WEBHOOK_SECRET`, optional `RESEND_API_KEY` + `EMAIL_FROM`.
- **`UNVERIFIED LIVE` — Non-secret vars (`wrangler.jsonc` & Cloudflare dashboard):**
  - `NEXT_PUBLIC_APP_URL=https://repopulse-ai.singhnaveen360.workers.dev`
  - `PAYMENTS_ENABLED=false` & `CHANGELOG_ENABLED=false` *(currently omitted from `wrangler.jsonc`; code fails closed, but set explicitly)*
  - Confirm **`ALLOW_TEST_HEADERS` is UNSET** in Cloudflare production.
  - Optional: `NEXT_PUBLIC_SUPPORT_EMAIL`.
- **`UNVERIFIED LIVE` — GitHub Actions CI/keepalive secrets & vars (`ci-cd.yml` & `keep-supabase-alive.yml`):** `APP_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- **`PENDING REVIEW` — Secret rotation (names only):** Rotate `DEEPSEEK_API_KEY`, `GITHUB_TOKEN`, or `SUPABASE_SERVICE_ROLE_KEY` if ever exposed outside Cloudflare/Supabase dashboards; rotate `DODO_*` before enabling `PAYMENTS_ENABLED=true`.

## 5. GitHub OAuth and Redirect Configuration — `UNVERIFIED LIVE`

- **`UNVERIFIED LIVE` — Supabase Auth URL Configuration:** Site URL `https://repopulse-ai.singhnaveen360.workers.dev`; Redirect URLs `https://repopulse-ai.singhnaveen360.workers.dev/auth/callback` (and `http://localhost:3000/auth/callback` for dev only).
- **`UNVERIFIED LIVE` — Supabase GitHub Provider & GitHub OAuth App:** Enabled with matching Client ID/Secret; Homepage URL `https://repopulse-ai.singhnaveen360.workers.dev`; Callback URL `https://<YOUR-SUPABASE-PROJECT-REF>.supabase.co/auth/v1/callback`.
- **`PASS (static + live redirect check)` — Scope & redirect pinning:** Source requests `read:user` only, `0` `provider_token` hits in `src/`, and live `/auth/callback?next=//evil.example` with spoofed `X-Forwarded-Host` returned `307` pinned to `workers.dev`. *(Pre-existing users retain older grants until re-authorized; private repos remain deferred.)*

## 6. Fresh OpenNext Build — `REQUIRED (EXISTING ARTIFACT IS STALE)`

> [!WARNING]
> Local `.open-next/worker.js` (`2,203` B) is dated **`2026-12-21T17:38:37Z`**, older than `src/lib/export/csvExporter.ts` (`2026-12-23T10:49:34Z`) and `package-lock.json` (`2026-12-23T13:46:27Z`). Deploying the existing artifact would omit Phase 10B.5B CSV hardening.

- **`PENDING`:** On Node `>=22.13.0` (Linux/WSL recommended by OpenNext), run:
  ```bash
  cd mcp-server && npm run build && cd ..
  node scripts/verify-mcp-stdio-11tools.mjs
  npx tsc --noEmit && npm run lint && npm test
  npx opennextjs-cloudflare build
  ```
- **`PENDING`:** Verify fresh `.open-next/worker.js` timestamp, `36` App Router routes (`22` prerendered pages), and zero secrets / zero TypeSafe references in `.next/static` and `.open-next/assets`.

## 7. Web Deployment Authorization — `NOT AUTHORIZED`

- **`NOT GRANTED`:** Written founder approval to merge/deploy `fix/prelaunch-security`. Deploy via `npm run deploy` **only after** Sections 1–6 pass.
- **Emergency rollback:** `npx wrangler deployments list` → `npx wrangler rollback <PREVIOUS_DEPLOYMENT_ID>` *(do not drop additive Supabase tables; revert Git via `git revert`, never force-push)*.

## 8. Post-Deployment Security Smoke Tests — `CURRENT LIVE BUILD FAILS`

| Check | Required Result | Phase 10D-A Live Result (`2026-12-28`, not re-probed) |
| :--- | :--- | :--- |
| Normal unauthenticated `/api/projects` | **`401`** | `401` (`PASS`) |
| Spoofed test headers (`x-test-user-id` / `x-mock-user-id`) on `/api/projects` | **`401`** | **`200` (`FAIL` — critical bypass)** |
| Unauthenticated `GET /api/analyze` | **`405` (`Allow: POST`)** | Not probed (`C.2I-B` local change) |
| Unauthenticated `POST /api/analyze` | **`401`** | Not probed (`C.2I-B` local change) |
| `/privacy` | **`200`** | **`404` (`FAIL`)** |
| `/terms` | **`200`** | **`404` (`FAIL`)** |
| `/opengraph-image` | **`200`** | **`500` (`FAIL`)** |
| `/api/mcp` | **Expected JSON response** | **`200` HTML (`FAIL`)** |
| `Content-Security-Policy` (CSP) | **Present** | **Absent (`FAIL`)** |
| OAuth callback redirect (w/ spoofed `X-Forwarded-Host`) | **Pinned to `APP_ORIGIN`** | `307` pinned to `workers.dev` (`PASS`) |

```bash
APP_URL="https://repopulse-ai.singhnaveen360.workers.dev"
SUPABASE_URL="https://<your-ref>.supabase.co"
SUPABASE_ANON_KEY="<your-public-anon-key>"

curl -i -s -X POST "$SUPABASE_URL/rest/v1/cache_store" -H "apikey: $SUPABASE_ANON_KEY" -H "Authorization: Bearer $SUPABASE_ANON_KEY" -H "Content-Type: application/json" -d '{"key":"probe","data":{}}'   # Expect 401/403
curl -i -s "$APP_URL/dashboard/agency"                                  # Expect 404 or 307 -> /auth/login
curl -i -s -H "Cookie: sb-bypass=1" "$APP_URL/dashboard"                # Expect 307 -> /auth/login (NOT 200)
curl -i -s -X POST "$APP_URL/api/checkout" -H "Content-Type: application/json" -d '{"productId":"pdt_test"}'  # Expect 503
curl -i -s "$APP_URL/api/projects"                                      # Expect 401
curl -i -s -H "x-test-user-id: usr_attacker" -H "x-mock-user-id: usr_attacker" "$APP_URL/api/projects"          # Expect 401
curl -i -s -H "X-Forwarded-Host: workers.dev.evil.com" "$APP_URL/auth/callback?next=//evil.com" | grep -i location  # Must stay on $APP_URL
curl -i -s "$APP_URL/api/mcp"                                           # Expect 200 JSON (gitcontextgen-cloud)
curl -i -s -X POST "$APP_URL/api/mcp" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'  # Expect 401
curl -i -s "$SUPABASE_URL/rest/v1/public_projects?select=*" -H "apikey: $SUPABASE_ANON_KEY" -H "Authorization: Bearer $SUPABASE_ANON_KEY"  # Expect 401/403 or []
curl -I -s "$APP_URL/" | grep -i content-security-policy                # Expect CSP present (no 'unsafe-eval')
curl -I -s "$APP_URL/privacy"                                           # Expect 200
curl -I -s "$APP_URL/terms"                                             # Expect 200
curl -I -s "$APP_URL/opengraph-image"                                   # Expect 200
```

## 9. Authenticated End-to-End Verification — `UNVERIFIED`

- **`UNVERIFIED`:** Real GitHub OAuth signup/login/logout (`read:user` only); live repo analysis + `CLAUDE.md`/`AGENTS.md`/`.cursor/rules/*.mdc` generation; Mermaid SVG rendering in a real/headless browser (`securityLevel: 'strict'`); saved analysis persistence + `/dashboard/[id]` `fileTreeSummary` + two-account isolation; live `public.project_memories` save/recall/delete; live `/api/mcp` Bearer token round-trip & revocation (`token_hash` never exposed); manual CSV/XLSX opening in **Microsoft Excel, LibreOffice Calc, and Google Sheets** (`32,767`-char cell cap deferred); live Upstash rate limiting & correlation IDs.

---

# Part B — Standalone MCP CLI Local Validation (`@gitcontextgen/core`) — `PASS WITH WARNINGS (WINDOWS)`

| Check / Requirement | Explicit Status | Verified Evidence / Caveat |
| :--- | :--- | :--- |
| Beta distribution direction | **`DECIDED: npm-ONLY`** | Controlled beta targets `@gitcontextgen/core` via npm only. Standalone `pkg` binaries remain **`DISABLED / BLOCKED`**. |
| Standalone `mcp-server/` dependency audit | **`PASS (local)`** | Historical `10` (`2` crit, `4` high, `4` mod) cleared to **`0` prod / `0` full** (Phases 10E.2–10E.3: `@modelcontextprotocol/sdk@1.32.3`, single deduped `zod@4.6.7`; optional `@cfworker/json-schema@^4.1.1` warning only). |
| Node 22 engine & README alignment | **`PASS (local)`** | `mcp-server/package.json` & `mcp-server/package-lock.json` declare `engines.node >=22.12.0` (Phase 10E.4B, matching `commander@15.0.0`); `mcp-server/README.md:9` states `Node.js >= 22.12.0` (Phase 10E.8E). |
| Dependency-memory capture bug (`index.ts:378`) | **`FIXED & RE-FROZEN`** | Phase 10E.8B scoped Tier 1 waiver fixed `Object.entries()` on `string[]` `dependencies` (`+3/-3`, rebuilt `dist/index.js`, `'declared'` version placeholder). File returned to Tier 1 strictly protected. |
| Persistent 11-tool stdio regression test | **`PASS (local) — UNTRACKED`** | `node scripts/verify-mcp-stdio-11tools.mjs` passed **`23/23`** (Phase 10E.8B; Zod 4 compat, all 11 tools, 4 negative checks, 200k-char payload, malformed JSON + `ping`, `dep` auto-capture max-5 `@declared`, zero Zod stderr, Windows cleanup). *Standalone — **NOT** in `npm test`, and file is currently **untracked**.* |
| Isolated `npm pack` distribution test | **`PASS (local Windows)`** | `npm run test:cli` (`scripts/test-cli-distribution.mjs`, Phases 10E.8E & 10E.8F-B) packed `gitcontextgen-core-1.0.1.tgz` (`67,814` B, `57` files, excludes `src/`), installed into isolated temp npm prefix (isolated `HOME`/`USERPROFILE`/npmrc, no `npm link`), verified Windows `.cmd` shim, `--help`, `--version`, `init --silent`, `analyze --json`, WordPress fixture, stdio `mcp` (`tools/list` `11/11`, `5` `tools/call` checks), **`engine = node:sqlite`** (`memory.db`, no `memory.json`), and optional `GCG_CLI_TARBALL_OUTPUT` SHA-256 retention. |
| POSIX / Linux / macOS tarball validation | **`NOT VERIFIED`** | POSIX symlink shim branch in `scripts/test-cli-distribution.mjs` is coded but has **not** executed on Linux/macOS. |
| Remote GitHub MCP tool path (`analyzeRemoteGitHubRepo`) | **`NOT VERIFIED`** | Offline temp-repo tests do not exercise live GitHub URL tool paths. |
| Standalone binary packaging (`pkg` / `esbuild`) | **`DISABLED / BLOCKED`** | Raw `node22-win-x64` `pkg` exe crashes (`MODULE_NOT_FOUND`); experimental `esbuild` bundle silently falls back to `fallback_json` instead of `node:sqlite`. Linux/macOS binaries untested. |

---

# Part C — Standalone MCP CLI npm Publication (`@gitcontextgen/core`) — `NOT RELEASED / NOT AUTHORIZED`

Local tarball validation does **not** constitute public publication readiness. Every prerequisite below must be satisfied and explicitly approved before any publish run:

| Prerequisite | Explicit Status | Action / Verification Required |
| :--- | :--- | :--- |
| Commit `scripts/verify-mcp-stdio-11tools.mjs` | **`PENDING (BLOCKER)`** | Currently **untracked**; `.github/workflows/release.yml:176-180` fails CI if missing from the tagged commit. |
| Commit reviewed release branch & select new tag | **`PENDING`** | Existing annotated Git tag `v1.0.1` points to older commit `01e234f47258a1b544dcf528e2a23aeffa2d97d3` and **must NOT be reused**. Align `mcp-server/package.json` version with a new SemVer tag (`vX.Y.Z` or `vX.Y.Z-prerelease`). |
| `actionlint` static workflow lint | **`NOT RUN`** | `actionlint` is absent locally (PyYAML, Git Bash `bash -n`, and isolated shell simulations passed; not a substitute for `actionlint` or CI). |
| Real GitHub Actions runtime execution | **`NOT EXECUTED`** | Run validation-only tag push or `workflow_dispatch` (`publish_npm: false`) on GitHub Actions to verify `pre_checkout`, exact tag checkout, `tag_check`, artifact upload, and Ubuntu Linux `npm run test:cli`. |
| GitHub `npm-release` Environment required reviewers | **`UNVERIFIED`** | Workflow declares `environment: npm-release`, **but active required-reviewer settings are NOT verified**. |
| GitHub `npm-release` deployment branch restrictions | **`UNVERIFIED`** | Confirm Environment restricts deployment to authorized default branch / release flow in GitHub settings. |
| Default-branch protection & workflow-file restrictions | **`UNVERIFIED`** | Workflow's dynamic `default_branch` check cannot prevent write-access users from editing YAML on a branch without GitHub branch protection / CODEOWNERS / rulesets. |
| `NPM_TOKEN` secret in `npm-release` | **`UNVERIFIED`** | Confirm secret is configured (never print or commit its value). Workflow fails safely if unset. |
| npm package ownership & publishing permissions | **`UNVERIFIED`** | Confirm maintainers have publish rights to `@gitcontextgen/core` on `registry.npmjs.org`. |
| npm 2FA / automation token policy | **`UNVERIFIED`** | Confirm 2FA and granular token settings align with CI publishing. |
| npm registry version availability | **`UNVERIFIED`** | Confirm live registry state for `@gitcontextgen/core@1.0.1` and target release version before tagging. |
| Explicit founder publication authorization | **`NOT AUTHORIZED`** | Requires manual `workflow_dispatch` from default branch with `publish_npm: true` + `npm-release` approval. |
| Legacy secondary paths / metadata cleanup (tracked) | **`OPEN (NON-ACTIVE)`** | `scripts/build-binaries.mjs` (line `87` mislabels `v1.6.1` as `stdioProtocol`), `mcp-server/package.json:28` (`build:binary`), `scripts/npm-publish.ps1` (root `release:mcp`; omits `verify-mcp-stdio-11tools.mjs` & `test-cli-distribution.mjs`), and stale `mcp-server/package-lock.json:2` root `name` (`"gitcontextgen-mcp"`). |

---

# Part D — Controlled-Beta Sign-Off & Deferred Features

- **Web-only controlled beta:** **`NOT APPROVED`** — requires Parts A (Sections 1–9) complete plus explicit founder acceptance of residual root dependency risks.
- **MCP CLI npm-only controlled beta:** **`NOT APPROVED / NOT PUBLISHED`** — requires Part C prerequisites and explicit founder publication approval.
- **Standalone binary release:** **`DISABLED / BLOCKED`** — do not ship `pkg` executables.
- **Deferred items (gated off for controlled beta):** Dodo payments & billing (`PAYMENTS_ENABLED=false`), GitHub push webhook & `/p/[slug]` public changelog (`CHANGELOG_ENABLED=false`), Resend broadcasts until `EMAIL_FROM` + verified domain configured, private repo access.
