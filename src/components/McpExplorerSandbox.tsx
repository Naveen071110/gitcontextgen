'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Link from 'next/link';
import { RepositoryAnalysisResult } from '@/lib/types';
import {
  Terminal,
  Code2,
  Lock,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  ArrowRight,
  Database,
  Globe,
  HardDrive,
  Info,
  Sliders,
} from 'lucide-react';

export interface McpExplorerSandboxProps {
  repo: RepositoryAnalysisResult;
}

type ServerKind = 'local' | 'remote';

interface McpToolReference {
  id: string;
  name: string;
  badge: string;
  description: string;
  inputSchema: Record<string, unknown>;
  exampleArgs: (repo: RepositoryAnalysisResult) => Record<string, unknown>;
  caveat?: string;
}

const RULE_FORMATS = [
  'claude',
  'cursor',
  'copilot',
  'windsurf',
  'universal',
  'agents',
  'agent_readme',
  'wordpress',
] as const;

const MEMORY_CATEGORIES = ['architecture', 'bug_fix', 'convention', 'env_config'] as const;

/**
 * Mirrors mcp-server/src/index.ts (gitcontextgen-mcp, protocol 2024-11-05, 11 tools).
 * Kept strictly in sync with the standalone stdio server definitions.
 */
const LOCAL_STDIO_TOOLS: McpToolReference[] = [
  {
    id: 'local_analyze',
    name: 'gitcontextgen_analyze',
    badge: 'Repo Scanner',
    description:
      'Parses a local repository directory or public GitHub URL and returns a codebase manifest, indexed file hierarchy, primary entrypoints, runtime ecosystems, execution scripts, and package dependencies.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Absolute local directory path (e.g., "." or "C:/projects/app") or public GitHub URL.',
        },
        exclude: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional custom glob patterns or directory names to ignore during scanning.',
        },
      },
      required: ['path'],
    },
    exampleArgs: () => ({ path: '.' }),
  },
  {
    id: 'local_get_rules',
    name: 'gitcontextgen_get_rules',
    badge: 'Rule Generator',
    description:
      'Evaluates the target codebase tech stack and returns instruction rules for the requested AI format (claude, cursor, copilot, windsurf, universal, agents, agent_readme, or wordpress).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Target local repository path or public GitHub URL.',
        },
        format: {
          type: 'string',
          enum: [...RULE_FORMATS],
          description: 'Target instruction format standard (e.g. claude, cursor, wordpress).',
        },
      },
      required: ['path', 'format'],
    },
    exampleArgs: () => ({ path: '.', format: 'claude' }),
  },
  {
    id: 'local_get_architecture',
    name: 'gitcontextgen_get_architecture',
    badge: 'Architecture Map',
    description:
      'Maps directory boundaries and detected layers into Mermaid.js code blocks and Kroki SVG/PNG links.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Target repository path or GitHub URL.',
        },
        style: {
          type: 'string',
          description: 'Visual layout style preset (default: "layered").',
        },
      },
      required: ['path'],
    },
    exampleArgs: () => ({ path: '.', style: 'layered' }),
  },
  {
    id: 'local_get_changelog',
    name: 'gitcontextgen_get_changelog',
    badge: 'Git History',
    description:
      'Reads local git commit history and formats commit logs into developer or marketing release notes.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Local repository directory path.',
        },
        from_commit: {
          type: 'string',
          description: 'Optional starting git commit SHA or tag anchor.',
        },
        tone: {
          type: 'string',
          enum: ['developer', 'marketing'],
          description: 'Audience tone for synthesized release notes.',
        },
      },
      required: ['path'],
    },
    exampleArgs: () => ({ path: '.', tone: 'developer' }),
    caveat: 'Requires a local cloned git repository path. HTTP/HTTPS GitHub URLs are rejected by the changelog engine.',
  },
  {
    id: 'local_remember',
    name: 'gitcontextgen_remember',
    badge: 'Local Memory Write',
    description:
      'Records an architectural decision, convention, bug fix, or environment note into local .gitcontextgen/memory.db (or atomic .gitcontextgen/memory.json fallback when node:sqlite is unavailable).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Target repository path or GitHub URL.',
        },
        topic: {
          type: 'string',
          description: 'Concise title or concept for this memory (e.g. "Stripe Webhook Idempotency", "ESM import aliases").',
        },
        category: {
          type: 'string',
          enum: [...MEMORY_CATEGORIES],
          description: 'Memory classification category.',
        },
        decision_summary: {
          type: 'string',
          description: 'Summary of the technical or architectural decision reached.',
        },
        code_rationale: {
          type: 'string',
          description: 'Rationale explaining why this decision was made and constraints to uphold.',
        },
        content: {
          type: 'string',
          description: 'Additional code snippets, diffs, or implementation context.',
        },
        source_agent: {
          type: 'string',
          description: 'Originating AI coding agent identifier (e.g. "claude-code", "cursor", "windsurf").',
        },
      },
      required: ['path', 'topic', 'category'],
    },
    exampleArgs: () => ({
      path: '.',
      topic: 'API input validation',
      category: 'architecture',
      decision_summary: 'Validate external payloads on the server before persistence.',
    }),
  },
  {
    id: 'local_recall',
    name: 'gitcontextgen_recall',
    badge: 'Local Memory Query',
    description:
      'Queries persistent agent memories and architectural decisions stored locally for the target repository.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Target repository path or GitHub URL.',
        },
        query: {
          type: 'string',
          description: 'Optional keyword or phrase to search within memory topics and content.',
        },
        category: {
          type: 'string',
          enum: [...MEMORY_CATEGORIES],
          description: 'Optional category filter.',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of memories to return (default: 10, max: 50).',
        },
      },
      required: ['path'],
    },
    exampleArgs: () => ({ path: '.', query: 'validation', limit: 10 }),
  },
  {
    id: 'local_get_context',
    name: 'gitcontextgen_get_context',
    badge: 'Unified Context',
    description:
      'Combines repository manifest, architecture topology, format rules, and stored local memories into a single context response.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Target repository path or GitHub URL.',
        },
        category: {
          type: 'string',
          enum: [...MEMORY_CATEGORIES],
          description: 'Optional category filter for relevant agent memories.',
        },
        format: {
          type: 'string',
          enum: [...RULE_FORMATS],
          description: 'Rule format standard to embed in the unified context (default: "universal").',
        },
        owner: {
          type: 'string',
          description: 'Optional repository owner name.',
        },
        repo: {
          type: 'string',
          description: 'Optional repository name.',
        },
      },
    },
    exampleArgs: () => ({ path: '.', format: 'universal' }),
  },
  {
    id: 'local_get_topology',
    name: 'gitcontextgen_get_topology',
    badge: 'Topology Map',
    description:
      'Maps repository directory boundaries and detected layers into Mermaid.js code blocks and Kroki SVG/PNG links.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Target repository path or GitHub URL.',
        },
        owner: {
          type: 'string',
          description: 'Repository owner (used if path is not specified).',
        },
        repo: {
          type: 'string',
          description: 'Repository name (used if path is not specified).',
        },
        style: {
          type: 'string',
          description: 'Visual layout style preset (default: "layered").',
        },
      },
    },
    exampleArgs: () => ({ path: '.', style: 'layered' }),
  },
  {
    id: 'local_get_client_handoff',
    name: 'gitcontextgen_get_client_handoff',
    badge: 'Handoff Notes',
    description:
      'Reads local git commit history and formats commit logs into commercial handoff release notes.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Local repository directory path or GitHub URL.',
        },
        owner: {
          type: 'string',
          description: 'Repository owner (optional).',
        },
        repo: {
          type: 'string',
          description: 'Repository name (optional).',
        },
        from_commit: {
          type: 'string',
          description: 'Optional starting git commit SHA or tag anchor.',
        },
        tone: {
          type: 'string',
          enum: ['developer', 'marketing'],
          description: 'Audience tone for synthesized release notes (default: "marketing").',
        },
      },
    },
    exampleArgs: () => ({ path: '.', tone: 'marketing' }),
    caveat: 'Requires a local cloned git repository path. HTTP/HTTPS URLs are rejected by the changelog engine.',
  },
  {
    id: 'local_export_data',
    name: 'gitcontextgen_export_data',
    badge: 'Data Export',
    description:
      'Exports repository analysis, detected metadata, generated rules, and local memories as JSON or Markdown.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Target repository path or GitHub URL.',
        },
        owner: {
          type: 'string',
          description: 'Repository owner (optional).',
        },
        repo: {
          type: 'string',
          description: 'Repository name (optional).',
        },
        format: {
          type: 'string',
          enum: ['json', 'markdown', 'summary'],
          description: 'Export format standard (default: "json").',
        },
      },
    },
    exampleArgs: () => ({ path: '.', format: 'json' }),
    caveat: 'Schema lists "summary", but the current server handler outputs JSON for any format other than "markdown".',
  },
  {
    id: 'local_list_memories',
    name: 'gitcontextgen_list_memories',
    badge: 'Local Memory List',
    description:
      'Lists stored agent memories from the local repository memory database with optional category filtering and pagination.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Target repository path (optional, defaults to current working directory).',
        },
        category: {
          type: 'string',
          description: 'Optional category filter (e.g., "architecture", "bug_fix", "convention", "env_config").',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of memories to return (default: 50).',
        },
      },
    },
    exampleArgs: () => ({ path: '.', limit: 50 }),
  },
];

