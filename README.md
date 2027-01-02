# GitContextGen (`repopulse-ai` / RepoPulse)

**GitContextGen** (package and Worker name: **`repopulse-ai`** / RepoPulse) is a full-stack web application and companion CLI/MCP server that analyzes public GitHub repositories and turns their structure, manifests, and recent history into structured AI-agent instructions, architecture diagrams, vulnerability lookups, saved project workspaces, and client-ready CSV/XLSX exports. It helps developers, technical leads, and small teams reduce wasted context window scanning, keep editor instruction files synchronized (`CLAUDE.md`, `AGENTS.md`, `.cursor/rules/*.mdc`, and more), and carry architectural decisions across coding sessions with persistent memory.

> **Product Status — Controlled Founder Testing (Not a General Public Launch):**
> This application is actively undergoing controlled founder testing and pre-release hardening. The preview deployment URL (`https://repopulse-ai.singhnaveen360.workers.dev`) is **not** a general public production release, and paid billing, private repository access, push-webhook changelogs, public npm CLI releases, and standalone executables remain disabled or deferred.

---

## Core Application Capabilities

### 1. Public GitHub Repository Analysis
- Accepts a public GitHub repository URL or `owner/repo` shorthand.
- Collects repository metadata, default branch, license SPDX identifier, recursive file tree (filtered to exclude noisy build/vendor paths), README, package manifest, parsed dependencies, and recent commits via the GitHub API.
- Queries public dependency names and versions against **OSV.dev** and calculates a readiness summary rubric.

### 2. Multi-Format Context & Instruction Generation
- Synthesizes synchronized instruction files tailored for modern AI coding tools:
  - `CLAUDE.md`
  - `AGENTS.md`
  - `.cursor/rules/project-rules.mdc` (YAML frontmatter with `alwaysApply: true`)
  - `.cursorrules` (legacy format)
  - `.github/copilot-instructions.md`
  - `replit.md`
  - `AGENT_README.md`
  - WordPress preset rules (`.cursor/rules/wordpress.mdc`)

### 3. AI-Enhanced vs. Deterministic Local Analysis
- **Deterministic / local AST synthesis** runs locally in code and produces grounded dossiers, instruction templates, and Mermaid.js architecture graphs with zero external LLM dependency.
- **Optional AI-enhanced analysis** runs server-side against a token-capped, secret-sanitized AST summary behind fail-closed authorization controls. When AI access is restricted, unconfigured, rate-limited, or errors, the API falls back cleanly to the deterministic local engine (`analysisEngine: "local"`, `deepseekEnhanced: false`).

### 4. Interactive Repository Workspace & Evidence Presentation
- Tabbed workspace with an interactive code/spec viewer, in-browser editing propagated to copy/download actions, and explicit fallback labels for fields not reported by an analysis.
- **Prior Baseline** snapshot view isolates historical snapshot data from the latest analysis so comparisons do not leak fields across runs.
- Generates Mermaid.js architecture syntax (`securityLevel: 'strict'`) plus optional Kroki.io diagram URLs and QuickChart readiness radar URLs.

### 5. Project Save, Revisit & Cloud Memory (Authenticated)
- GitHub OAuth sign-in requesting the minimal **`read:user`** scope only (no repo write access).
- Authenticated dashboard (`/dashboard`, `/dashboard/[id]`) for saving, revisiting, re-syncing, and deleting repository snapshots in Supabase.
- Cloud project memories and SHA-256-hashed personal bearer tokens for the remote HTTP MCP endpoint (`/api/mcp`).

### 6. CSV & Excel (`.xlsx`) Exports
- Exports **File Inventory CSV**, **Client Handoff CSV**, **Unified CSV**, and a **5-tab Excel workbook (`.xlsx`)**.
- Hardened against CSV formula-injection and CRLF header breakouts, malformed dates, non-finite numeric values (CSV), and Excel's `32,767`-character cell limit (surrogate-safe truncation with notice).

### 7. Best-Effort Secret Redaction
- Applies `16` regex redaction rules (with a `500 KB` per-file ceiling) across scanned repository text before downstream synthesis and persistent L2 cache writes.
- Redaction reduces accidental credential leakage risk; it is **best-effort** and does not guarantee detection of every secret format. Always review sensitive repositories before sharing.

