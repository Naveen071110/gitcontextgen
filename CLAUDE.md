@AGENTS.md

# GitContextGen — AI Developer Context & Rules

> **Authoritative Source of Truth**: `gitcontextgen_living_system_blueprint.md` is the authoritative architectural, governance, and project-status record (synchronized through **Phase C.2J-B.8 / Blueprint §4.48**: `C.2I-B` §4.38, `C.2I-C` §4.39, `Phase 0A` §4.40, `Phase 0B` §4.41, `C.2J-A.1` §4.42, `C.2J-B` §4.43 [with post-review addendum], `C.2J-B.3` §4.44 [untruncated Stage C `pass_with_warnings`, `3.08/4`, `live_deepseek_api_unverified`], `C.2J-B.5` §4.45 [docs & protection-matrix reconciliation], `C.2J-B.7` §4.46 [scoped pre-checkpoint hardening; Stage B `3.39/4` & Stage C `blocking: 0.12`, both `pass_with_warnings`], `C.2J-B.7.1` §4.47 [all-5-tab Excel incl. Tab 4 & Mermaid `11.16.1` Jison grammar tests; Stage B `pass_with_warnings`, `3.66/4`, `blocking: 0.10`], `C.2J-B.8` §4.48 [explicit approval of all 4 Tier 2 files for `fix/prelaunch-security` checkpoint + final preflight: `GO` pending explicit commit/push instruction]). Keep this file concise and defer full phase history to the blueprint.
> **Development Environment**: The founder's designated coding environment is **Antigravity**. Other tools (including Claude Code, Cursor, Windsurf, and Manus) may be used as compatible alternatives.
> **Cursor Interoperability**: Target alignment file is `.cursor/rules/project-rules.mdc` (`alwaysApply: true`) — *classified in Tier 3 as **STALE / CONFLICTING EXTERNAL-AGENT INSTRUCTION FILE** (asserts `Next.js 16.2.12`, `"production-ready"` backend, omits protected paths & Antigravity rules); left unmodified pending explicit founder approval to sync or retire*.

## Mandatory Phase-Completion Rule
- **Always update `gitcontextgen_living_system_blueprint.md` during every phase** (findings, decisions, exact verification results, and remaining risks). Never treat a phase as complete while leaving the blueprint behind the repository state.

## GitHub Development Checkpoint Authorization
The founder has granted **Antigravity** standing authorization to commit and push reviewed, completed development milestones to the existing designated development branch (`fix/prelaunch-security`; default branch is `origin/main`, and `fix/prelaunch-security` currently has no upstream tracking branch set — push explicitly to `origin fix/prelaunch-security` when authorized).

Before every commit/push:
- Capture the current Git branch, `HEAD`, and complete working-tree state.
- Review the complete staged and unstaged diffs.
- Classify every untracked file.
- Verify that no credentials, API keys, tokens, local environment files, private certificates, or local runtime state are included.
- Exclude `.wrangler/state`, `.wrangler/tmp`, local secrets, and disposable build artifacts.
- Run the verification required by the phase.
- Confirm that the milestone is complete and its security gates have passed.
- Create logical, descriptive commits.
- Push only to the designated development branch (`fix/prelaunch-security`).
- Verify the remote branch and commit SHA after pushing.

Never:
- Force-push.
- Rewrite Git history.
- Reset or clean away user work.
- Commit incomplete work as completed.
- Push after a failed mandatory security gate.
- Automatically push to `main`.
- Create tags, GitHub Releases, or npm publications under this standing authorization.
- Deploy to Cloudflare Workers under this standing authorization.

## Cloudflare Deployment and External Releases
GitHub synchronization and Cloudflare deployment are separate activities.

The standing commit/push authorization does **not** authorize:
- Cloudflare deployment.
- Production builds specifically intended for deployment where they overwrite protected generated artifacts without approval.
- GitHub Releases.
- Git tags.
- npm publication.
- Database migrations.
- Secret or external account configuration changes.

These require separate explicit written approval.

