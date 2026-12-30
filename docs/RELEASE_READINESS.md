# GitContextGen (`repopulse-ai`) — Release Readiness Record

**Updated:** `2026-12-30` *(Phase `C.2J-B.5` documentation reconciliation — authoritative source: [gitcontextgen_living_system_blueprint.md](../gitcontextgen_living_system_blueprint.md) §§4.38–4.45)*
**Branch / HEAD:** `fix/prelaunch-security` @ `05ea5ba9105fa13e4c95b8371258d5a19384779b` (`0` staged / `57` modified tracked / `45` untracked: `27` `.wrangler/` + `scripts/verify-mcp-stdio-11tools.mjs` + `4` `src/components/*` + `src/lib/sanitizer/l2CacheSanitizer.ts` + `12` `tests/*.test.ts` — uncommitted, NOT tagged, NOT published, NOT deployed)
**Phase Status:** Phase `10C.2` complete locally · `10D-A/B` complete · `10E.1–10E.8F-C` complete locally (MCP CLI npm-only deferred track) · Phases `2B.2G`–`2C-1C-C.2I-B` complete locally (founder-only AI enforcement §4.38) · `2C-1C-C.2I-C` read-only audit (§4.39) · Phase `0A` (§4.40) · Phase `0B` (§4.41) · `C.2J-A.1` (§4.42) · `C.2J-B` (§4.43) · `C.2J-B.3` (§4.44, untruncated Stage C `pass_with_warnings`, `3.08/4`, `live_deepseek_api_unverified`) · **`C.2J-B.5` docs & governance reconciled (§4.45)** · **Founder diff review, GitHub checkpoint, live founder test (`workers.dev`, pre-`.com`), and final beta gates pending**

> **Safety Statement:** Phases `10D-A`, `10D-B`, `10E.6`, `10E.8F-C`, `2C-1C-C.2I-C`, `0A`, `0B`, `C.2J-A.1`, `C.2J-B.4`, and `C.2J-B.5` modified **documentation only** (or performed strictly read-only audits — zero code, workflow, manifest, lockfile, secret, GitHub setting, migration, or deployment changes). GitHub pushes do **not** auto-deploy Cloudflare Workers (manual `npm run deploy` only). TypeSafe AI remains strictly an independent **development-time audit tool** with zero SDK, runtime, build, CI, or deployment dependency (mandatory Stage A/B/C gates for implementation phases). No commit, push, tag, npm publication, GitHub Release, or deployment is authorized.

---

## 1. Separate Readiness Verdicts (5 Independent Surfaces / Milestones)

