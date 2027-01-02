# Controlled-Beta Launch Checklist (`fix/prelaunch-security`)

**Updated:** `2027-01-02` *(Phase `C.2J-B.22` — authoritative source: [gitcontextgen_living_system_blueprint.md](../gitcontextgen_living_system_blueprint.md) §§4.38–4.61)*
**Branch / Source Checkpoint:** `origin/fix/prelaunch-security` (app tree identical to `6664e25`; `C.2J-B.22` ran ephemeral PG `17.6` Run `53291381347` **`36/36` PASSED** and removed the temporary workflow/harness — **NOT applied live, no historical migration files moved**; `28` excluded files preserved locally [`27` `.wrangler/` + `scripts/build-binaries.mjs`]; `origin/main` & `v1.0.1` untouched; **no live DB mutation, deployment, tag, or npm publication occurred**)

## Overall Track Status (Keep Tracks Separate)

| Track | Current Explicit Status | Summary |
| :--- | :--- | :--- |
| **Development checkpoint (`origin/fix/prelaunch-security`)** | **`COMPLETE AND PUSHED`** | `7`-commit checkpoint (`05ea5ba..849070c`), `C.2J-B.10` (`6163085`), `C.2J-B.12` (`78430ca`), `C.2J-B.13` (`6664e25`), and `C.2J-B.14` provenance-verified clean-build helper + §4.53 sync. Does **not** deploy Cloudflare Workers. |
| **Milestone 1 — Founder live test (`workers.dev`, pre-`.com`)** | **`PASS WITH WARNINGS — DEPLOYMENT BLOCKED / NO-GO`** | `C.2J-B.14` ran the **full hardened clean build end-to-end** (`BUILD_ID=iXKG_eEVCnWhU54PeWZWi`, `shell: false`, `-c core.autocrlf=false`, `manifestSha256` `77802cf8…0759`, `next-env.mjs` = `85` B empty `{}`, `0` secret/regex/public-path hits across `1,506` files in `5` encodings + binary, `1` positive + `6` negative provenance tests passed, `tsc 0`, `eslint 0/359`, `npm test 13/13`, `12/12` standalone, TypeSafe Stage A `2.15/4` / B `2.68/4` `pass_with_warnings`). **Active blockers:** live Worker re-verified `2027-01-02T10:10Z` as `2026-10-23` v`#56` (`GET /api/projects` spoofed `200` bypass); **`FOUNDER_TEST_USER_IDS`, `SUPABASE_SERVICE_ROLE_KEY`, `GITHUB_TOKEN` `VERIFIED ABSENT`** (`ALLOW_TEST_HEADERS` `VERIFIED ABSENT`); **rotate `RESEND_API_KEY` immediately**; tainted repo `.open-next/` still on disk (**DO NOT DEPLOY**); Supabase migrations/RLS & OAuth URLs `UNVERIFIED`; `keep-supabase-alive.yml` `disabled_inactivity`; `live_deepseek_api_unverified`. |
| **Web application beta (`workers.dev`)** | **`NO-GO — NOT READY FOR BETA`** | Retains live `2027-01-02` failures on `2026-10-23` v`#56` plus `5` root prod / `11` root full advisories (`5` prod + `6` non-prod incl. `minimatch` `GHSA-p9q2-3w37-w9wr`), untested browser-DOM Mermaid rendering (`DOMPurify`), separate Excel formula copy/paste/re-save risk, `12` standalone tests outside `tests/run-all.ts`, `359` ESLint warnings, deferred `C.2J-B.1` code backlog, and paid-only billing/entitlement work (`PAYMENTS_ENABLED=false`). Do **not** infer live deployment readiness from local tests or GitHub checkpoint push. |
| **MCP CLI local validation (`@gitcontextgen/core`)** | **`VALIDATED LOCALLY (WINDOWS) — PASS WITH WARNINGS`** | Separate deferred workstream. `0`/`0` MCP audits, `engines.node >=22.12.0`, `index.ts:378` fixed & re-frozen, `README.md:9` aligned, `23/23` 11-tool stdio checks (`verify-mcp-stdio-11tools.mjs` now committed in `88d0f8a`), and isolated Windows `npm pack` install test (`node:sqlite`, `67,814` B tarball). POSIX/Linux/macOS & remote GitHub tool path remain unverified. |
| **MCP CLI npm publication (`@gitcontextgen/core`)** | **`NOT AUTHORIZED / DEFERRED`** | Local npm-only workflow hardened through Phase `10E.8F-B.2` and `scripts/verify-mcp-stdio-11tools.mjs` committed (`88d0f8a`), **but** release remains unpublished, externally gated, and decoupled from the web founder live test (`v1.0.1` tag points to older commit `01e234f`, `actionlint` not run, real CI unexecuted, GitHub `npm-release` reviewers/branch-protection/`NPM_TOKEN`/npm 2FA/registry state unverified). |
| **Standalone binary distribution (`pkg`)** | **`DISABLED / BLOCKED`** | Raw Node 22 `pkg` executable crashes at runtime (`MODULE_NOT_FOUND`); experimental `esbuild` bundle silently falls back to `fallback_json`. Removed from active `.github/workflows/release.yml`; `scripts/build-binaries.mjs` remains excluded and untouched. |