## Protected Files
The standing GitHub authorization does **not** grant permission to edit Tier 1, Tier 2, or Tier 5 files. The existing Backend Freeze Protocol and scoped waiver requirements remain authoritative.

## Essential Commands
- Dev Server: `npm run dev`
- Typecheck: `npx tsc --noEmit`
- Lint: `npm run lint`
- Full Test Suite: `npm test` (target: `13/13` phases)
- Standalone 11-Tool MCP Stdio Test: `node scripts/verify-mcp-stdio-11tools.mjs` *(requires `mcp-server/dist/index.js` built; `23/23` checks — standalone, **NOT** auto-discovered by `npm test`, currently **untracked**, and required by `.github/workflows/release.yml`)*
- Isolated CLI `npm pack` Distribution Test: `npm run test:cli` (`scripts/test-cli-distribution.mjs`; accepts optional `GCG_CLI_TARBALL_OUTPUT` `.tgz` retention path)
- Production Build: `npm run build` / `npx opennextjs-cloudflare build`
- MCP Server Build: `cd mcp-server && npm run build`
- Deploy Edge: `npm run deploy` *(requires explicit founder approval; web app is currently `NO-GO`)*

## Runtime & Engine Compatibility Metadata
- Root package (`package.json` & `package-lock.json`): `engines.node >=22.13.0` (Phase 10E.4B; CI workflows use `node-version: 22`).
- Standalone MCP package (`mcp-server/package.json` & `mcp-server/package-lock.json`): `engines.node >=22.12.0` (Phase 10E.4B; matches `commander@15.0.0` and `mcp-server/README.md`).
- **Cloudflare boundary:** `engines.node` is package compatibility metadata only; it does **not** change the Cloudflare Workers `workerd` runtime (`wrangler.jsonc`: `compatibility_date: "2026-07-29"`, `["nodejs_compat"]`).