| # | Release Surface / Milestone | Verdict | Primary Basis |
| :--- | :--- | :--- | :--- |
| **0** | **Immediate milestone: Founder live test (`workers.dev`, pre-`.com`)** | **`LIVE DEPLOYMENT NO-GO — EXTERNAL & DEPLOY BLOCKERS OPEN`** | Test via existing GitHub account on `workers.dev` **before** purchasing `.com`. Local founder-only AI enforcement (`C.2I-B`), Turnstile exemption / `'deepseek-flash'` / `thinking: disabled` / V4 pricing / `CLAUDE.md` neutrality (`C.2J-B` §4.43), and `HeroSection` / `RepoWorkspaceView` UX corrections (`C.2J-B.3` §4.44; untruncated Stage C `pass_with_warnings`, `3.08/4`, `live_deepseek_api_unverified` — NOT a clean pass) are complete locally. **Still open:** `FOUNDER_TEST_USER_IDS` unset, live DeepSeek API unverified, stale `.open-next/worker.js` (`2026-12-21`), stale live build (`2026-12-28`), and unverified Supabase/Cloudflare/Redis/Turnstile/OAuth settings. |
| **1** | **Web application controlled beta (`https://repopulse-ai.singhnaveen360.workers.dev`)** | **`NO-GO`** | Historical Phase `10D-A` `2026-12-28` live probe (not re-probed in `0A`–`C.2J-B.5`) confirmed stale pre-`fix/prelaunch-security` build (spoofed-header `/api/projects` `200`, `/privacy` & `/terms` `404`, `/opengraph-image` `500`, missing CSP, HTML `/api/mcp`); stale `.open-next/worker.js`; root audits `5` prod + **`6` non-prod = `11` full** open; deferred `C.2J-B.1` code backlog; paid-only commercial model (`PAYMENTS_ENABLED=false`) awaiting entitlement & credit controls. |
| **2** | **MCP CLI local distribution (`@gitcontextgen/core`, Windows)** | **`VALIDATED LOCALLY — PASS WITH WARNINGS (DEFERRED TRACK)`** | `mcp-server/` prod/full audits **`0`/`0`** (10E.2–10E.3), `engines.node >=22.12.0` (10E.4B), `index.ts:378` fixed & re-frozen (10E.8B), `README.md:9` aligned (10E.8E), `verify-mcp-stdio-11tools.mjs` **`23/23`**, and isolated Windows `npm pack` install test passed (`gitcontextgen-core-1.0.1.tgz`, `67,814` B, `57` files, **`node:sqlite`**). **Caveats:** Linux/macOS POSIX shim & remote GitHub tool paths untested; `verify-mcp-stdio-11tools.mjs` untracked. |
| **3** | **MCP CLI npm publication (`registry.npmjs.org`)** | **`NOT RELEASED / NOT AUTHORIZED — DEFERRED & EXTERNALLY GATED`** | Separate workstream decoupled from the web founder live test. Local workflow hardening completed through Phase `10E.8F-B.2`, **but** unpublished, no CI run executed, `scripts/verify-mcp-stdio-11tools.mjs` untracked, `v1.0.1` tag points to older commit `01e234f` (cannot be reused), and external GitHub/npm prerequisites remain unverified. |
| **4** | **Standalone binary distribution (`@yao-pkg/pkg`)** | **`DISABLED / BLOCKED`** | Raw `node22-win-x64` `pkg` exe crashes at runtime (`MODULE_NOT_FOUND` on `@modelcontextprotocol/sdk/server/index.js`); experimental `esbuild` bundle silently falls back from `node:sqlite` to `fallback_json`. Linux/macOS binaries untested. Disabled in `.github/workflows/release.yml`. |

*(Historical TypeSafe advisory opinion, `jev-1.14.0`, Phase 10D-A `2026-12-28`: `conditionally_ready` [`conf: 0.96`], score `1.01/4` [`conf: 0.89`], `live_stale_bypass_is_critical_blocker: 0.95`, `highest_priority_next_step: deploy_and_ops` [`conf: 1.00`]. Later Phase 10E.7–10E.8F-B advisory checks are recorded in Blueprint Section 4.9.8. Treated strictly as second opinions, never as release approvals.)*

---

## 2. Detailed Readiness Evidence by Surface