> [!CAUTION]
> **Live Web Deployment Status (`https://repopulse-ai.singhnaveen360.workers.dev`, freshly re-verified `2027-01-02T10:10:55Z` in `C.2J-B.14`, Cloudflare deployment `a6c5d868` / `2026-10-23` v`#56`):**
> - Bare `GET /api/projects` returned `401`, **but spoofed `x-test-user-id` / `x-mock-user-id` headers returned `HTTP 200`** *(active live auth bypass on the `2026-10-23` build; fixed in committed source & stripped from built `middleware/handler.mjs`, **not yet deployed**; response body unread)*.
> - `GET /api/analyze` returned `HTTP 400` (pre-`C.2I-B`); `/privacy` and `/terms` returned **`HTTP 404`**; `/opengraph-image` returned **`HTTP 500`**; `Content-Security-Policy` was **absent**; `/api/mcp` returned `HTTP 200` `text/html` (`32,202` B); `/api/keepalive` returned `200` (`durationMs: 639`).
> - **`keep-supabase-alive.yml` is `disabled_inactivity` (last run `2026-12-23T20:58:21Z`), AND `gh api` shows `0` repo Actions secrets, `0` variables, and `0` environments (`2027-01-02T11:01Z`) — do NOT re-enable until `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `APP_URL` are restored.**
> - **Deployment NOT executed in `C.2J-B.16`.** Never claim production readiness or successful live founder testing without direct evidence.

---

# Part 0 — Immediate Milestone: Founder Live Test (`workers.dev`, Pre-`.com`) — `LIVE DEPLOYMENT NO-GO`

Goal: Verify the web app end-to-end with the founder's existing GitHub account on `workers.dev` **before** buying a `.com` domain (commercial model remains **paid-only** with `PAYMENTS_ENABLED=false`; optional MCP CLI/npm publication is deferred).

| Step | Action / Gate | Current Status |
| :--- | :--- | :--- |
| **0.1** | Scoped Tier 2 waiver: [src/lib/services/deepseekService.ts](../src/lib/services/deepseekService.ts) — founder-only `FREE`-tier Turnstile exemption (`L824`), `'deepseek-flash'` + top-level `thinking: { type: 'disabled' }`, `MAX_COMPLETION_TOKENS = 1200` preserved, conservative V4 Flash peak rates & clamping, status-only `logFallbackDiagnostic()`. Committed in `d806518` (`C.2J-B.9`). | **`COMMITTED & PUSHED (C.2J-B §4.43, C.2J-B.9) — LIVE API UNVERIFIED`** |
| **0.2** | Scoped Tier 2 waiver: [src/lib/actions.ts](../src/lib/actions.ts) (`+3/-3` provider-neutral `CLAUDE.md` phrases; dead `L256` guard untouched) + Tier 4 [src/components/HeroSection.tsx](../src/components/HeroSection.tsx) & [src/components/RepoWorkspaceView.tsx](../src/components/RepoWorkspaceView.tsx) (honest static sample, `403` rate-limit fix, neutral guest banner routing static sample to `/auth/login?next=/`, `UNKNOWN` archetype badge) + Tier 2 `engine.ts` / `csvExporter.ts` / `excelExporter.ts` / `types.ts` hardening (`C.2J-B.7` §4.46). Committed in `d806518` / `6116487` / `867c518`. | **`COMMITTED & PUSHED (C.2J-B–B.9)`** |
| **0.3** | Automated local checks (`tsc 0`, `npm run lint 0/359`, `npm test 13/13`, `12/12` standalone `EXIT=0`, `validate-rules 0`, `git diff --check 0`, `0` real secrets) + TypeSafe warnings (`C.2J-B.3` Stage C `3.08/4` `live_deepseek_api_unverified`; `C.2J-B.7` Stage B `3.39/4` / Stage C `blocking: 0.12`; `C.2J-B.7.1` Stage B `3.66/4` `pass_with_warnings` — NONE are clean `pass` verdicts). Browser-DOM Mermaid (`DOMPurify`) & live DeepSeek API remain untested. | **`COMPLETE WITH WARNINGS (LOCAL/MOCKED ONLY)`** |
| **0.4** | Founder rotates **`RESEND_API_KEY`** (accidentally echoed in `C.2J-B.12` local scan) and sets `FOUNDER_TEST_USER_IDS`, `SUPABASE_SERVICE_ROLE_KEY`, and `GITHUB_TOKEN` via `npx wrangler secret put` (`ALLOW_TEST_HEADERS` verified **absent**; `DEEPSEEK_API_KEY` name present / validity unverified; Upstash Redis & Turnstile absent; `GEMINI_API_KEY` unused legacy). | **`BLOCKED — ABSENT / ROTATION REQUIRED`** |
| **0.5** | Isolated PG `17.6` validation **COMPLETE (`C.2J-B.22` §4.61, Run `53291381347`: `36/36` PASSED, temp workflow removed)**. Next: founder approves applying [`supabase/migrations/202701020001_initial_bootstrap_schema.sql`](../supabase/migrations/202701020001_initial_bootstrap_schema.sql) to empty live `RepoAI` (Part A §3), runs the `6` verification queries + `get_advisors("security")` immediately after, aligns `14`-digit server timestamp + archives `5` historical `12`-digit files (Strategy B), verifies GitHub OAuth `workers.dev/auth/callback` URL (Part A §5), restores GH Actions secrets/vars (`0` currently), and re-enables `keep-supabase-alive.yml` (`disabled_inactivity`). | **`PG 17.6 36/36 PASSED — AWAITING LIVE APPLY APPROVAL`** |
| **0.6** | Isolated clean build via `node scripts/build-clean-worker.mjs --ref HEAD` (`git -c core.autocrlf=false archive` + `npm ci` `shell: false` + allowlisted env + `build-provenance.json` manifest — **NEVER deploy tainted repo `.open-next/`**). `C.2J-B.14` verified end-to-end `BUILD_ID=iXKG_eEVCnWhU54PeWZWi` (`EXIT=0`, `1,506` files, `0` secret/regex/public-path hits, `manifestSha256` `77802cf8…0759`, `1` positive + `6` negative provenance tests passed). Re-run/deploy only once Steps `0.4–0.5` pass. | **`HARDENED CLEAN BUILD & PROVENANCE VERIFIED (`C.2J-B.14`) — DEPLOY BLOCKED BY 0.4–0.5`** |
| **0.7** | Execute live desktop + mobile (`390×844`) smoke test: bare/spoofed `/api/projects` `401`, `GET /api/analyze` `405` / `POST` `401`, `/privacy`/`/terms`/`/opengraph-image` `200`, CSP present, `/api/mcp` JSON, payment routes `503`, founder GitHub OAuth login, 1 live public-repo AI analysis (`engine: 'deepseek'`, zero provider leak in `CLAUDE.md`), non-founder denial, save/reload/delete project. | **`NOT EXECUTED`** |

---

# Part A — Web Application (`workers.dev`) — `NO-GO`

## 1. Local Repository and Code Review

| Item | Status | Evidence / Notes |
| :--- | :--- | :--- |
| Local static typecheck | **`PASS (local)`** | `npx tsc --noEmit` exited `0` (`0` errors; verified `C.2J-B.9`, `2026-12-30`). |
| Local lint baseline | **`PASS WITH WARNINGS (local)`** | `npm run lint` exited `0` (`0` errors, **`359` warnings**; verified `C.2J-B.9`, `2026-12-30`). |
| Local automated root & standalone tests | **`PASS WITH WARNINGS (local — 13/13 static + 12/12 standalone)`** | `npm test` exited `0` (**`13/13` static suites** incl. `analyzer-engine 7/7` w/ Mermaid `11.16.1` Jison grammar parse & `export-utility 9/9` w/ all-5-tab `32,767`-char Excel checks). All **`12/12` standalone suites** exited `0` (`STANDALONE_FAILURES=0`; verified `C.2J-B.9`). **Warning:** `12` standalone test files are still **NOT** integrated into `tests/run-all.ts`, and browser-DOM Mermaid rendering (`DOMPurify`) is untested in Node. |
| Founder-only AI enforcement | **`PASS (local source) / SECRET UNSET`** | Committed in `d806518` (`src/lib/env.ts`, `src/app/api/analyze/route.ts`, `src/lib/actions.ts`, `src/lib/services/deepseekService.ts`, `src/lib/ai-engine.ts`). `FOUNDER_TEST_USER_IDS` Wrangler secret is **not configured** (`VERIFIED ABSENT`, `2027-01-02T10:45Z`). `ALLOW_TEST_HEADERS` is **`VERIFIED ABSENT`** (`2027-01-02T10:45Z`). |
| Root `engines.node` metadata | **`ALIGNED (local)`** | Committed in `e251f0e`: root `package.json` & `package-lock.json` declare `>=22.13.0` (local `v22.13.1`, CI `node-version: 22`). *Package metadata only — does **not** change Cloudflare `workerd` runtime.* |
| TypeSafe runtime & secret hygiene | **`PASS (local)`** | `0` real secrets or founder UUIDs in staged-content scan (`C.2J-B.9`) or doc diff scan (`C.2J-B.10`). TypeSafe remains dev-time audit only (`scratch/.env.typesafe`, never inspected/printed/modified). |
| `AGENTS.md` governance & checkpoint | **`COMPLETE AND PUSHED (C.2J-B.9)`** | All `4` approved Tier 2 cumulative diffs (`types.ts` `D3847132…940C`, `engine.ts` `574991E5…7A73`, `csvExporter.ts` `0ECDB39D…BFBF`, `excelExporter.ts` `9E6913A4…9AED`), resolved tracked Next.js `16.5.3`-managed `AGENTS.md` (`A88EE6FF…CC75`), and `scripts/verify-mcp-stdio-11tools.mjs` (`88d0f8a`) were committed across `7` commits (`e251f0e` → `849070c`, `74` files, `0` gaps/overlaps) and pushed to `origin/fix/prelaunch-security` (`849070c0077ad56e2a837cc1d37c8368b7c403c9`). **Excluded & preserved (`28` paths):** `27` unignored `.wrangler/` runtime files + `scripts/build-binaries.mjs`. All `4` Tier 2 files remain re-protected for any future edit. |
| Schema, CI & frozen-file backlog | **`OPEN (SCHEMA FIXED IN PREPARED BOOTSTRAP)`** | `projects.audience_tone` CHECK widened to `5` values in `202701020001_initial_bootstrap_schema.sql` & `supabase/schema.sql` (matches `api/projects/route.ts:14`; **NOT applied live** yet; TS unions in `types.ts:11`, `actions.ts:1834`, `readiness.ts:18` still `'technical' | 'marketing'`); `.github/workflows/ci-cd.yml:84` runs `npm run lint \|\| true` with stale `MockStore` warning (`line 69`); `.cursor/rules/project-rules.mdc` remains stale/conflicting & untouched (`Next.js 16.2.12`); `.wrangler/` remains unignored in `.gitignore`; frozen `src/lib/db.ts` retains `.select('*')`, `crypto.randomUUID().slice(0, 12)` `webhook_secret`, and 0-row delete/revoke returning `true`; frozen handlers (`webhooks/dodo/route.ts`, `webhook/github/route.ts`, `mcp-server/src/index.ts`, `github.ts`) require explicit Tier 1 waivers before enabling deferred features; `.env.example` omits `PAYMENTS_ENABLED`, `CHANGELOG_ENABLED`, `NEXT_PUBLIC_SUPPORT_EMAIL`, and `EMAIL_FROM`. |

## 2. Root Dependency Audit and Accepted Residual Risks

Audits freshly re-verified locally in Phase `0A` (`2026-12-30`; root `npm audit` exits `1`; MCP work does **not** affect root scopes):

| Scope | Historical (Phase 10D-A) | Current (`2026-12-30`) | Status |
| :--- | ---: | ---: | :--- |
| Root production (`npm audit --omit=dev`) | **5** | **5** (`0` crit, `2` high, `1` mod, `2` low) | **`OPEN — RESIDUAL RISK (founder sign-off pending)`** |
| Root full tree (`npm audit`) | **10** | **11** (`0` crit, `3` high, `6` mod, `2` low) | **`OPEN`** — `5` prod + **`6` non-prod** (`minimatch` `GHSA-p9q2-3w37-w9wr` [`mod`, dev-only, `fix=true`], `4` OpenNext/Terser `mod`, `1` test-only `xlsx@0.18.5` `high`) |

- **`PENDING FOUNDER SIGN-OFF` — Root production (`5` findings):** `exceljs@4.4.0` (`high`, via `unzipper` + nested `uuid`), `unzipper@0.10.14` (`GHSA-2756-j7rr-9464`, `high`, CVSS `8.1`; current export uses `writeBuffer()` + `JSZip`), nested `node_modules/exceljs/node_modules/uuid@8.3.2` (`GHSA-w5hq-g745-h8pq`, `mod`, CVSS `7.5`; `cf-rule-ext-xform.js` calls zero-arg `uuidv4()` only; root `uuid` is `14.0.1`), `katex@0.16.47` (`GHSA-238p-pmpm-9mq7`, `low`; `engine.ts` emits `0` `$$` blocks, Mermaid enforces `securityLevel: 'strict'` & `throwOnError: true`), and `mermaid@11.16.1` (`low`, solely via `katex`). Reassess if XLSX import is ever added.
- **`OPEN` — Root non-production (`6` findings):** OpenNext/Terser build chain (`4` `mod`: `terser` `GHSA-6jpm-p5cq-9q44`, CVSS `5.3`; suggested fix downgrades `@opennextjs/cloudflare` to `0.2.1` — breaking, do not apply), test-only `xlsx@0.18.5` (`1` `high`: `GHSA-4r6h-8v6p-xvw6` / `GHSA-5pgg-2g8v-p4x9`; no npm patch; actively used in `tests/export-utility.test.ts` on local buffers only), plus **`minimatch` (`GHSA-p9q2-3w37-w9wr`, `mod`, dev-only, `fix=true`)** identified in `C.2J-B.11`.

## 3. Supabase Migrations and RLS Verification — `BOOTSTRAP PREPARED, NOT APPLIED (C.2J-B.18, 2027-01-02T11:08Z)`

Live `RepoAI` (`ACTIVE_HEALTHY`, Postgres `17.6.1.147`) re-verified read-only via `supabase_mcp`: **`list_tables("public") = []`** and **`list_migrations = []`**. None of the base or hardening tables exist yet — running the `5` historical `2026121*.sql` files alone would fail.

- **`PREPARED — NOT APPLIED` (statically validated only; `psql`/`docker`/`supabase` CLIs absent locally):**
  - Apply **[`supabase/migrations/202701020001_initial_bootstrap_schema.sql`](../supabase/migrations/202701020001_initial_bootstrap_schema.sql)** via `supabase_mcp:apply_migration` **after explicit founder approval** (mirrored in [`supabase/schema.sql`](../supabase/schema.sql)).
  - Incorporates all `5` historical hardening migrations plus: widened `projects.audience_tone` CHECK (`5` values matching `src/app/api/projects/route.ts:14`), single owner-only `FOR ALL` policy on `projects`, explicit least-privilege grants on all `9` tables + `public_projects`, hardened `enforce_max_mcp_tokens_per_user()` (`SET search_path = ''`, per-user `pg_advisory_xact_lock`, `REVOKE EXECUTE` from `PUBLIC, anon, authenticated`), and portable `to_regprocedure`-guarded `REVOKE EXECUTE` on `public.rls_auto_enable()`.
  - **Historical `5` files preserved untouched (Strategy B recommended in `C.2J-B.19` §4.58):** `202612120001_lock_cache_store.sql`, `202612130001_project_memories.sql`, `202612130002_user_mcp_tokens.sql`, `202612160001_secure_public_projects_view.sql`, `202612190001_harden_mcp_tokens_and_grants.sql`. Do **not** falsely mark them applied. In a separate approved cleanup commit after apply, archive them to `supabase/archive/migrations/` (preserving Git history) and align the single bootstrap filename timestamp to the **exact version recorded by `supabase_mcp:apply_migration`** in `supabase_migrations.schema_migrations` so future `supabase migration list` / `db push` / `db reset` stay consistent.
- **`PENDING LIVE` — Run the 4 core RLS + security-boundary verification queries immediately after applying:**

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

-- 5. Confirm user_mcp_tokens column grants hide token_hash from anon & authenticated
SELECT grantee, column_name, privilege_type
FROM information_schema.role_column_grants
WHERE table_schema = 'public' AND table_name = 'user_mcp_tokens'
  AND grantee IN ('anon', 'authenticated')
ORDER BY grantee, privilege_type, column_name;

-- 6. Confirm SECURITY DEFINER functions revoke EXECUTE from anon/authenticated
SELECT p.proname, p.prosecdef, p.proconfig,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('rls_auto_enable', 'enforce_max_mcp_tokens_per_user')
ORDER BY p.proname;
```