### 8. Companion CLI & Local Stdio MCP Server (`@gitcontextgen/core`)
- Local-first CLI with `12` commands: `init`, `mcp`, `analyze`, `rules`, `map`, `lint`, `doctor`, `handoff`, `sync`, `prime`, `capture`, `verify`.
- Stdio MCP server exposing **`11` tools**: `gitcontextgen_analyze`, `gitcontextgen_export_data`, `gitcontextgen_get_architecture`, `gitcontextgen_get_changelog`, `gitcontextgen_get_client_handoff`, `gitcontextgen_get_context`, `gitcontextgen_get_rules`, `gitcontextgen_get_topology`, `gitcontextgen_list_memories`, `gitcontextgen_recall`, `gitcontextgen_remember`.
- Cloud HTTP MCP endpoint (`/api/mcp`) exposing **`4` tools**: `gitcontextgen_list_projects`, `gitcontextgen_get_context`, `gitcontextgen_recall`, `gitcontextgen_remember`.
- Local persistent memory stored on disk at `.gitcontextgen/memory.db` via Node's `node:sqlite` (with atomic JSON fallback when unavailable).

---

## Feature & Verification Status

| Area | Status | Notes |
| :--- | :--- | :--- |
| Public repo analysis & deterministic context synthesis | Implemented & locally tested | Verified against automated unit/regression suites. |
| AI-enhanced analysis path (server-side, fail-closed) | Implemented — **not yet verified live** | Live provider execution and key/model compatibility have not yet been proven with a live request. |
| Founder-only AI access gates (`401` / `403` / `405`) | Implemented & locally tested | Not yet deployed to the live Worker preview URL. |
| Security headers & CSP (`next.config.ts`) | Implemented in source | Not yet deployed to the live Worker preview URL. |
| GitHub OAuth (`read:user`) & session persistence | Implemented — **not yet verified live** | Live dashboard redirect URLs and cookie persistence await live testing. |
| Saved projects, cloud memories & Supabase RLS | Implemented — **not yet verified live** | `5` migrations exist locally; live migration/RLS status awaits verification. |
| Remote HTTP MCP (`/api/mcp`) bearer-token flow | Implemented — **not yet verified live** | Awaits live deployment and authenticated round-trip verification. |
| CSV / XLSX export generation & boundary guards | Implemented & locally tested | Manual opening in desktop Excel, LibreOffice Calc, and Google Sheets is not yet tested. |
| Mermaid diagram syntax escaping | Implemented & locally tested | Jison grammar parse verified in Node; browser-DOM `DOMPurify` rendering is not yet tested. |
| Companion CLI / stdio MCP (`@gitcontextgen/core`) | Validated locally (Windows) | `23/23` stdio checks and isolated Windows tarball test passed; Linux/macOS POSIX shim and remote GitHub tool path are untested. |
| Paid subscriptions & Dodo checkout | Disabled / deferred | Gated off (`PAYMENTS_ENABLED=false`) pending entitlement and billing controls. |
| GitHub push webhooks & `/p/[slug]` public changelog | Disabled / deferred | Gated off (`CHANGELOG_ENABLED=false`). |
| Private repository access | Planned / deferred | Public repositories only today. |
| Multi-user / team memory sync | Planned / deferred | Local SQLite or single-user Supabase memories only. |
| Public npm CLI publication | Not authorized / deferred | Unpublished and externally gated. |
| Standalone binary executables (`pkg`) | Disabled / blocked | Removed from active release workflow due to runtime packaging incompatibility. |
| Resend email broadcasts | Deferred | Inactive until sender domain and `EMAIL_FROM` are configured. |

---

## Expected User Journey

1. **Sign in with GitHub** (`read:user` scope only) via Supabase Auth.
2. **Submit a public GitHub repository URL** (or `owner/repo`).
3. **Inspect the generated workspace** — review instructions (`CLAUDE.md`, `AGENTS.md`, `.cursor/rules/project-rules.mdc`, etc.), architecture syntax, dependency/license evidence, and optional Prior Baseline comparison.
4. **Save and revisit** analyzed projects in the authenticated dashboard (requires live Supabase persistence and RLS configuration).
5. **Export outputs** as Markdown instruction files, CSV inventories/handoffs, or a 5-tab `.xlsx` workbook.

---

## Technology Stack

- **Web framework:** Next.js `16.5.3` (App Router), React `19.2.4`, TypeScript `5`, Tailwind CSS `4`
- **Edge runtime adapter:** `@opennextjs/cloudflare` `1.21.2` targeting Cloudflare Workers (`compatibility_date: "2026-07-29"`, `["nodejs_compat"]`)
- **Auth & database:** Supabase (`@supabase/ssr` `0.12.4`, `@supabase/supabase-js` `2.111.0`)
- **Optional distributed cache/rate limiting:** Upstash Redis (`@upstash/redis` `1.39.0`)
- **Exports & diagrams:** `exceljs` `^4.4.0`, `mermaid` `^11.16.1`, Kroki.io, QuickChart.io
- **Vulnerability lookup:** Google OSV.dev
- **Runtime engines:** Node.js `>=22.13.0` (root web app) and `>=22.12.0` (`mcp-server/`)

---

