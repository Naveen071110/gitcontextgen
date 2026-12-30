# GitContextGen MCP Server & CLI (`@gitcontextgen/core`)
> Official Model Context Protocol (MCP) Server and CLI for codebase analysis, IDE rule generation, architecture diagrams, local SQLite project memory, and git-history workflows.

The **GitContextGen MCP Server** connects MCP-compatible AI agents (Claude Code, Cursor, Windsurf, Copilot, Antigravity) to local repository scanning, generated rules, and persistent local memory.

**Local stdio mode is free and requires no license key.**

## Requirements
- **Node.js >= 22.12.0** (required by `commander@15` and supports the native `node:sqlite` driver; falls back to atomic JSON storage at `.gitcontextgen/memory.json` if `node:sqlite` is unavailable)
- Optional environment variables:
  - `GITHUB_TOKEN` / `GH_TOKEN`: raises GitHub API limits when analyzing public GitHub URLs
  - `GITCONTEXTGEN_URL`: overrides the default API base URL (`https://gitcontextgen.com`) if an optional license key is configured

---

## 🛠️ Registered Stdio MCP Tools (11 Total)

| Tool Name | Parameters | Description |
| :--- | :--- | :--- |
| `gitcontextgen_analyze` | `path` (string, req), `exclude` (string[], opt) | Analyzes local directory or public GitHub URL and returns indexed manifest, dependencies, and truncation notices. |
| `gitcontextgen_get_rules` | `path` (string, req), `format` (enum, req) | Generates AST-grounded rules for `claude`, `cursor`, `copilot`, `windsurf`, `universal`, `agents`, `agent_readme`, or `wordpress`. |
| `gitcontextgen_get_architecture` | `path` (string, req), `style` (string, opt) | Generates Mermaid.js diagrams and Kroki SVG/PNG links matched to the detected ecosystem. |
| `gitcontextgen_get_changelog` | `path` (string, req), `from_commit` (string, opt), `tone` (enum, opt) | Parses local git commit history into developer or summary release notes (reports 0 commits honestly if no history exists). |
| `gitcontextgen_remember` | `path`, `topic`, `category`, `content` | Stores a secret-scrubbed decision or convention in `.gitcontextgen/memory.db`. |
| `gitcontextgen_recall` | `path`, `query`, `category`, `limit` | Queries stored repository memories scoped to `repo_id`. |
| `gitcontextgen_list_memories` | `path`, `category`, `limit` | Lists saved memories for a repository. |
| `gitcontextgen_get_context` | `path`, `format` | Returns combined analysis, rules, architecture diagram, and recalled memories. |
| `gitcontextgen_get_topology` | `path` | Summarizes directory layout and module topology. |
| `gitcontextgen_get_client_handoff` | `path`, `client`, `since` | Produces a git-history summary report (unexecuted security/test checks are marked `NOT RUN`). |
| `gitcontextgen_export_data` | `path`, `format` | Exports structured repository analysis and memory payload as JSON. |

---

## 💻 CLI Commands

| Command | Purpose |
| :--- | :--- |
| `gitcontextgen init` | Interactive onboarding wizard generating `CLAUDE.md` and `.cursor/rules/*.mdc` (preserves unparseable `~/.claude.json`). |
| `gitcontextgen mcp` | Runs the stdio MCP server (free locally). |
| `gitcontextgen analyze [path]` | Scans a local directory or public GitHub URL (`--json`, `--exclude`). |
| `gitcontextgen rules [path]` | Generates AI rule files (`--format`, `--output`). |
| `gitcontextgen map [path]` | Generates Mermaid architecture diagram (`--style`, `--output`). |
| `gitcontextgen lint [path]` | Checks `.cursor/rules/*.mdc` frontmatter, rule cross-links, and unignored sensitive files (`--strict`, `--staged-only`, `--json`). |
| `gitcontextgen doctor [path]` | Audits installed IDEs, optionally registers MCP in detected clients, and links rules (`--json`, `--yes`). |
| `gitcontextgen handoff [path]` | Builds a Markdown or print-ready HTML git-history summary (`--client`, `--since`, `--format`, `--out`). |
| `gitcontextgen sync [path]` | Syncs `CLAUDE.md` and `.cursor/rules/project-rules.mdc` bidirectionally (`--watch`). |
| `gitcontextgen prime [path]` | Prints a compact Universal LLM Primer with recalled memories (`--limit`, `--out`). |
| `gitcontextgen capture [path]` | Captures recent git commits (secret-scrubbed, deduplicated) into `.gitcontextgen/memory.db`. |
| `gitcontextgen verify [path]` | Scans changed (or `--all`) files for secret leaks and orphaned doc path references (`--json`). |

---

## 🚀 Quick Setup & Configuration

### Claude Code (`~/.claude.json`), Antigravity, Windsurf & Cursor (`mcp.json`)
```json
{
  "mcpServers": {
    "gitcontextgen": {
      "command": "npx",
      "args": ["-y", "@gitcontextgen/core", "mcp"]
    }
  }
}
```

### Local Memory Storage & Privacy
- Local memories are stored per repository in `.gitcontextgen/memory.db` (or `.gitcontextgen/memory.json` fallback).
- Secrets matching 16 regex classes (AWS, GitHub, Anthropic, OpenAI/DeepSeek, Google, Stripe, Slack, Resend, Dodo, JWT, Bearer, Private Keys, DB URIs, Env Assignments) are scrubbed before storage.
- Cloud memory sync is **not** automatic; web cloud memory uses Supabase (`project_memories`) and `/api/mcp` with revocable Bearer tokens.

---

## 🔧 Local Development & Testing

```bash
cd mcp-server
npm install
npm run build
npm start
```

## 📄 License
MIT © GitContextGen Team
