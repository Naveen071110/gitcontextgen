# Pre-Launch Deployment & Operations Checklist

Complete every section below in order before switching `fix/prelaunch-security` live on Cloudflare Workers.

---

## a) Cloudflare Workers Secrets, Build Variables & Runtime Vars

> **CRITICAL (`NEXT_PUBLIC_*` Build-Time Baking):** Next.js inlines `NEXT_PUBLIC_*` environment variables into client JS bundles during `npm run build` / `opennextjs-cloudflare build`. You **MUST** set `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and (optionally) `NEXT_PUBLIC_SUPPORT_EMAIL` in your build environment / `wrangler.jsonc` / `.env.production` **before** running `npm run build:worker`. Setting `NEXT_PUBLIC_*` only as runtime Worker secrets after build will NOT update client bundles.

### 1. Cloudflare Runtime Secrets (`wrangler secret put <NAME>`)

Run these exact commands (values are entered interactively and never stored in git or `.env.production`):

```bash
# Required for MVP Launch
wrangler secret put SUPABASE_SERVICE_ROLE_KEY
wrangler secret put GITHUB_TOKEN
wrangler secret put DEEPSEEK_API_KEY

# Recommended for Anti-Bot & Distributed Rate Limiting
wrangler secret put CLOUDFLARE_TURNSTILE_SECRET_KEY
wrangler secret put UPSTASH_REDIS_REST_URL
wrangler secret put UPSTASH_REDIS_REST_TOKEN

# Optional / Post-MVP (Leave unset or set after Payments/Changelog launch)
wrangler secret put DODO_PAYMENTS_API_KEY
wrangler secret put DODO_PAYMENTS_WEBHOOK_SECRET
wrangler secret put DODO_PAYMENTS_WEBHOOK_KEY
wrangler secret put RESEND_API_KEY
wrangler secret put GITHUB_WEBHOOK_SECRET
```

> Secret names removed from local `.env.production` (do NOT put these back into `.env.production` — bind via `wrangler secret put` or `wrangler.jsonc` non-secret vars when needed):
> `DODO_PAYMENTS_API_KEY`, `DODO_PAYMENTS_WEBHOOK_SECRET`, `DODO_PAYMENTS_WEBHOOK_KEY`, `DODO_PRODUCT_STARTER_MONTHLY`, `DODO_PRODUCT_STARTER_ANNUAL`, `DODO_PRODUCT_PRO_MONTHLY`, `DODO_PRODUCT_PRO_ANNUAL`, `DODO_PRODUCT_AGENCY_MONTHLY`, `DODO_PRODUCT_AGENCY_ANNUAL`, `DODO_PRODUCT_DFY_SETUP`, `NEXT_PUBLIC_DODO_MODE`, `RESEND_API_KEY`, `GITHUB_WEBHOOK_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `DEEPSEEK_API_KEY`, `GITHUB_TOKEN`.

### 2. Non-Secret Runtime & Build Vars (`wrangler.jsonc` -> `"vars"` + GitHub Actions)

Set these in Cloudflare Workers **Settings -> Variables & Secrets** (and match `"vars"` in `wrangler.jsonc`):

```toml
NEXT_PUBLIC_APP_URL=https://repopulse-ai.singhnaveen360.workers.dev
NEXT_PUBLIC_SUPPORT_EMAIL=          # Optional public support email (e.g. support@yourdomain.com)
PAYMENTS_ENABLED=false              # Server-side flag: keep false until Dodo billing is ready
CHANGELOG_ENABLED=false             # Server-side flag: keep false until /p/[slug] & GitHub webhook are rebuilt
```