| Surface / Sub-Area | Status | Verification Class | Key Evidence & Caveats |
| :--- | :--- | :--- | :--- |
| **Local web app code** | `CONDITIONALLY READY (LOCAL TESTS GREEN; LIVE API UNVERIFIED)` | Phase `C.2J-B.3` (`2026-12-30`) | `tsc --noEmit` **`0`** · `npm run lint` `0` errors / **`359` warnings** · `npm test` **`13/13`** static suites + **`7/7`** standalone suites `EXIT=0` (`12` untracked `tests/*.test.ts` NOT in `npm test`) · TypeSafe Stage C: `HTTP 200`, `jev-1.14.0`, **`pass_with_warnings`** (`conf: 0.93`, `3.08/4`, `live_deepseek_api_unverified: 0.95` — NOT a clean pass). **Open:** live DeepSeek API compatibility, stale `.open-next/worker.js` (`2026-12-21`), `supabase/schema.sql:15` `audience_tone` mismatch, `.github/workflows/ci-cd.yml:84` `npm run lint \|\| true`, deferred `C.2J-B.1` code backlog, and frozen `src/lib/db.ts` backlog. |
| **Root production dependencies** | `RESIDUAL RISK (OPEN)` | Verified locally (Phase `0A`, `2026-12-30`) | **`5` findings** (`0` crit, `2` high, `1` mod, `2` low — **unchanged by MCP work**): `exceljs@4.4.0` (`high`), `unzipper@0.10.14` (`GHSA-2756-j7rr-9464`, `high`, CVSS `8.1`; current export uses `writeBuffer()` + `JSZip`), nested `node_modules/exceljs/node_modules/uuid@8.3.2` (`GHSA-w5hq-g745-h8pq`, `mod`, CVSS `7.5`; zero-arg `uuidv4()` only; root `uuid` is `14.0.1`), `katex@0.16.47` (`GHSA-238p-pmpm-9mq7`, `low`; `0` `$$` in `engine.ts`, Mermaid `securityLevel: 'strict'` + `throwOnError: true`), `mermaid@11.16.1` (`low`, via `katex`). Formal founder risk acceptance pending. |
| **Root dev / build dependencies** | `RESIDUAL RISK (OPEN)` | Verified locally (Phase `0A`, `2026-12-30`) | **`6` non-prod findings** (`5` prod + **`6` non-prod = `11` full**: `0` crit, `3` high, `6` mod, `2` low — **`+1` mod dev-only** vs historical `10`; specific new package name not yet inspected). Historical `5` non-prod findings comprised OpenNext/Terser (`4` `mod`, `GHSA-6jpm-p5cq-9q44`; do not downgrade OpenNext to `0.2.1`) and test-only `xlsx@0.18.5` (`1` `high`, no patch). Root `engines.node >=22.13.0` (Phase 10E.4B; metadata only, does not alter Cloudflare `workerd`). |
| **Live Cloudflare web deployment** | **`NO-GO`** | Verified live (Phase `10D-A` `2026-12-28`, not re-probed) | Bare `/api/projects`: `401` · Spoofed test headers `/api/projects`: **`200` (CRITICAL bypass on stale build; fixed in local source)** · `/privacy` & `/terms`: **`404`** · `/opengraph-image`: **`500`** · CSP: **absent** · `/api/mcp`: `200` `text/html` (`32,207` B) · `/auth/callback` spoofed `X-Forwarded-Host`: `307` pinned to `workers.dev` · `/api/health`: `200` (`supabase`, `resend`, `aiEngine` bound) · `/api/keepalive`: `200`. **GitHub push does NOT auto-deploy Worker.** |
| **Supabase & external web config** | **`UNVERIFIED`** | Not verified | 5 migrations (`202612120001`–`202612190001`) exist locally; `createAdminClient()` / `MockStore` fail closed locally (`503`). **`FOUNDER_TEST_USER_IDS` Wrangler secret is NOT configured.** Live migration state, RLS query output, `SUPABASE_SERVICE_ROLE_KEY`, `GITHUB_TOKEN`, `CLOUDFLARE_TURNSTILE_SECRET_KEY`, `UPSTASH_REDIS_REST_*`, `ALLOW_TEST_HEADERS` unset, GitHub OAuth URLs, and Supabase redirect allowlist remain **UNVERIFIED**. |
| **Web authenticated E2E & manual exports** | **`UNVERIFIED`** | Not verified | Live GitHub OAuth login/logout, repo selection, saved-project reopen, live `/api/mcp` Bearer round-trip, headless-browser Mermaid SVG render, and manual **Excel / LibreOffice Calc / Google Sheets** opening (plus deferred `32,767`-char Excel cell cap) remain unexecuted. |
| **MCP CLI local distribution** | **`PASS WITH WARNINGS (WINDOWS)`** | Verified locally (Phases 10E.2–10E.8F-B) | Historical `10` advisories cleared to **`0` prod / `0` full** (`@modelcontextprotocol/sdk@1.32.3`, single deduped `zod@4.6.7`, `commander@15.0.0`; optional `@cfworker/json-schema@^4.1.1` warning only). `verify-mcp.mjs` `4/4` · `verify-mcp-stdio-11tools.mjs` **`23/23`** (`11/11` tools invoked) · `test-cli-distribution.mjs` Windows isolated `.tgz` install (`67,814` B, `57` files, `tools/list` `11/11`, `5` `tools/call` checks, **`node:sqlite`**, zero `memory.json`, `GCG_CLI_TARBALL_OUTPUT` SHA-256 retention verified). `index.ts:378` fixed & re-frozen (10E.8B); `mcp-server/README.md:9` aligned to `>=22.12.0` (10E.8E). |
| **MCP CLI npm publication** | **`NOT RELEASED / NOT AUTHORIZED`** | Static checks & isolated simulations only | `.github/workflows/release.yml` hardened locally (Section 3), **never executed on GitHub Actions**. External settings & commit prerequisite remain open (Section 4). |
| **Standalone `pkg` binary** | **`DISABLED / BLOCKED`** | Isolated Windows repro (10E.8C–10E.8D) | Raw `node22-win-x64` `pkg` exe crashes (`MODULE_NOT_FOUND` due to `@yao-pkg/pkg@6.27.0` + SDK ESM/CJS `"exports"` mismatch); `esbuild` bundled exe silently degrades from `node:sqlite` to `fallback_json`. |