/**
 * Mirrors src/app/api/mcp/route.ts (gitcontextgen-cloud, protocol 2024-11-05, 4 tools).
 * Kept strictly in sync with the remote Streamable HTTP MCP endpoint.
 */
const REMOTE_HTTP_TOOLS: McpToolReference[] = [
  {
    id: 'remote_list_projects',
    name: 'gitcontextgen_list_projects',
    badge: 'Cloud Workspace',
    description: 'List repositories saved in your GitContextGen Second Brain workspace.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    exampleArgs: () => ({}),
  },
  {
    id: 'remote_get_context',
    name: 'gitcontextgen_get_context',
    badge: 'Cloud Primer',
    description:
      'Retrieve a token-efficient Universal LLM Primer (stack, file structure, architectural rules, and persistent project memories) for any saved or public GitHub repository.',
    inputSchema: {
      type: 'object',
      properties: {
        repo_key: {
          type: 'string',
          description: 'Repository identifier in "owner/repo" format (e.g. "vercel/next.js") or full GitHub URL.',
        },
        project_id: {
          type: 'string',
          description: 'Optional saved project UUID from gitcontextgen_list_projects.',
        },
      },
    },
    exampleArgs: (r) => ({ repo_key: `${r.owner}/${r.repo}` }),
  },
  {
    id: 'remote_recall',
    name: 'gitcontextgen_recall',
    badge: 'Cloud Memory Query',
    description:
      'Search persistent project memories (architectural decisions, bug fixes, conventions, env configs) across sessions.',
    inputSchema: {
      type: 'object',
      properties: {
        repo_key: {
          type: 'string',
          description: 'Optional "owner/repo" filter.',
        },
        query: {
          type: 'string',
          description: 'Optional keyword filter across memory topic and content.',
        },
        category: {
          type: 'string',
          enum: [...MEMORY_CATEGORIES],
          description: 'Optional category filter.',
        },
        limit: {
          type: 'number',
          description: 'Max entries to return (1-50, default 15).',
        },
      },
    },
    exampleArgs: (r) => ({ repo_key: `${r.owner}/${r.repo}`, limit: 15 }),
  },
  {
    id: 'remote_remember',
    name: 'gitcontextgen_remember',
    badge: 'Cloud Memory Write',
    description:
      'Saves a persistent architectural decision, bug fix, or convention to your GitContextGen Second Brain (best-effort secret redaction applied before storage).',
    inputSchema: {
      type: 'object',
      properties: {
        repo_key: {
          type: 'string',
          description: 'Repository identifier in "owner/repo" format.',
        },
        topic: {
          type: 'string',
          description: 'Concise topic or rule title (max 160 chars).',
        },
        category: {
          type: 'string',
          enum: [...MEMORY_CATEGORIES],
          description: 'Memory category (defaults to "architecture").',
        },
        content: {
          type: 'string',
          description: 'Decision details or constraint (max 4000 chars). Secrets are automatically redacted.',
        },
        commit_sha: {
          type: 'string',
          description: 'Optional commit hash associated with this decision.',
        },
        source_agent: {
          type: 'string',
          description: 'Optional client identifier (e.g. "claude-desktop", "cursor", "chatgpt").',
        },
      },
      required: ['repo_key', 'topic', 'content'],
    },
    exampleArgs: (r) => ({
      repo_key: `${r.owner}/${r.repo}`,
      topic: 'API input validation',
      category: 'architecture',
      content: 'Validate external payloads on the server before persistence.',
    }),
  },
];