Also set in **GitHub Repository Settings -> Secrets and variables -> Actions** so `.github/workflows/ci-cd.yml` and `.github/workflows/keep-supabase-alive.yml` run:
- **Variables (`vars`):** `APP_URL` = `https://repopulse-ai.singhnaveen360.workers.dev`
- **Secrets (`secrets`):** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`

---

## b) Supabase Setup, Migration & RLS Verification

### 1. Execute RLS Lockdown & Second Brain Migrations
Open the **Supabase Dashboard -> SQL Editor**, paste and run these migrations in order:
1. [`supabase/migrations/202612120001_lock_cache_store.sql`](../supabase/migrations/202612120001_lock_cache_store.sql) *(Locks `cache_store`, `subscribers`, and adds `security_invoker` `public_projects`)*
2. [`supabase/migrations/202612130001_project_memories.sql`](../supabase/migrations/202612130001_project_memories.sql) *(Creates `public.project_memories` with owner-only RLS)*
3. [`supabase/migrations/202612130002_user_mcp_tokens.sql`](../supabase/migrations/202612130002_user_mcp_tokens.sql) *(Creates `public.user_mcp_tokens` with owner-only RLS for SHA-256 Bearer MCP tokens)*
4. [`supabase/migrations/202612160001_secure_public_projects_view.sql`](../supabase/migrations/202612160001_secure_public_projects_view.sql) *(Rebuilds `public.public_projects` with `security_invoker = true` and revokes `anon` enumeration)*
5. [`supabase/migrations/202612190001_harden_mcp_tokens_and_grants.sql`](../supabase/migrations/202612190001_harden_mcp_tokens_and_grants.sql) *(Revokes `anon`/`PUBLIC` grants across private tables, hides `token_hash` from client `SELECT`, removes unused `UPDATE` policy, adds DB-level 5-token cap trigger, and adds case-insensitive `subscribers` email index)*

### 2. Verify Row Level Security (RLS) & Policies
Run this verification query in the Supabase SQL Editor immediately after applying the migration:

```sql
-- 1. Confirm RLS is enabled (rowsecurity = true) on every public table
SELECT schemaname, tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

-- 2. Inspect all active RLS policies (ensure ZERO permissive write policies with qual/with_check = true for anon/authenticated)
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 3. Confirm anon and authenticated have NO unauthorized grants on cache_store, subscribers, or public_projects
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('cache_store', 'subscribers', 'projects', 'public_projects')
  AND grantee IN ('anon', 'authenticated')
ORDER BY table_name, grantee, privilege_type;

-- 4. Confirm public_projects enforces security_invoker = true
SELECT c.relname, c.reloptions
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'public_projects';
```

### 3. Auth URL Configuration & GitHub Provider
In **Supabase Dashboard -> Authentication -> URL Configuration**:
- **Site URL:** `https://repopulse-ai.singhnaveen360.workers.dev` (update when switching to custom domain)
- **Redirect URLs:** add:
  - `https://repopulse-ai.singhnaveen360.workers.dev/auth/callback`
  - `http://localhost:3000/auth/callback` (local dev only)

In **Supabase Dashboard -> Authentication -> Providers -> GitHub**:
- Confirm **GitHub Enabled** is toggled ON.
- Confirm **Client ID** and **Client Secret** match your GitHub OAuth App.

---

## c) GitHub OAuth App Configuration & Scope Note

1. Open **GitHub -> Settings -> Developer settings -> OAuth Apps -> Your App**:
   - **Homepage URL:** `https://repopulse-ai.singhnaveen360.workers.dev`
   - **Authorization callback URL:** `https://<YOUR-SUPABASE-PROJECT-REF>.supabase.co/auth/v1/callback`
2. **OAuth Scope Change (`H-04`):**
   - Login and signup now request strictly `read:user` (identity only, no `repo` write/private scope). Public repository analysis is fetched using the server `GITHUB_TOKEN`.
   - **Existing Users Caveat:** Any user who signed in prior to this change still retains their previously granted broad OAuth token scopes on GitHub until they revoke the OAuth app in **GitHub Settings -> Applications -> Authorized OAuth Apps** or re-authorize cleanly.
   - **Why Private Repos Are Deferred for MVP:** Only `PricingSection` (paid `Agency Team`, currently disabled as `Coming Soon` under `PAYMENTS_ENABLED=false`) and `FaqSection` (mentioning Pro/Enterprise read-only PAT / GitHub App) advertised private repos, whereas `README.md` and the active Free MVP serve public repositories only.

---

## d) Secret Rotation Checklist

Because `.env.local` and `.env.production` previously held real credential values locally on disk (and `.github/workflows/keep-supabase-alive.yml` previously held a hardcoded Supabase project URL and public `anon` JWT in git history):