## 4. Cloudflare Secrets and Runtime Bindings — `UNVERIFIED LIVE`

> **CRITICAL (`NEXT_PUBLIC_*` Build-Time Baking):** `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and optional `NEXT_PUBLIC_SUPPORT_EMAIL` must be set in the build environment **before** running `opennextjs-cloudflare build`.

- **`UNVERIFIED LIVE` — Runtime secrets via `wrangler secret put <NAME>` (never store values in Git or `.env.production`):**
  - Required / strongly recommended: `FOUNDER_TEST_USER_IDS` (**`ABSENT`** — mandatory; live AI fails closed `403`/local until set), `SUPABASE_SERVICE_ROLE_KEY` (**`ABSENT`** — mandatory for L2 cache, MCP token auth & admin DB calls in `src/lib/db.ts`; *not* called in `auth/callback/route.ts`), `GITHUB_TOKEN` (**`ABSENT`** — strongly recommended to avoid unauthenticated 60 req/hr limit in `src/lib/github.ts:144`), `DEEPSEEK_API_KEY` (**`PRESENT`**, validity unverified; `C.2J-B.15` Cloudflare API `2027-01-02T10:45Z`).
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

## 6. Clean Isolated OpenNext Build — `END-TO-END & PROVENANCE VERIFIED (C.2J-B.14) / TAINTED REPO .open-next/ STILL ON DISK`

> [!WARNING]
> Repo `.open-next/cloudflare/next-env.mjs` (`1,768` B, from `C.2J-B.12`) compiled `.env.local` private runtime secrets (`DEEPSEEK_API_KEY`, `GITHUB_TOKEN`, `RESEND_API_KEY`, `DODO_PAYMENTS_API_KEY`, `DODO_PAYMENTS_WEBHOOK_KEY`). **DO NOT deploy repo `.open-next/`** — rotate **`RESEND_API_KEY`** immediately. Always run **`node scripts/build-clean-worker.mjs`** (never raw `opennextjs-cloudflare build` while `.env.local` exists locally).

- **`PASS WITH WARNINGS (C.2J-B.14)`:** Full hardened build of `6664e25` completed end-to-end (`C:\Users\singh\AppData\Local\Temp\gcg-clean-build-6664e25-2027-01-02T10-14-09-111Z`, `BUILD_ID=iXKG_eEVCnWhU54PeWZWi`, `shell: false`, `-c core.autocrlf=false`, `next-env.mjs` = `85` B exact empty `{}`, `manifestSha256` `77802cf8…0759`, `provenanceSha256` `50821c1e…3b7c`, `0` secret/regex/public-path hits across `1,506` files = `1,459` text + `47` binary in `5` encodings, `anonKeyJwtIsServiceRole: false`, middleware test-header DCE confirmed, `over25MiB: 0`, `1` positive + `6` negative provenance tests passed). Caveats: unsigned manifest, `founderIdTokensConfiguredCount: 0` locally, `80` non-public server files embed the temp workspace path (`0` repo hits).

## 7. Web Deployment Authorization — `NOT AUTHORIZED`

- **`NOT GRANTED`:** Written founder approval to merge/deploy `fix/prelaunch-security`. Deploy via `npm run deploy` **only after** Sections 1–6 pass.
- **Emergency rollback:** `npx wrangler deployments list` → `npx wrangler rollback <PREVIOUS_DEPLOYMENT_ID>` *(do not drop additive Supabase tables; revert Git via `git revert`, never force-push)*.

## 8. Post-Deployment Security Smoke Tests — `CURRENT LIVE BUILD FAILS`

| Check | Required Result | Fresh Live Result (`2027-01-02T10:45Z`, v`#56`) |
| :--- | :--- | :--- |
| Normal unauthenticated `/api/projects` | **`401`** | `401` (`PASS`) |
| Spoofed test headers (`x-test-user-id` / `x-mock-user-id`) on `/api/projects` | **`401`** | **`200` (`FAIL` — critical bypass)** |
| Unauthenticated `GET /api/analyze` | **`405` (`Allow: POST`)** | **`400` (`FAIL` — pre-`C.2I-B`)** |
| Unauthenticated `POST /api/analyze` | **`401`** | Not re-probed (`C.2I-B` local) |
| `/privacy` | **`200`** | **`404` (`FAIL`)** |
| `/terms` | **`200`** | **`404` (`FAIL`)** |
| `/opengraph-image` | **`200`** | **`500` (`FAIL`)** |
| `/api/mcp` | **Expected JSON response** | **`200` HTML (`FAIL`)** |
| `Content-Security-Policy` (CSP) | **Present** | **Absent (`FAIL`)** |
| OAuth callback redirect (w/ spoofed `X-Forwarded-Host`) | **Pinned to `APP_ORIGIN`** | `307` pinned to `workers.dev` (`PASS`, `2026-12-30`) |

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