---

## 3. Release Workflow Safeguards (`.github/workflows/release.yml`, `289` lines)

Verified by static YAML/shell inspection and isolated Git Bash simulations (**not** yet executed on real GitHub Actions):

1. **Least-privilege permissions:** Top-level and per-job `permissions: contents: read` (`packages: write`, `id-token: write`, and `contents: write` removed).
2. **Explicit manual publication opt-in:** `publish_npm` boolean input defaults to `false`; `publish-npm` runs only when `github.event_name == 'workflow_dispatch' && inputs.publish_npm == true`.
3. **Tag push cannot publish:** `push.tags: ['v*.*.*']` triggers `pre-flight-and-pack` only (validate + upload tarball artifact).
4. **Default-branch workflow-definition guard:** `pre_checkout` (`L50–91`) requires `github.ref_type == 'branch' && github.ref_name == github.event.repository.default_branch` on `workflow_dispatch` (dynamic; no hardcoded `main`).
5. **Exact release-tag checkout:** `actions/checkout@v4` (`L94–98`) checks out `refs/tags/<target_tag>` on `workflow_dispatch` (and `github.ref` on `push.tags`) with `fetch-depth: 0` and `fetch-tags: true`.
6. **Tag existence & peeled commit verification:** `tag_check` (`L107–143`) verifies `git show-ref --verify --quiet "refs/tags/${TARGET_TAG}"` and resolves peeled `refs/tags/${TARGET_TAG}^{commit}`.
7. **Tag-to-HEAD comparison:** Fails if `git rev-parse HEAD` does not equal the peeled tag commit; exports `source_commit`.
8. **Package-version validation from tag source:** Reads `mcp-server/package.json` from the checked-out tag commit and requires `v${PKG_VERSION} == TARGET_TAG`.
9. **Retained tarball SHA-256 verification:** `pre-flight-and-pack` retains the exact `.tgz` tested by `npm run test:cli` via `GCG_CLI_TARBALL_OUTPUT`, hashes it with `sha256sum`, and `publish-npm` re-verifies the downloaded artifact SHA-256 (`L264–268`).
10. **Package metadata verification:** Both jobs extract `package/package.json` via `tar -xOzf` and verify exact `name` and `version` match (`L202–207`, `L270–275`).
11. **No rebuild or repack in publication job:** `publish-npm` never checks out source or runs `npm pack`/`npm run build`; it downloads and runs `npm publish --access public` on the exact verified tarball artifact (failing safely if `NPM_TOKEN` is unset).
12. **`npm-release` Environment declaration:** `publish-npm` declares `environment: npm-release` (`L230`). **Note:** Declaring the environment in YAML does **not** verify that required reviewers or deployment branch restrictions are active in GitHub repository settings — both remain **`UNVERIFIED`**.