- Rotate immediately if you cannot be 100% certain `.env.local` or `.env.production` values were never pasted, shared, or exposed outside Cloudflare/Supabase dashboards:
  1. `DEEPSEEK_API_KEY` (generate new key in DeepSeek Platform, then `wrangler secret put DEEPSEEK_API_KEY`)
  2. `GITHUB_TOKEN` (revoke & regenerate fine-grained public read-only PAT in GitHub Settings, then `wrangler secret put GITHUB_TOKEN`)
  3. `SUPABASE_SERVICE_ROLE_KEY` (rotate JWT/service secret in Supabase Project Settings -> API ONLY if exposed, and re-bind via `wrangler secret put SUPABASE_SERVICE_ROLE_KEY`)
  4. `DODO_PAYMENTS_API_KEY`, `DODO_PAYMENTS_WEBHOOK_SECRET`, `DODO_PAYMENTS_WEBHOOK_KEY` (rotate before enabling `PAYMENTS_ENABLED=true`)
- **Note on Supabase Anon Key in Git History (`H-01`):** The historical `anon` key JWT in commit history is public by design (`role: "anon"`). History is intentionally preserved without rewriting git history; security depends on strict RLS policies enforced in `C-02` (`supabase/migrations/202612120001_lock_cache_store.sql`). Audited committed files/history for `SUPABASE_SERVICE_ROLE_KEY` and live non-anon secrets: none found in committed files.

---

## e) Post-Deploy Smoke Checks (`curl`)

Replace `<APP_URL>`, `<SUPABASE_URL>`, and `<SUPABASE_ANON_KEY>` before running:

```bash
APP_URL="https://repopulse-ai.singhnaveen360.workers.dev"
SUPABASE_URL="https://<your-ref>.supabase.co"
SUPABASE_ANON_KEY="<your-public-anon-key>"

# 1. Supabase cache_store write blockade -> Expect HTTP 401 or 403
curl -i -s -X POST "$SUPABASE_URL/rest/v1/cache_store" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"key":"probe","data":{}}'

# 2. /dashboard/agency unauthenticated -> Expect HTTP 404 or 302/307 redirect to /auth/login
curl -i -s "$APP_URL/dashboard/agency"

# 3. Fake sb- cookie bypass check on /dashboard -> Expect HTTP 307 redirect to /auth/login (NOT 200)
curl -i -s -H "Cookie: sb-bypass=1" "$APP_URL/dashboard"

# 4. Billing gate check on POST /api/checkout -> Expect HTTP 503 {"error":"Billing is not available yet"}
curl -i -s -X POST "$APP_URL/api/checkout" \
  -H "Content-Type: application/json" \
  -d '{"productId":"pdt_test"}'

# 5. Test header bypass check on GET /api/projects -> Expect HTTP 401 Unauthorized
curl -i -s -H "x-test-user-id: usr_attacker" -H "x-mock-user-id: usr_attacker" "$APP_URL/api/projects"

# 6. Foreign X-Forwarded-Host check on /auth/callback -> Location header MUST stay on $APP_URL (never workers.dev.evil.com)
curl -i -s -H "X-Forwarded-Host: workers.dev.evil.com" "$APP_URL/auth/callback?next=//evil.com" | grep -i location

# 7. Unauthenticated Server Action POST rejection -> Expect non-2xx or {"success":false,"error":"Unauthorized..."}
curl -i -s -X POST "$APP_URL/dashboard" \
  -H "Accept: text/x-component" \
  -H "Next-Action: 0000000000000000000000000000000000000000" \
  -H "Content-Type: text/plain;charset=UTF-8" \
  -d '[]'

# 8. Remote MCP unauthenticated rejection + GET discovery check
curl -i -s "$APP_URL/api/mcp"
curl -i -s -X POST "$APP_URL/api/mcp" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# 9. Verify public_projects cannot be enumerated via Supabase anon key -> Expect HTTP 401/403 or []
curl -i -s "$SUPABASE_URL/rest/v1/public_projects?select=*" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $SUPABASE_ANON_KEY"

# 10. Verify legal routes & OpenGraph image on live domain -> Expect HTTP 200
curl -I -s "$APP_URL/privacy"
curl -I -s "$APP_URL/terms"
curl -I -s "$APP_URL/opengraph-image"
```