- **`UNVERIFIED`:** Real GitHub OAuth signup/login/logout (`read:user` only); live repo analysis (`engine: 'deepseek'`) + `CLAUDE.md`/`AGENTS.md`/`.cursor/rules/*.mdc` generation; browser-DOM Mermaid SVG rendering with `DOMPurify` (`securityLevel: 'strict'`; Node Jison grammar passed, DOM render untested); saved analysis persistence + `/dashboard/[id]` `fileTreeSummary` + two-account isolation; live `public.project_memories` save/recall/delete; live `/api/mcp` Bearer token round-trip & revocation (`token_hash` never exposed); manual CSV/XLSX opening in **Microsoft Excel, LibreOffice Calc, and Google Sheets** plus formula copy/paste/re-save risk (`32,767`-char cell cap is clamped locally & verified across all 5 sheets in `C.2J-B.7`/`B.7.1`); live Upstash rate limiting & correlation IDs.

---

# Part B — Standalone MCP CLI Local Validation (`@gitcontextgen/core`) — `PASS WITH WARNINGS (WINDOWS)`

| Check / Requirement | Explicit Status | Verified Evidence / Caveat |
| :--- | :--- | :--- |
| Beta distribution direction | **`DECIDED: npm-ONLY`** | Controlled beta targets `@gitcontextgen/core` via npm only. Standalone `pkg` binaries remain **`DISABLED / BLOCKED`**. |
| Standalone `mcp-server/` dependency audit | **`PASS (local)`** | Historical `10` (`2` crit, `4` high, `4` mod) cleared to **`0` prod / `0` full** (Phases 10E.2–10E.3: `@modelcontextprotocol/sdk@1.32.3`, single deduped `zod@4.6.7`; optional `@cfworker/json-schema@^4.1.1` warning only). |
| Node 22 engine & README alignment | **`PASS (local)`** | `mcp-server/package.json` & `mcp-server/package-lock.json` declare `engines.node >=22.12.0` (Phase 10E.4B, matching `commander@15.0.0`); `mcp-server/README.md:9` states `Node.js >= 22.12.0` (Phase 10E.8E). |
| Dependency-memory capture bug (`index.ts:378`) | **`FIXED & RE-FROZEN`** | Phase 10E.8B scoped Tier 1 waiver fixed `Object.entries()` on `string[]` `dependencies` (`+3/-3`, rebuilt `dist/index.js`, `'declared'` version placeholder). File returned to Tier 1 strictly protected. |
| Persistent 11-tool stdio regression test | **`PASS (local) — COMMITTED (88d0f8a)`** | `node scripts/verify-mcp-stdio-11tools.mjs` passed **`23/23`** (Phase 10E.8B; Zod 4 compat, all 11 tools, 4 negative checks, 200k-char payload, malformed JSON + `ping`, `dep` auto-capture max-5 `@declared`, zero Zod stderr, Windows cleanup). Committed in `88d0f8a` (`C.2J-B.9`); standalone — **NOT** integrated in `tests/run-all.ts`. |
| Isolated `npm pack` distribution test | **`PASS (local Windows)`** | `npm run test:cli` (`scripts/test-cli-distribution.mjs`, Phases 10E.8E & 10E.8F-B) packed `gitcontextgen-core-1.0.1.tgz` (`67,814` B, `57` files, excludes `src/`), installed into isolated temp npm prefix (isolated `HOME`/`USERPROFILE`/npmrc, no `npm link`), verified Windows `.cmd` shim, `--help`, `--version`, `init --silent`, `analyze --json`, WordPress fixture, stdio `mcp` (`tools/list` `11/11`, `5` `tools/call` checks), **`engine = node:sqlite`** (`memory.db`, no `memory.json`), and optional `GCG_CLI_TARBALL_OUTPUT` SHA-256 retention. |
| POSIX / Linux / macOS tarball validation | **`NOT VERIFIED`** | POSIX symlink shim branch in `scripts/test-cli-distribution.mjs` is coded but has **not** executed on Linux/macOS. |
| Remote GitHub MCP tool path (`analyzeRemoteGitHubRepo`) | **`NOT VERIFIED`** | Offline temp-repo tests do not exercise live GitHub URL tool paths. |
| Standalone binary packaging (`pkg` / `esbuild`) | **`DISABLED / BLOCKED`** | Raw `node22-win-x64` `pkg` exe crashes (`MODULE_NOT_FOUND`); experimental `esbuild` bundle silently falls back to `fallback_json` instead of `node:sqlite`. Linux/macOS binaries untested. |