---

## 4. Outstanding Conditions Before Any MCP CLI Publication

All 11 conditions below remain **OPEN / UNVERIFIED**:

1. **Commit prerequisite for `scripts/verify-mcp-stdio-11tools.mjs`:** File is currently **untracked**; `release.yml:176-180` aborts CI if absent.
2. **`actionlint` validation:** Not installed locally; not yet run against `.github/workflows/release.yml`.
3. **Real GitHub Actions runtime validation:** Validation-only run on GitHub Ubuntu runner has not executed yet.
4. **GitHub Environment reviewer configuration:** Required reviewers on `npm-release` are **`UNVERIFIED`**.
5. **Environment deployment branch restrictions:** Branch restriction policy on `npm-release` is **`UNVERIFIED`**.
6. **Default-branch protection & workflow-file restrictions:** In-YAML default-branch check cannot block write-access users from modifying workflow YAML on a branch without GitHub branch protection / rulesets (**`UNVERIFIED`**).
7. **`NPM_TOKEN` configuration:** Presence/scope inside `npm-release` is **`UNVERIFIED`** *(never reveal or commit its value)*.
8. **npm ownership & publishing permissions:** Maintainer access to `@gitcontextgen/core` on `registry.npmjs.org` is **`UNVERIFIED`**.
9. **npm 2FA configuration:** Account/token 2FA policy for CI publishing is **`UNVERIFIED`**.
10. **Registry / version availability (plus tag reuse rule):** Live registry state of `@gitcontextgen/core@1.0.1` is **`UNVERIFIED`**; existing annotated Git tag `v1.0.1` points to older commit `01e234f47258a1b544dcf528e2a23aeffa2d97d3` and **must NOT be reused**.
11. **POSIX / Linux / macOS validation:** `scripts/test-cli-distribution.mjs` POSIX symlink shim branch has **not** executed on Linux or macOS.

*Additional tracked non-blocking discrepancies:* `scripts/build-binaries.mjs:87` mislabels SDK range `v1.6.1` as `stdioProtocol`; `scripts/npm-publish.ps1` (root `release:mcp`) omits `verify-mcp-stdio-11tools.mjs` and `test-cli-distribution.mjs`; `mcp-server/package-lock.json:2` carries stale root `name: "gitcontextgen-mcp"`; `analyzeRemoteGitHubRepo()` lacks automated coverage; `gitcontextgen_get_client_handoff` omits an explicit `isGitHubUrl` defense-in-depth guard (blocked downstream by `changelogEngine.ts:14-17`).

---

## 5. Historical Context & Protected-File Status

* **Full history preserved in** [gitcontextgen_living_system_blueprint.md](../gitcontextgen_living_system_blueprint.md) (Sections `4.2–4.45`, covering Phases 0–13, Phase 9/9.1, Phases 10A–10C.2, Phase 10D-A/B, Phases 10E.1–10E.8F-C, Phases `1`–`2C-1C-C.2I-C`, Phase `0A`, Phase `0B`, `C.2J-A.1`, `C.2J-B`, `C.2J-B.3`, `C.2J-B.4`, and `C.2J-B.5`). No historical finding has been erased.
* **Backend Freeze Protocol unchanged (reconciled in Phase `C.2J-B.5`):**
  - **Tier 1 strictly protected (re-frozen / awaiting scoped waiver for future edits):** `src/app/api/analyze/route.ts`, `src/app/api/mcp/route.ts`, `src/app/auth/callback/route.ts`, `src/lib/db.ts`, `src/lib/sanitizer/l2CacheSanitizer.ts`, `src/lib/github.ts`, `src/lib/cacheStore.ts`, `src/lib/env.ts`, `src/lib/config.ts`, `src/app/api/webhooks/dodo/route.ts`, `src/app/api/webhook/github/route.ts`, `src/lib/locks/**`, `mcp-server/src/index.ts`.
  - **Tier 2 — `PENDING EXPLICIT FOUNDER DIFF REVIEW AND APPROVAL`:** `src/lib/analyzer/engine.ts`, `src/lib/export/csvExporter.ts` *(Phase `10B.5B` covered formula/CRLF only)*, `src/lib/export/excelExporter.ts`, and `src/lib/types.ts` *(Dec 20 union widening — missing approval provenance)*.
  - **Tier 2 (other):** `src/app/dashboard/DashboardClient.tsx` *(Phase `2C-1B` waiver)*, `src/app/dashboard/[id]/ProjectDetailClient.tsx` *(Phase `2C-1C-C` waiver)*, `src/lib/actions.ts`, `src/lib/ai-engine.ts`, `src/lib/deepseek.ts`, `src/lib/payments/dodoWebhook.ts`, `src/lib/services/deepseekService.ts`.
  - **Tier 3 special status:** `.cursor/rules/project-rules.mdc` (`alwaysApply: true`) is **STALE / CONFLICTING** — left unmodified pending explicit founder approval.
  - **Checkpoint exclusions (mandatory):** all **`27`** `.wrangler/state` & `.wrangler/tmp` runtime artifacts + obsolete/broken **`scripts/build-binaries.mjs`**.
  - **TypeSafe credential:** Already rotated and isolated outside the repo at `scratch/.env.typesafe`; never inspect, print, hash, copy, move, or modify it.

