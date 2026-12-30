import { NextResponse } from 'next/server';
import { APP_URL } from '@/lib/config';

export const dynamic = 'force-static';

export function GET() {
  const body = `# GitContextGen

> High-Fidelity Codebase AI Context Engine & Model Context Protocol (MCP) Server for Claude Code, Cursor, Copilot, Replit & Windsurf.

GitContextGen (${APP_URL}) reduces AI context drift by parsing repository file trees, package manifests, build scripts, and security boundaries to synthesize AST-grounded "Floor Plan" specifications for AI coding agents.

## Core Capabilities
- **Universal AGENT_README.md & AGENTS.md Generator**: Evidence-backed AI intelligence dossier with adaptive single-file vs multi-agent delegation guidance.
- **CLAUDE.md & Claude Code Context Generator**: Native memory configuration for Claude Code and Anthropic models.
- **.cursor/rules/*.mdc & .cursorrules Exporter**: System prompt rules and architectural constraints for Cursor IDE.
- **GitHub Copilot Instructions**: Workspace directives for GitHub Copilot.
- **replit.md Blueprint**: Project layout and run commands for Replit Agent.
- **Google OSV.dev CVE Scanning**: Dependency vulnerability detection for npm, PyPI, Crates.io, and Go dependencies.
- **Kroki Architecture Visualizer**: Vector SVG/PNG Mermaid.js architecture diagrams for README embedding.
- **QuickChart Radar Scorecards**: 5-axis agent readiness metrics visualizing Setup, Test, Architecture, Boundary Safety, and Multi-Agent coverage.
- **SPDX License Compliance**: Automated copyright and open-source license guardrail mapping.

## Official Model Context Protocol (MCP) Server
AI coding assistants can connect locally over \`stdio\` (free, no license key required):
\`\`\`bash
npx -y @gitcontextgen/core mcp
\`\`\`

Remote Streamable HTTP endpoint (requires revocable Bearer token from dashboard): \`${APP_URL}/api/mcp\`

### Available Stdio MCP Tools (11 Registered)
- \`gitcontextgen_analyze\`: Analyzes local directories or public GitHub repos for file trees, dependencies, scripts, and entry points.
- \`gitcontextgen_get_rules\`: Generates formatted context rules (AGENT_README.md, CLAUDE.md, .cursor/rules/*.mdc, copilot-instructions, AGENTS.md, WordPress presets).
- \`gitcontextgen_get_architecture\`: Produces Mermaid.js diagrams and Kroki SVG/PNG links for repository architecture.
- \`gitcontextgen_get_changelog\`: Parses local git commit history into developer or marketing release notes.
- \`gitcontextgen_remember\`: Stores an architectural decision, bug fix, convention, or env invariant in local SQLite memory (\`.gitcontextgen/memory.db\`).
- \`gitcontextgen_recall\`: Searches stored repository memories by query or category.
- \`gitcontextgen_list_memories\`: Lists stored memories for a repository.
- \`gitcontextgen_get_context\`: Returns combined analysis, rules, architecture, and recalled memories.
- \`gitcontextgen_get_topology\`: Returns directory and module topology summary.
- \`gitcontextgen_get_client_handoff\`: Generates git-history summary markdown for stakeholder handoffs.
- \`gitcontextgen_export_data\`: Exports structured JSON repository context and memory payload.

## Documentation & Key Links
- Web App & Documentation: ${APP_URL}/
- Pricing & Upcoming Plans: ${APP_URL}/#pricing
- Privacy Policy: ${APP_URL}/privacy
- Terms of Service: ${APP_URL}/terms
- AGENT_README Generator: ${APP_URL}/agent-readme-generator
- AGENTS.md Generator: ${APP_URL}/agents-md-generator
- CLAUDE.md Generator: ${APP_URL}/claude-md-generator
- Cursor Rules Generator: ${APP_URL}/cursor-rules-generator
- Copilot Instructions Generator: ${APP_URL}/copilot-instructions-generator
- GitHub Repository: https://github.com/Naveen071110/gitcontextgen
`;

  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