export default function McpExplorerSandbox({ repo }: McpExplorerSandboxProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [onboardingStep, setOnboardingStep] = useState<1 | 2 | 3>(1);
  const [setupTab, setSetupTab] = useState<'claude-code' | 'claude-desktop' | 'cursor' | 'remote-http'>('claude-code');
  const [serverKind, setServerKind] = useState<ServerKind>('local');
  const [expandedTool, setExpandedTool] = useState<string | null>('local_analyze');

  const handleCopy = (text: string, key: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    }
  };

  const handleSwitchServer = (kind: ServerKind) => {
    setServerKind(kind);
    setExpandedTool(kind === 'local' ? 'local_analyze' : 'remote_list_projects');
  };

  const activeTools = serverKind === 'local' ? LOCAL_STDIO_TOOLS : REMOTE_HTTP_TOOLS;
  const cliSnippet = 'npx -y @gitcontextgen/core mcp';
  const endpointOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const remoteEndpoint = endpointOrigin ? `${endpointOrigin}/api/mcp` : '/api/mcp';

  const claudeCodeJson = JSON.stringify(
    {
      mcpServers: {
        gitcontextgen: {
          command: 'npx',
          args: ['-y', '@gitcontextgen/core', 'mcp'],
        },
      },
    },
    null,
    2
  );

  const claudeDesktopJson = claudeCodeJson;
  const cursorMcpJson = claudeCodeJson;

  const cursorSetupText = `1. Open Cursor Settings (Cmd+, or Ctrl+,)
2. Navigate to: Features > MCP Servers
3. Click "Add New MCP Server"
4. Name: gitcontextgen
5. Type: command
6. Command: npx -y @gitcontextgen/core mcp`;

  const remoteHttpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'gitcontextgen-cloud': {
          url: remoteEndpoint,
          headers: {
            Authorization: 'Bearer <YOUR_GCG_MCP_TOKEN>',
          },
        },
      },
    },
    null,
    2
  );

  return (
    <div className="space-y-6 text-[#c9d1d9] font-sans">
      {/* 1. Reference Header Bar (Honest: no simulated live daemon status) */}
      <div className="p-4 sm:p-5 rounded-xl border border-[#30363d] bg-[#161b22] shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#21262d] border border-[#30363d] flex items-center justify-center text-[#58a6ff] shrink-0">
            <Info className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-mono font-bold text-[#f0f6fc]">
                MCP Configuration &amp; Tool Reference
              </span>
              <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-[#0d1117] border border-[#30363d] text-[#8b949e]">
                Static reference — no live connection check
              </span>
            </div>
            <p className="text-[11px] text-[#8b949e] font-mono mt-1 leading-relaxed">
              Browsers cannot connect to or inspect local stdio MCP processes. Protocol 2024-11-05 • Local stdio exposes 11 tools; Remote HTTP <code className="text-[#c9d1d9]">/api/mcp</code> exposes 4 tools.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <div className="flex items-center px-3 py-1.5 rounded-lg bg-[#0d1117] border border-[#30363d] text-xs font-mono text-[#58a6ff] overflow-x-auto max-w-full">
            <span className="text-[#8b949e] mr-1.5">$</span>
            <span className="whitespace-nowrap">{cliSnippet}</span>
          </div>
          <button
            type="button"
            onClick={() => handleCopy(cliSnippet, 'cli-snippet')}
            className="p-2 rounded-lg bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-[#c9d1d9] transition shrink-0 cursor-pointer"
            aria-label="Copy local MCP CLI command"
            title="Copy local MCP CLI command"
          >
            {copiedKey === 'cli-snippet' ? (
              <Check className="w-4 h-4 text-[#3fb950]" />
            ) : (
              <Copy className="w-4 h-4 text-[#8b949e]" />
            )}
          </button>
        </div>
      </div>

      {/* 2. Explicit Distinction: Local Stdio MCP vs Remote HTTP MCP */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 sm:p-5 rounded-xl border border-[#30363d] bg-[#161b22] space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#3fb950]" />
              <h4 className="text-sm font-semibold text-[#f0f6fc]">
                Local Stdio MCP (<code className="text-xs font-mono text-[#58a6ff]">gitcontextgen-mcp</code>)
              </h4>
            </div>
            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#0d1117] border border-[#30363d] text-[#c9d1d9]">
              11 tools • stdio
            </span>
          </div>
          <ul className="space-y-1.5 text-xs text-[#8b949e] font-mono leading-relaxed">
            <li>• Runs on your machine via <code className="text-[#c9d1d9]">@gitcontextgen/core</code> (Node.js &gt;= 22.12.0).</li>
            <li>• Free locally with no license key required; no outbound calls unless you pass a GitHub URL or configure a license key.</li>
            <li>• Uses local repository <code className="text-[#c9d1d9]">path</code> (or public GitHub URL where supported).</li>
            <li>• Stores memories in <code className="text-[#c9d1d9]">.gitcontextgen/memory.db</code> (<code className="text-[#c9d1d9]">node:sqlite</code>) with atomic <code className="text-[#c9d1d9]">memory.json</code> fallback; no automatic cloud sync.</li>
            <li>• Uses atomic lockfiles (<code className="text-[#c9d1d9]">fs.openSync(&apos;wx&apos;)</code>), PID liveness checks (<code className="text-[#c9d1d9]">process.kill(pid, 0)</code>), and a 30s stale threshold.</li>
          </ul>
        </div>

        <div className="p-4 sm:p-5 rounded-xl border border-[#30363d] bg-[#161b22] space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#58a6ff]" />
              <h4 className="text-sm font-semibold text-[#f0f6fc]">
                Remote HTTP MCP (<code className="text-xs font-mono text-[#58a6ff]">gitcontextgen-cloud</code>)
              </h4>
            </div>
            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#0d1117] border border-[#30363d] text-[#c9d1d9]">
              4 tools • /api/mcp
            </span>
          </div>
          <ul className="space-y-1.5 text-xs text-[#8b949e] font-mono leading-relaxed">
            <li>• Hosted JSON-RPC 2.0 endpoint at <code className="text-[#c9d1d9]">{remoteEndpoint}</code>.</li>
            <li>• Requires a revocable Bearer token (<code className="text-[#c9d1d9]">gcg_mcp_...</code> from <code className="text-[#c9d1d9]">/dashboard</code>) or same-origin session cookie.</li>
            <li>• Uses <code className="text-[#c9d1d9]">repo_key</code> (<code className="text-[#c9d1d9]">owner/repo</code>) instead of a local filesystem <code className="text-[#c9d1d9]">path</code>.</li>
            <li>• Reads/writes user-owned Supabase <code className="text-[#c9d1d9]">project_memories</code> (separate from local SQLite).</li>
            <li>• Calling <code className="text-[#c9d1d9]">gitcontextgen_get_context</code> on an uncached repo fetches public GitHub metadata server-side.</li>
          </ul>
        </div>
      </div>

      {/* 3. Setup Guide (Single Consolidated Section — no duplicate blocks) */}
      <div className="rounded-xl border border-[#30363d] bg-[#161b22] overflow-hidden shadow-xl">
        <div className="px-5 py-4 bg-[#21262d] border-b border-[#30363d] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-[#d2a8ff]" />
            <h4 className="text-sm font-semibold text-[#f0f6fc]">
              Setup Instructions &amp; Editor Configuration
            </h4>
          </div>

          <div className="flex items-center gap-1.5 p-1 rounded-lg bg-[#0d1117] border border-[#30363d] flex-wrap">
            {([1, 2, 3] as const).map((step) => (
              <button
                key={step}
                type="button"
                onClick={() => setOnboardingStep(step)}
                className={`px-3 py-1 rounded text-xs font-mono font-bold transition cursor-pointer ${
                  onboardingStep === step
                    ? 'bg-[#21262d] text-[#58a6ff] shadow'
                    : 'text-[#8b949e] hover:text-[#c9d1d9]'
                }`}
              >
                {step === 1 ? '1. Install CLI' : step === 2 ? '2. Init Repo' : '3. Connect Client'}
              </button>
            ))}
          </div>
        </div>

        <div className="p-5">
          {onboardingStep === 1 && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h5 className="text-sm font-bold text-[#f0f6fc]">Step 1: Local CLI Prerequisites</h5>
                  <p className="text-xs text-[#8b949e] mt-0.5">
                    Requires Node.js &gt;= 22.12.0 (for <code className="text-[#c9d1d9]">commander@15</code> and native <code className="text-[#c9d1d9]">node:sqlite</code>). Verify locally with <code className="text-[#c9d1d9]">gitcontextgen --version</code> or <code className="text-[#c9d1d9]">gitcontextgen doctor</code>. <span className="text-[#8b949e]">(Use a local repo clone or build if unpublished on npm.)</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('npm install -g @gitcontextgen/core', 'step1-npm')}
                  className="px-3 py-1.5 rounded-lg bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-xs font-mono text-[#58a6ff] hover:text-white transition flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {copiedKey === 'step1-npm' ? <Check className="w-3.5 h-3.5 text-[#3fb950]" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>Copy install command</span>
                </button>
              </div>
              <div className="p-3.5 rounded-lg bg-[#0d1117] border border-[#30363d] font-mono text-xs text-[#58a6ff] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <code>npm install -g @gitcontextgen/core</code>
                <span className="text-[#8b949e] text-[11px]">Or invoke on demand via npx -y @gitcontextgen/core mcp</span>
              </div>
            </div>
          )}

          {onboardingStep === 2 && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h5 className="text-sm font-bold text-[#f0f6fc]">Step 2: Initialize Project Rules Locally</h5>
                  <p className="text-xs text-[#8b949e] mt-0.5">
                    Run inside your local repository root. Writes <code className="text-[#c9d1d9]">CLAUDE.md</code> and <code className="text-[#c9d1d9]">.cursor/rules/project-rules.mdc</code> (or <code className="text-[#c9d1d9]">wordpress.mdc</code>), and optionally registers <code className="text-[#c9d1d9]">gitcontextgen</code> in <code className="text-[#c9d1d9]">~/.claude.json</code>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('npx -y @gitcontextgen/core init', 'step2-init')}
                  className="px-3 py-1.5 rounded-lg bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-xs font-mono text-[#58a6ff] hover:text-white transition flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {copiedKey === 'step2-init' ? <Check className="w-3.5 h-3.5 text-[#3fb950]" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>Copy init command</span>
                </button>
              </div>
              <div className="p-3.5 rounded-lg bg-[#0d1117] border border-[#30363d] font-mono text-xs text-[#58a6ff]">
                npx -y @gitcontextgen/core init
              </div>
              <p className="text-[11px] text-[#8b949e] font-mono leading-relaxed">
                Note: <code className="text-[#c9d1d9]">.gitcontextgen/memory.db</code> (or <code className="text-[#c9d1d9]">memory.json</code>) is created on first memory write/read by MCP memory tools or <code className="text-[#c9d1d9]">gitcontextgen capture</code>, not by <code className="text-[#c9d1d9]">init</code>. Optional license config (when used) lives in <code className="text-[#c9d1d9]">~/.gitcontextgen/config.json</code>.
              </p>
            </div>
          )}

          {onboardingStep === 3 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 border-b border-[#30363d] pb-2 flex-wrap">
                {(
                  [
                    { id: 'claude-code', label: 'Claude Code CLI (Local)' },
                    { id: 'claude-desktop', label: 'Claude Desktop (Local)' },
                    { id: 'cursor', label: 'Cursor IDE (Local)' },
                    { id: 'remote-http', label: 'Remote HTTP (/api/mcp)' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSetupTab(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold transition cursor-pointer ${
                      setupTab === tab.id
                        ? 'bg-[#238636] text-white'
                        : 'bg-[#21262d] text-[#8b949e] hover:text-[#c9d1d9]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {setupTab === 'claude-code' && (
                <div className="p-3.5 rounded-lg bg-[#0d1117] border border-[#30363d] space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[#30363d]/60">
                    <span className="text-xs font-mono text-[#8b949e]">
                      Global config: <code className="text-[#58a6ff]">~/.claude.json</code>
                    </span>
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleCopy('claude mcp add gitcontextgen -- npx -y @gitcontextgen/core mcp', 'step3-claude-cli')}
                        className="px-2.5 py-1 rounded bg-[#21262d] hover:bg-[#30363d] text-xs font-mono text-[#58a6ff] hover:text-white transition flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'step3-claude-cli' ? <Check className="w-3.5 h-3.5 text-[#3fb950]" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>Copy CLI command</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy(claudeCodeJson, 'step3-claude-json')}
                        className="px-2.5 py-1 rounded bg-[#238636] hover:bg-[#2ea043] text-xs font-mono text-white transition flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'step3-claude-json' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>Copy JSON</span>
                      </button>
                    </div>
                  </div>
                  <pre className="text-xs font-mono text-[#58a6ff] p-2.5 rounded bg-[#161b22] border border-[#30363d] overflow-x-auto whitespace-pre-wrap">
                    claude mcp add gitcontextgen -- npx -y @gitcontextgen/core mcp
                  </pre>
                  <pre className="text-xs font-mono text-[#c9d1d9] p-2.5 rounded bg-[#161b22] border border-[#30363d] overflow-x-auto">
                    {claudeCodeJson}
                  </pre>
                </div>
              )}

              {setupTab === 'claude-desktop' && (
                <div className="p-3.5 rounded-lg bg-[#0d1117] border border-[#30363d] space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[#30363d]/60">
                    <div className="text-[11px] font-mono text-[#8b949e] space-y-1">
                      <div>macOS: <code className="text-[#58a6ff]">~/Library/Application Support/Claude/claude_desktop_config.json</code></div>
                      <div>Windows: <code className="text-[#58a6ff]">%APPDATA%\Claude\claude_desktop_config.json</code></div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(claudeDesktopJson, 'step3-claude-desktop')}
                      className="px-3 py-1.5 rounded-lg bg-[#238636] hover:bg-[#2ea043] text-xs font-mono text-white transition flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      {copiedKey === 'step3-claude-desktop' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>Copy JSON</span>
                    </button>
                  </div>
                  <pre className="text-xs font-mono text-[#c9d1d9] p-2.5 rounded bg-[#161b22] border border-[#30363d] overflow-x-auto">
                    {claudeDesktopJson}
                  </pre>
                  <p className="text-[11px] text-[#8b949e] font-mono">
                    The local <code className="text-[#c9d1d9]">mcp</code> command does not bind a repository flag; pass the target <code className="text-[#c9d1d9]">path</code> (e.g. an absolute directory path or public GitHub URL) in each tool call.
                  </p>
                </div>
              )}

              {setupTab === 'cursor' && (
                <div className="p-3.5 rounded-lg bg-[#0d1117] border border-[#30363d] space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[#30363d]/60">
                    <span className="text-xs font-mono text-[#8b949e]">
                      Workspace config: <code className="text-[#3fb950]">.cursor/mcp.json</code>
                    </span>
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleCopy(cursorMcpJson, 'step3-cursor-json')}
                        className="px-3 py-1.5 rounded-lg bg-[#238636] hover:bg-[#2ea043] text-xs font-mono text-white transition flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedKey === 'step3-cursor-json' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>Copy JSON</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy(cursorSetupText, 'step3-cursor')}
                        className="px-2.5 py-1.5 rounded-lg bg-[#21262d] hover:bg-[#30363d] text-xs font-mono text-[#58a6ff] hover:text-white transition flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'step3-cursor' ? <Check className="w-3.5 h-3.5 text-[#3fb950]" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>Copy GUI steps</span>
                      </button>
                    </div>
                  </div>
                  <pre className="text-xs font-mono text-[#c9d1d9] p-2.5 rounded bg-[#161b22] border border-[#30363d] overflow-x-auto">
                    {cursorMcpJson}
                  </pre>
                  <pre className="text-xs font-mono text-[#8b949e] p-2.5 rounded bg-[#161b22] border border-[#30363d] overflow-x-auto whitespace-pre-wrap">
                    {cursorSetupText}
                  </pre>
                </div>
              )}

              {setupTab === 'remote-http' && (
                <div className="p-3.5 rounded-lg bg-[#0d1117] border border-[#30363d] space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[#30363d]/60">
                    <span className="text-xs font-mono text-[#8b949e]">
                      Remote HTTP endpoint: <code className="text-[#58a6ff]">{remoteEndpoint}</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(remoteHttpConfigJson, 'step3-remote-http')}
                      className="px-3 py-1.5 rounded-lg bg-[#238636] hover:bg-[#2ea043] text-xs font-mono text-white transition flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      {copiedKey === 'step3-remote-http' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>Copy config template</span>
                    </button>
                  </div>
                  <pre className="text-xs font-mono text-[#c9d1d9] p-2.5 rounded bg-[#161b22] border border-[#30363d] overflow-x-auto">
                    {remoteHttpConfigJson}
                  </pre>
                  <p className="text-[11px] text-[#8b949e] font-mono leading-relaxed">
                    Generate a personal Bearer token (<code className="text-[#c9d1d9]">gcg_mcp_...</code>) in <Link href="/dashboard" className="text-[#58a6ff] underline">/dashboard</Link> and replace the placeholder above. Remote HTTP exposes 4 cloud tools only (not the 11 local stdio tools).
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 4. Local Storage & Secret Scrubbing Summary (Factual — zero fabricated metrics) */}
      <div className="rounded-xl border border-[#30363d] bg-[#161b22] p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-[#0d1117] border border-[#30363d] space-y-2">
          <div className="flex items-center gap-2 text-xs font-mono font-bold text-[#f0f6fc]">
            <Database className="w-4 h-4 text-[#3fb950]" />
            <span>Local Memory Storage Architecture</span>
          </div>
          <p className="text-xs text-[#8b949e] leading-relaxed">
            The standalone CLI uses Node.js built-in <code className="text-[#c9d1d9]">node:sqlite</code> (<code className="text-[#c9d1d9]">.gitcontextgen/memory.db</code>) and falls back to atomic JSON (<code className="text-[#c9d1d9]">.gitcontextgen/memory.json</code>) if SQLite is unavailable. Supported categories: <code className="text-[#c9d1d9]">architecture</code>, <code className="text-[#c9d1d9]">bug_fix</code>, <code className="text-[#c9d1d9]">convention</code>, and <code className="text-[#c9d1d9]">env_config</code>. Best-effort redaction applies 16 regex rules before local writes (does not guarantee catching obfuscated secrets).
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0d1117] border border-[#30363d] space-y-2">
          <div className="flex items-center gap-2 text-xs font-mono font-bold text-[#f0f6fc]">
            <Lock className="w-4 h-4 text-[#58a6ff]" />
            <span>Multi-Agent File Lock Protocol</span>
          </div>
          <p className="text-xs text-[#8b949e] leading-relaxed">
            CLI rule writers coordinate via atomic exclusive lockfiles (<code className="text-[#c9d1d9]">fs.openSync(&apos;wx&apos;)</code>) under <code className="text-[#c9d1d9]">~/.gitcontextgen/locks/</code>, check PID liveness via <code className="text-[#c9d1d9]">process.kill(pid, 0)</code>, and reclaim stale locks after 30 seconds.
          </p>
        </div>
      </div>

      {/* 5. Accurate Tool Contract Reference (Local 11 vs Remote 4) */}
      <div className="rounded-xl border border-[#30363d] bg-[#161b22] overflow-hidden shadow-xl">
        <div className="px-5 py-4 bg-[#21262d] border-b border-[#30363d] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-4 h-4 text-[#58a6ff]" />
            <div>
              <h4 className="text-sm font-semibold text-[#f0f6fc]">
                Registered MCP Tool Reference ({activeTools.length} {serverKind === 'local' ? 'Local Stdio' : 'Remote HTTP'} Tools)
              </h4>
              <p className="text-[11px] font-mono text-[#8b949e] mt-0.5">
                {serverKind === 'local'
                  ? 'Source: mcp-server/src/index.ts (gitcontextgen-mcp v1.0.0; package @gitcontextgen/core v1.0.1)'
                  : 'Source: src/app/api/mcp/route.ts (gitcontextgen-cloud v1.0.0)'}
              </p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="MCP Server Implementation"
            className="flex items-center gap-1 p-1 rounded-lg bg-[#0d1117] border border-[#30363d] shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={serverKind === 'local'}
              aria-controls="mcp-tools-panel"
              onClick={() => handleSwitchServer('local')}
              className={`px-3 py-1 rounded text-xs font-mono font-bold transition cursor-pointer ${
                serverKind === 'local'
                  ? 'bg-[#21262d] text-[#3fb950] shadow'
                  : 'text-[#8b949e] hover:text-[#c9d1d9]'
              }`}
            >
              Local Stdio (11)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={serverKind === 'remote'}
              aria-controls="mcp-tools-panel"
              onClick={() => handleSwitchServer('remote')}
              className={`px-3 py-1 rounded text-xs font-mono font-bold transition cursor-pointer ${
                serverKind === 'remote'
                  ? 'bg-[#21262d] text-[#58a6ff] shadow'
                  : 'text-[#8b949e] hover:text-[#c9d1d9]'
              }`}
            >
              Remote HTTP (4)
            </button>
          </div>
        </div>

        <div id="mcp-tools-panel" role="tabpanel" className="divide-y divide-[#30363d]">
          {activeTools.map((tool) => {
            const isExpanded = expandedTool === tool.id;
            const panelId = `mcp-tool-body-${tool.id}`;
            const schemaJson = JSON.stringify(tool.inputSchema, null, 2);
            const exampleRequestJson = JSON.stringify(
              {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: {
                  name: tool.name,
                  arguments: tool.exampleArgs(repo),
                },
              },
              null,
              2
            );

            return (
              <div key={tool.id} className="bg-[#161b22] transition-colors">
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-controls={panelId}
                  onClick={() => setExpandedTool(isExpanded ? null : tool.id)}
                  className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-[#21262d]/50 transition cursor-pointer gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-wrap sm:flex-nowrap">
                    <span className="font-mono text-xs font-bold text-[#58a6ff] flex items-center gap-1.5 shrink-0">
                      <Code2 className="w-3.5 h-3.5 text-[#58a6ff]" />
                      {tool.name}
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#0d1117] border border-[#30363d] text-[#d2a8ff] shrink-0">
                      {tool.badge}
                    </span>
                    <span className="text-xs text-[#8b949e] truncate hidden sm:inline">
                      {tool.description}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] font-mono text-[#8b949e] hidden sm:inline">
                      {isExpanded ? 'Hide Details' : 'View Schema'}
                    </span>
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4 text-[#8b949e]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#8b949e]" />
                    )}
                  </div>
                </button>

                <AnimatePresence>
                  {isExpanded && (
                    <motion.div
                      id={panelId}
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="overflow-hidden bg-[#0d1117] border-t border-[#30363d]/60 px-5 py-4 space-y-4"
                    >
                      <p className="text-xs text-[#c9d1d9] leading-relaxed">
                        {tool.description}
                      </p>

                      {tool.caveat && (
                        <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs font-mono leading-relaxed">
                          Note: {tool.caveat}
                        </div>
                      )}

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-[11px] font-mono text-[#8b949e]">
                              Input Schema
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(schemaJson, `schema-${tool.id}`)}
                              className="text-[11px] font-mono text-[#58a6ff] hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {copiedKey === `schema-${tool.id}` ? (
                                <>
                                  <Check className="w-3 h-3 text-[#3fb950]" /> Copied Schema
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" /> Copy Schema
                                </>
                              )}
                            </button>
                          </div>
                          <pre className="p-3 rounded-lg bg-[#161b22] border border-[#30363d] text-[#c9d1d9] font-mono text-xs overflow-x-auto leading-relaxed select-text">
                            {schemaJson}
                          </pre>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-[11px] font-mono text-[#8b949e] flex items-center gap-1.5">
                              <Terminal className="w-3 h-3 text-[#7ee787] shrink-0" />
                              Example JSON-RPC 2.0 Request
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(exampleRequestJson, `req-${tool.id}`)}
                              className="text-[11px] font-mono text-[#58a6ff] hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {copiedKey === `req-${tool.id}` ? (
                                <>
                                  <Check className="w-3 h-3 text-[#3fb950]" /> Copied Request
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" /> Copy Request
                                </>
                              )}
                            </button>
                          </div>
                          <pre className="p-3 rounded-lg bg-[#161b22] border border-[#30363d] text-[#7ee787] font-mono text-xs overflow-x-auto leading-relaxed select-text">
                            {exampleRequestJson}
                          </pre>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * Teaser placeholder for non-premium accounts when billing gates are enforced
 */
export function McpUpgradePlaceholder() {
  return (
    <div className="p-8 sm:p-12 rounded-2xl border border-[#30363d] bg-[#161b22] text-center space-y-5 max-w-2xl mx-auto shadow-2xl">
      <div className="w-14 h-14 rounded-2xl bg-[#21262d] border border-[#30363d] flex items-center justify-center mx-auto text-[#d2a8ff]">
        <Lock className="w-7 h-7" />
      </div>

      <div className="space-y-2">
        <h3 className="text-xl font-bold text-[#f0f6fc]">
          Model Context Protocol (MCP) Server Reference
        </h3>
        <p className="text-xs text-[#8b949e] font-mono leading-relaxed">
          The local stdio MCP server and local memory store are free to use locally with no license key required. Run <code className="text-[#58a6ff]">npx -y @gitcontextgen/core mcp</code> to connect Claude Code, Cursor, or Claude Desktop.
        </p>
      </div>

      <div className="pt-2 flex justify-center">
        <Link
          href="/pricing"
          className="px-6 py-3 rounded-xl bg-gradient-to-r from-[#238636] to-[#2ea043] text-white font-mono text-xs font-bold transition hover:opacity-90 flex items-center gap-2 shadow-lg"
        >
          <span>View Free Beta Details</span>
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </div>
  );
}