---

## 6. Path Forward (Pending Separate Founder Authorization)

1. **Founder diff review & GitHub development checkpoint (separate from deployment):** Review exact diffs for `engine.ts`, `csvExporter.ts`, `excelExporter.ts`, and `types.ts` (Dec 20 widening), then authorize committing the coherent `74`-file set to `origin fix/prelaunch-security` (excluding `27` `.wrangler/` files and `scripts/build-binaries.mjs`; never `main`).
2. **Immediate milestone — Founder live test on `workers.dev` before `.com` purchase (`LIVE DEPLOYMENT NO-GO`):** Complete [LAUNCH_CHECKLIST.md](LAUNCH_CHECKLIST.md) Part 0 Steps `0.4–0.7` (`FOUNDER_TEST_USER_IDS` Wrangler secret, external Supabase/Cloudflare/OAuth/Redis/Turnstile checks, fresh OpenNext rebuild replacing stale `2026-12-21` `.open-next/worker.js`, explicit manual deploy approval, and 10-step smoke test confirming `analysisEngine === 'deepseek' && deepseekEnhanced === true` + Worker logs).
3. **Web-only controlled beta (`NO-GO`):** Complete [LAUNCH_CHECKLIST.md](LAUNCH_CHECKLIST.md) Part A (Sections 1–9), paid-only entitlement/credit/webhook controls before enabling `PAYMENTS_ENABLED=true`, and formal founder acceptance of residual root dependency risks (`5` prod + `6` non-prod = `11` full).
4. **MCP CLI npm-only publication (`NOT AUTHORIZED` — separate deferred workstream):** Satisfy all 11 items in Section 4 above (plus a fresh SemVer tag not colliding with `v1.0.1`), run a validation-only CI workflow first, then obtain explicit founder approval for `workflow_dispatch` with `publish_npm: true`.
5. **Standalone binaries (`DISABLED / BLOCKED`):** Do not re-enable until a packaging approach preserves native `node:sqlite` and resolves `@modelcontextprotocol/sdk` exports across Windows, Linux, and macOS.
6. **Deferred for controlled beta:** Dodo billing (`PAYMENTS_ENABLED=false`), GitHub push webhook & `/p/[slug]` (`CHANGELOG_ENABLED=false`), Resend broadcasts until `EMAIL_FROM` + verified domain configured, private repo access, root `exceljs`/`mermaid` major upgrades, OpenNext/Terser downgrade, `359` ESLint warnings, `12` untracked tests wiring into `tests/run-all.ts` (plus `Module._load` restore in `5` tests), `.wrangler/` `.gitignore` addition, and Excel `32,767`-char cell cap.