## Current Release Direction & Pipeline Rules (See Blueprint §§4.9.8, 4.38–4.48)
- **Web application (`workers.dev`):** **`LIVE DEPLOYMENT NO-GO`** — local source enforces founder-only AI access (`C.2I-B`), `C.2J-B` implemented Turnstile founder exemption, `'deepseek-flash'` + `thinking: { type: 'disabled' }`, V4 conservative peak pricing & clamping, safe status-only fallback logs, and provider-neutral `CLAUDE.md` phrases (`actions.ts:350–358`), `C.2J-B.3` (§4.44) fixed `HeroSection` `403` rate-limit misclassification, removed synthetic `MIT`/`0` vuln/`0` secret metrics and readiness score on `STATIC_SAMPLE_PREVIEW`, and routed static-sample guest banners in `RepoWorkspaceView` to `/auth/login?next=/`, `C.2J-B.7` (§4.46) hardened dynamic Markdown code-fences/inline backticks/YAML `description:` quoting, single-pass Mermaid label escaping (`engine.ts`), `NaN`/`Infinity` CSV handling & safe malformed-date helpers (`csvExporter.ts`), surrogate-safe Excel `32,767`-char cell clamping (`excelExporter.ts`), and prototype-safe `UNKNOWN` archetype badge fallback (`RepoWorkspaceView.tsx`; `types.ts` unchanged), `C.2J-B.7.1` (§4.47) added test-only all-5-tab Excel boundary assertions (incl. Tab 4 oversized node + joined `matchedFiles` + zero unpaired surrogates) and Mermaid `11.16.1` Jison grammar parsing (DOM/`DOMPurify` `mermaid.parse()`/`render()` not executed in Node), and `C.2J-B.8` (§4.48) recorded explicit founder approval of all `4` Tier 2 files for the `fix/prelaunch-security` checkpoint (`74` included / `28` excluded, `0` real secrets, `13/13` `npm test` + `12/12` standalone suites + `validate-rules 0` + `tsc 0` + `npm run lint 0/359`). **Still open:** `FOUNDER_TEST_USER_IDS` Wrangler secret unset, live DeepSeek API compatibility unverified, local `.open-next/worker.js` stale (`2026-12-21`), historical `2026-12-28` stale `workers.dev` failures, `docs/LAUNCH_CHECKLIST.md` & `docs/RELEASE_READINESS.md` still at `C.2J-B.5`, deferred `C.2J-B.1` code backlog, and unverified live Supabase/Cloudflare/Redis/Turnstile/OAuth settings. Checkpoint exclusions: `27` `.wrangler/` files and obsolete/broken `scripts/build-binaries.mjs`.
- **Immediate milestone & commercial direction:** Complete a secure live founder test using the existing GitHub account on `https://repopulse-ai.singhnaveen360.workers.dev` **before** purchasing a `.com` domain. Commercial model is **paid-only** (no public free plan) with `PAYMENTS_ENABLED=false` until server-side entitlement, atomic credit-reservation, and webhook idempotency controls are verified.
- **Source vs Cloudflare deployment separation:** GitHub pushes do **not** automatically deploy the Cloudflare Worker (`.github/workflows/ci-cd.yml` runs verification only). Deployment is strictly manual (`npm run deploy` = `opennextjs-cloudflare build && wrangler deploy`) and requires explicit founder approval.
- **MCP CLI (`@gitcontextgen/core`):** **Separate deferred workstream** — **npm-only** release direction for controlled beta; release remains **unpublished and externally gated** (do not block the web founder live test on MCP CLI publication).
- **Standalone binaries (`pkg`):** **Disabled / blocked** in `.github/workflows/release.yml` (raw Node 22 `pkg` executable crashes with `MODULE_NOT_FOUND`; experimental `esbuild` bundle silently falls back from `node:sqlite` to `fallback_json`). Legacy scripts (`scripts/build-binaries.mjs`, `mcp-server/package.json` `build:binary`) remain inactive on disk.
- **Release workflow invariants (`.github/workflows/release.yml`):**
  - Tag pushes (`v*.*.*`) validate and upload one tarball artifact only — **tag push cannot publish**.
  - Manual `workflow_dispatch` must run from the repository's **default branch** (`github.event.repository.default_branch`) for the workflow-definition source.
  - Manual `workflow_dispatch` must explicitly check out the requested **release tag** (`refs/tags/<target_tag>`) for package source (`fetch-depth: 0`, `fetch-tags: true`).
  - **Tag-to-HEAD verification** is mandatory: tag must exist, peeled commit `refs/tags/<target_tag>^{commit}` must equal `HEAD`, and `mcp-server/package.json` at that commit must match the tag.
  - Publication requires **both** `workflow_dispatch` and explicit `publish_npm: true`, targets `environment: npm-release`, consumes the **exact verified preflight tarball artifact** (SHA-256 + `package/package.json` re-checked), and performs **no rebuild or repack**.
  - **Evidence discipline:** Always distinguish **local automated tests**, **static checks**, **isolated simulations**, **historical audit findings**, and **real GitHub Actions execution / external settings** (do not report unverified GitHub Environment reviewers, branch protection, `NPM_TOKEN`, or npm 2FA as active without direct evidence).

## Backend Freeze Protocol & Protection Tiers
The **authoritative file-specific protection matrix** lives in `gitcontextgen_living_system_blueprint.md` Section 4.2. Both documents stay synchronized:

1. **Strictly Protected (never modify without explicit written founder approval per file & defect):**
   - `src/app/api/analyze/route.ts`, `src/app/api/mcp/route.ts`, `src/app/auth/callback/route.ts`, `src/lib/github.ts`, `src/lib/cacheStore.ts`, `src/lib/db.ts`, `src/lib/sanitizer/l2CacheSanitizer.ts`
   - `src/app/api/webhooks/**`, `src/app/api/webhook/github/route.ts`, `src/lib/locks/**`
   - `src/lib/env.ts`, `src/lib/config.ts`, `mcp-server/src/index.ts` (entrypoint & 11 MCP tool contracts; Phase 10E.8B waiver closed & re-frozen)