## Local Development Setup

### Prerequisites
- Node.js `>=22.13.0` (and npm)
- A Supabase project with the SQL schema/migrations applied from `supabase/migrations/` (required for auth and project persistence)
- A GitHub OAuth App configured with Supabase Auth (callback URL pointing to your Supabase project's `/auth/v1/callback`)

### 1. Install Dependencies
```bash
git clone https://github.com/Naveen071110/gitcontextgen.git
cd gitcontextgen
npm install

# Optional: companion CLI & stdio MCP server
cd mcp-server && npm install && npm run build && cd ..
```

### 2. Configure Environment Variables (Names Only)
Copy `.env.example` to `.env.local` and supply your own values privately. Never commit `.env*` files.

| Variable Name | Scope | Purpose |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_APP_URL` | Build + runtime (public) | Canonical `https://` origin in production (e.g., `http://localhost:3000` locally) |
| `NEXT_PUBLIC_SUPABASE_URL` | Build + runtime (public) | Supabase project URL (must be present at **build time** for browser auth) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Build + runtime (public) | Supabase anonymous/public key (must be present at **build time** for browser auth) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server runtime secret | Server-only admin access for L2 cache, MCP bearer lookup, and admin operations |
| `GITHUB_TOKEN` | Server runtime secret | Server-side token for GitHub API rate limits on public repositories |
| `DEEPSEEK_API_KEY` | Server runtime secret | Optional server-side AI synthesis key (value never exposed to clients) |
| `FOUNDER_TEST_USER_IDS` | Server runtime secret | Comma-separated canonical Supabase user UUID allowlist for restricted AI testing |
| `DEEPSEEK_DAILY_BUDGET_LIMIT_USD` | Server runtime config | Optional daily AI spend cap (defaults to `10.0`) |
| `UPSTASH_REDIS_REST_URL` | Server runtime secret | Optional distributed rate-limit, spend counter, and cache store |
| `UPSTASH_REDIS_REST_TOKEN` | Server runtime secret | Optional Upstash Redis REST token |
| `CLOUDFLARE_TURNSTILE_SECRET_KEY` | Server runtime secret | Optional Turnstile server verification secret |
| `NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY` | Build (public) | Optional Turnstile site key (not currently mounted in UI) |
| `PAYMENTS_ENABLED` | Server runtime flag | Keep `false` (fails closed when unset) |
| `CHANGELOG_ENABLED` | Server runtime flag | Keep `false` (fails closed when unset) |
| `ALLOW_TEST_HEADERS` | Local dev/test only | Keep **unset** in production (ignored when `NODE_ENV=production`) |
| `RESEND_API_KEY` | Server runtime secret | Optional / deferred email delivery |
| `EMAIL_FROM` / `RESEND_FROM_EMAIL` | Server runtime config | Optional / deferred sender address |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | Build + runtime (public) | Optional contact email displayed in legal/support surfaces |

### 3. Run Locally
```bash
npm run dev
```

---

## Verification & Testing Commands

```bash
# Typecheck and lint
npx tsc --noEmit
npm run lint
node scripts/validate-rules.mjs

# Core test runner (13 suites)
npm test

# Companion MCP verification (after building mcp-server/)
node scripts/verify-mcp-stdio-11tools.mjs
npm run test:cli

# Staged filename security check
node scripts/pre-commit-check.mjs
```

Additional standalone regression suites live under `tests/*.test.ts` (including founder authorization, cache sanitization, guest-save lifecycle, DB integrity contracts, and workspace UI helper tests) and are invoked individually with `npx tsx <test-file>` until integrated into `tests/run-all.ts`.

---

## Data Storage & Third-Party Services

Depending on which features are used, data is processed or stored by:
- **Local CLI/MCP:** `.gitcontextgen/memory.db` (SQLite) or JSON fallback on the user's machine.
- **Web app:** Sanitized 12-hour repository analysis cache (`cache_store`), authenticated saved projects, cloud project memories, and hashed MCP bearer tokens in **Supabase**; transient view state in browser `sessionStorage`.
- **External services:** GitHub API, optional server-side AI synthesis, Cloudflare Workers hosting, optional Upstash Redis, OSV.dev, Kroki.io, and QuickChart.io.

---

## Deployment Notes

- GitHub pushes do **not** automatically deploy the Cloudflare Worker.
- Production builds require `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in the build environment so browser authentication bundles are populated correctly.
- Build locally with `npx opennextjs-cloudflare build` and deploy only after verifying required Cloudflare runtime secrets, Supabase migrations/RLS policies, and OAuth redirect URLs.
- A repository walkthrough video asset is stored at `docs/videos/gitcontextgen-demo.mp4`.

---

## License

Distributed under the [MIT License](LICENSE).