---

# Part C — Standalone MCP CLI npm Publication (`@gitcontextgen/core`) — `NOT RELEASED / NOT AUTHORIZED`

Local tarball validation does **not** constitute public publication readiness. Every prerequisite below must be satisfied and explicitly approved before any publish run:

| Prerequisite | Explicit Status | Action / Verification Required |
| :--- | :--- | :--- |
| Commit `scripts/verify-mcp-stdio-11tools.mjs` | **`COMPLETE (COMMITTED IN 88d0f8a)`** | Committed in the `C.2J-B.9` checkpoint on `fix/prelaunch-security` (`88d0f8ae965232749c3162bb09d062a1a9f6df13`), satisfying `.github/workflows/release.yml:176-180` for commits built from this branch. |
| Tag checkpoint branch cleanly (new tag) | **`PENDING`** | Existing annotated Git tag `v1.0.1` points to older commit `01e234f47258a1b544dcf528e2a23aeffa2d97d3` and **must NOT be reused**. Align `mcp-server/package.json` version with a new SemVer tag (`vX.Y.Z` or `vX.Y.Z-prerelease`) only when separately authorized. |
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
- **MCP CLI npm-only controlled beta:** **`NOT AUTHORIZED / DEFERRED`** — requires Part C prerequisites and explicit founder publication approval.
- **Standalone binary release:** **`DISABLED / BLOCKED`** — do not ship `pkg` executables (`scripts/build-binaries.mjs` remains excluded and untouched).
- **Deferred items (gated off for controlled beta):** Dodo payments & billing (`PAYMENTS_ENABLED=false`), GitHub push webhook & `/p/[slug]` public changelog (`CHANGELOG_ENABLED=false`), Resend broadcasts until `EMAIL_FROM` + verified domain configured, private repo access.