2. **Protected Unless Scoped Written Waiver Exists:**
   - `src/lib/analyzer/engine.ts`, `src/lib/export/csvExporter.ts`, `src/lib/export/excelExporter.ts` *(scoped Phase `C.2J-B.7` §4.46 hardening applied; cumulative diffs **APPROVED** by founder in `C.2J-B.8` §4.48 strictly for the `fix/prelaunch-security` checkpoint — future edits still require new scoped waivers)*
   - `src/lib/types.ts` *(shared core contract; inspected & unchanged in `C.2J-B.7`; cumulative diff **APPROVED** by founder in `C.2J-B.8` §4.48 strictly for the `fix/prelaunch-security` checkpoint — future edits still require new scoped waivers)*
   - `src/app/dashboard/DashboardClient.tsx` *(Phase `2C-1B` waiver)*, `src/app/dashboard/[id]/ProjectDetailClient.tsx` *(Phase `2C-1C-C` waiver)* *(both excluded from Tier 4)*
   - `src/lib/actions.ts`, `src/lib/ai-engine.ts`, `src/lib/deepseek.ts`, `src/lib/payments/dodoWebhook.ts`, `src/lib/services/deepseekService.ts`
   - `mcp-server/src/commands/**`, `mcp-server/src/utils/config.ts`, `mcp-server/src/localScanner.ts`, `mcp-server/src/remoteScanner.ts`, `mcp-server/src/rulesEngine.ts`, `mcp-server/src/sanitizer.ts`
3. **Permitted for Scoped Maintenance (never weaken security checks, regression assertions, or protected runtime contracts):**
   - `mcp-server/src/memoryStore.ts` (active CLI/MCP SQLite memory engine — preserve schema, cross-repo isolation, bounded init memoization, lifecycle safety, and JSON fallback)
   - `tests/**`, `scripts/**`, `docs/**`, `gitcontextgen_living_system_blueprint.md`, `CLAUDE.md`
   - `.cursor/rules/project-rules.mdc` *(**special status:** `STALE / CONFLICTING EXTERNAL-AGENT INSTRUCTION FILE` — do not edit or retire without explicit founder approval)*
4. **Presentation-Layer Editable (Tier 1/2 restrictions & feature/auth gates always take precedence over wildcards):**
   - `src/components/**`, `src/app/**/page.tsx`, `src/app/**/layout.tsx`, `src/app/not-found.tsx`, `src/app/globals.css`, metadata/SEO routes *(excludes `/api/**`, `/auth/callback`, `DashboardClient.tsx`, and `ProjectDetailClient.tsx`; preserves server/flag gates such as `paymentsEnabled()` on `/dashboard/agency/page.tsx`)*
5. **Deprecated / Unwired Legacy (Frozen — Do Not Edit):**
   - `src/lib/mcp/memoryStore.ts`, `src/lib/mcp/fileLock.ts`, and remaining `src/lib/mcp/**`

- **Precedence:** Tier 1 and Tier 2 restrictions override any broader Tier 3 or Tier 4 wildcard path.
- **No implied waivers:** Completing standalone MCP dependency remediation (Phases 10E.2–10E.3), workflow hardening (10E.8F-B/B.2), or documentation reconciliation (10E.8F-C) does **not** authorize edits to Tier 1, Tier 2, or Tier 5 files.
- **TypeSafe AI boundary & mandatory implementation gates:** Development-time independent audit tool only — **zero** runtime, SDK, build, CI, or deployment dependency (`scratch/.env.typesafe` stays outside the repository; never read, print, hash, copy, move, or modify it). For every subsequent implementation phase, run: **(A)** pre-implementation audit, **(B)** post-implementation audit, and **(C)** re-audit after material corrections. Always record HTTP status, model/version, verdict, confidence, score, findings, and recommendations. Warning verdicts are **not** clean passes; if the service is unavailable or returns no independent result, **stop at the audit gate**. *(Documentation-only wording sync does not require a TypeSafe call unless separately required.)*
- **PROTOCOL**: If a task requires editing a Tier 1, Tier 2, or Tier 5 file, stop, provide an impact assessment, and ask:
  > *"This change requires updating [File Path]. Should I proceed with modifying this protected file under a scoped waiver, or can we accomplish this within an editable layer?"*
- Only proceed if the developer explicitly responds with written approval.