---

## f) Deployment & Rollback Procedure

### Controlled Beta Deployment Steps (In Order)
1. Merge `fix/prelaunch-security` into `main` only after confirming clean local tests and build (`git switch main && git merge --ff-only fix/prelaunch-security`).
2. Execute the 5 Supabase SQL migrations in **Supabase SQL Editor** (Section b.1) and run the 4 verification queries (Section b.2).
3. Bind all required secrets via `wrangler secret put <NAME>` (Section a.1) and confirm build/runtime vars in Cloudflare (`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPPORT_EMAIL`, `PAYMENTS_ENABLED=false`, `CHANGELOG_ENABLED=false`).
4. Build and deploy:
   ```bash
   cd mcp-server && npm run build && cd ..
   npx tsc --noEmit && npm run lint && npm test
   npm run deploy
   ```
5. Execute all 10 smoke checks in Section (e), plus 1 authenticated GitHub login -> save repo -> `/dashboard/[id]` open -> `/api/mcp` Bearer call.

### Emergency Rollback Procedure
- **Cloudflare Worker Rollback (Instant):**
  ```bash
  npx wrangler deployments list
  npx wrangler rollback <PREVIOUS_DEPLOYMENT_ID>
  ```
- **Git Revert:** Revert the deployment commit on `main` (`git revert <commit>`) or check out the previous tag; avoid `git push --force`.
- **Database Rollback:** `project_memories`, `user_mcp_tokens`, and `public_projects` (`security_invoker`) migrations are additive/idempotent and backward-compatible with older read paths without deleting data; do not drop user tables during rollback.

---

## g) Deferred Items & Rationale

1. **GitHub Push Webhook (`/api/webhook/github`) & Public Changelog (`/p/[slug]`):**
   - Gated off (`CHANGELOG_ENABLED=false`) -> webhook returns `404`, `/p/[slug]` returns `notFound()`, release/subscriber actions return disabled.
   - **To enable later:** Ensure `/api/webhook/github` reads project records/secrets via `createAdminClient()` (instead of session-scoped `createClient()`), enforces valid HMAC-SHA256 signature verification against `projects.webhook_secret`, and rewrites `/p/[slug]` as a server-rendered route querying `public.public_projects` (without `webhook_secret` or `user_id`).
2. **Upstash Redis Rate Limiting & Webhook Idempotency:**
   - Code routes rate limits and Dodo webhook replay deduplication through `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` via `src/lib/redis.ts` when configured, and logs a production startup warning when missing.
   - **Caveat:** Until Upstash Redis env vars are bound on Cloudflare, in-memory Maps are per-Worker isolate and will reset on cold starts or diverge across concurrent Workers.
3. **Custom Email Sending Domain (`EMAIL_FROM` & Resend):**
   - Removed legacy `updates@repopulse.ai` default. Configure verified domain + `EMAIL_FROM` + `RESEND_API_KEY` before enabling notifications. Until then, `sendBroadcastEmail()` degrades gracefully with a clear log.
4. **Private Repository Support:**
   - OAuth scopes are narrowed to `read:user`. Supporting private repositories safely in a future Pro/Enterprise release should use a dedicated **GitHub App installation** or user-scoped **fine-grained read-only PAT** rather than broad `repo` OAuth grants.
5. **Published CLI / MCP Server Package (`mcp-server/`):**
   - Added `GITCONTEXTGEN_URL` env override in `mcp-server/src/utils/config.ts` while preserving the published `https://gitcontextgen.com` default so existing CLI installs do not break before custom domain launch. Re-publish `@gitcontextgen/core` after domain cutover if desired.
6. **Dependency Advisories (`npm audit --omit=dev`):**
   - Production dependency audit reported 20 advisories (1 low, 8 moderate, 10 high, 1 critical — including `next` advisories targeting Image Optimization / `use cache` / Windows server, `dompurify`, `zod`, and `exceljs` transitives). Security-relevant packages are pinned to exact versions matching `@opennextjs/cloudflare@1.20.2`; evaluate upgrading `next` (>=16.5.2+) together with `@opennextjs/cloudflare` cleanly in a dedicated post-launch PR.
