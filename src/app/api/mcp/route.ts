import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  addProjectMemoryDb,
  getL2CachedAnalysis,
  getProjectMemoriesDb,
  getUserProjects,
  resolveUserByMcpTokenDb,
  saveL2CachedAnalysis,
} from '@/lib/db';
import { buildUniversalLlmPrimer } from '@/lib/primer';
import { parseGitHubUrl, fetchGitHubRepoDetails } from '@/lib/github';
import { analyzeCodebase } from '@/lib/analyzer/engine';
import { sanitizeSecrets } from '@/lib/sanitizer/engine';
import { getUpstashRedis } from '@/lib/redis';
import { APP_ORIGIN } from '@/lib/config';
import { MemoryCategory, RepositoryAnalysisResult } from '@/lib/types';

export const dynamic = 'force-dynamic';

const MCP_PROTOCOL_VERSION = '2024-11-05';
const VALID_CATEGORIES = new Set<MemoryCategory>(['architecture', 'bug_fix', 'convention', 'env_config']);
const mcpRateBuckets = new Map<string, { count: number; resetAt: number }>();

const MCP_TOOLS = [
  {
    name: 'gitcontextgen_list_projects',
    description: 'List repositories saved in your GitContextGen Second Brain workspace.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'gitcontextgen_get_context',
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
  },
  {
    name: 'gitcontextgen_recall',
    description: 'Search persistent project memories (architectural decisions, bug fixes, conventions, env configs) across sessions.',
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
          enum: ['architecture', 'bug_fix', 'convention', 'env_config'],
          description: 'Optional category filter.',
        },
        limit: {
          type: 'number',
          description: 'Max entries to return (1-50, default 15).',
        },
      },
    },
  },
  {
    name: 'gitcontextgen_remember',
    description: 'Save a persistent architectural decision, bug fix, or convention to your GitContextGen Second Brain (secrets automatically scrubbed).',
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
          enum: ['architecture', 'bug_fix', 'convention', 'env_config'],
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
  },
];

async function checkMcpRateLimit(userId: string): Promise<boolean> {
  const redis = getUpstashRedis();
  if (redis) {
    try {
      const key = `rl:mcp:${userId}`;
      const count = await redis.incr(key);
      if (count === 1) {
        await redis.expire(key, 60);
      }
      return count <= 30;
    } catch {
      // Fallback to isolate limiter if Redis unavailable
    }
  }

  const now = Date.now();
  const bucket = mcpRateBuckets.get(userId);
  if (!bucket || now >= bucket.resetAt) {
    mcpRateBuckets.set(userId, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= 30) {
    return false;
  }
  bucket.count += 1;
  return true;
}

async function authenticateMcpRequest(req: NextRequest): Promise<string | null> {
  const authHeader = req.headers.get('authorization')?.trim() || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const rawToken = authHeader.slice(7).trim();
    const resolved = await resolveUserByMcpTokenDb(rawToken);
    if (resolved?.userId) {
      return resolved.userId;
    }
    return null;
  }

  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (!error && user?.id) {
      return user.id;
    }
  } catch {
    // Unauthenticated
  }
  return null;
}

function normalizeRepoKey(input?: string): string | null {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 200) return null;
  const urlCandidate = trimmed.startsWith('http://') || trimmed.startsWith('https://')
    ? trimmed
    : `https://github.com/${trimmed.replace(/^\/+|\/+$/g, '')}`;
  const parsed = parseGitHubUrl(urlCandidate);
  if (!parsed?.owner || !parsed?.repo) return null;
  return `${parsed.owner}/${parsed.repo}`.toLowerCase();
}

function jsonRpcResult(id: string | number | null, result: unknown, status: number = 200): NextResponse {
  return NextResponse.json(
    {
      jsonrpc: '2.0',
      id,
      result,
    },
    { status }
  );
}

function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  status: number = 400
): NextResponse {
  return NextResponse.json(
    {
      jsonrpc: '2.0',
      id,
      error: { code, message },
    },
    { status }
  );
}

export async function GET() {
  return NextResponse.json(
    {
      name: 'gitcontextgen-cloud',
      version: '1.0.0',
      protocolVersion: MCP_PROTOCOL_VERSION,
      transport: 'streamable-http',
      endpoint: `${APP_ORIGIN}/api/mcp`,
      authentication: {
        type: 'bearer',
        header: 'Authorization: Bearer gcg_mcp_<token>',
        note: 'Generate a personal MCP access token from your GitContextGen dashboard.',
      },
      tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    },
    { status: 200 }
  );
}

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return jsonRpcError(null, -32700, 'Parse error: Invalid JSON payload.', 400);
  }

  const rpcId: string | number | null =
    body && (typeof body.id === 'string' || typeof body.id === 'number' || body.id === null)
      ? body.id
      : null;

  const userId = await authenticateMcpRequest(req);
  if (!userId) {
    return jsonRpcError(
      rpcId,
      -32001,
      'Unauthorized: Provide a valid "Authorization: Bearer gcg_mcp_<token>" header or signed-in session.',
      401
    );
  }

  if (!await checkMcpRateLimit(userId)) {
    return jsonRpcError(rpcId, -32029, 'Rate limit exceeded (max 30 MCP requests/minute).', 429);
  }

  if (!body || typeof body !== 'object' || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    return jsonRpcError(rpcId, -32600, 'Invalid JSON-RPC 2.0 request.', 400);
  }

  const method = body.method;
  const params = body.params && typeof body.params === 'object' ? body.params : {};

  if (method === 'initialize') {
    return jsonRpcResult(rpcId, {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: {
        name: 'gitcontextgen-cloud',
        version: '1.0.0',
      },
    });
  }

  if (method === 'notifications/initialized') {
    return new NextResponse(null, { status: 202 });
  }

  if (method === 'ping') {
    return jsonRpcResult(rpcId, {});
  }

  if (method === 'tools/list') {
    return jsonRpcResult(rpcId, { tools: MCP_TOOLS });
  }

  if (method !== 'tools/call') {
    return jsonRpcError(rpcId, -32601, `Method not found: ${method}`, 404);
  }

  const toolName = typeof params.name === 'string' ? params.name : '';
  const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};

  try {
    if (toolName === 'gitcontextgen_list_projects') {
      const projects = await getUserProjects(userId, { useAdmin: true });
      const items = projects.map((p) => {
        const parsed = p.repo_url ? parseGitHubUrl(p.repo_url) : null;
        return {
          id: p.id,
          repo_name: p.repo_name || p.slug,
          repo_key: parsed ? `${parsed.owner}/${parsed.repo}`.toLowerCase() : p.slug,
          repo_url: p.repo_url,
          status: p.status || 'completed',
          created_at: p.created_at,
        };
      });

      return jsonRpcResult(rpcId, {
        content: [
          {
            type: 'text',
            text:
              items.length > 0
                ? JSON.stringify({ count: items.length, projects: items }, null, 2)
                : 'No repositories saved yet. Analyze a GitHub repository in GitContextGen or pass repo_key ("owner/repo") directly to gitcontextgen_get_context.',
          },
        ],
      });
    }

    if (toolName === 'gitcontextgen_get_context') {
      const projects = await getUserProjects(userId, { useAdmin: true });
      const requestedProjectId = typeof args.project_id === 'string' ? args.project_id.trim() : '';
      const normalizedKey = normalizeRepoKey(typeof args.repo_key === 'string' ? args.repo_key : undefined);

      const matchedProject = projects.find((p) => {
        if (requestedProjectId && p.id === requestedProjectId) return true;
        if (normalizedKey && p.repo_url) {
          const parsed = parseGitHubUrl(p.repo_url);
          if (parsed && `${parsed.owner}/${parsed.repo}`.toLowerCase() === normalizedKey) {
            return true;
          }
        }
        return false;
      });

      const resolvedKey =
        normalizedKey ||
        (matchedProject?.repo_url ? normalizeRepoKey(matchedProject.repo_url) : null);

      if (!resolvedKey) {
        return jsonRpcResult(rpcId, {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'Please provide a valid repo_key in "owner/repo" format (or a valid project_id from gitcontextgen_list_projects).',
            },
          ],
        });
      }

      const parsedResolved = parseGitHubUrl(`https://github.com/${resolvedKey}`);

      let analysisResult: RepositoryAnalysisResult | null =
        (matchedProject?.analysis_results as RepositoryAnalysisResult | undefined) || null;

      if (!analysisResult && parsedResolved?.owner && parsedResolved?.repo) {
        analysisResult = (await getL2CachedAnalysis(parsedResolved.owner, parsedResolved.repo)) as RepositoryAnalysisResult | null;
      }

      if (!analysisResult && parsedResolved?.owner && parsedResolved?.repo) {
        const repoInfo = await fetchGitHubRepoDetails(parsedResolved.owner, parsedResolved.repo);
        const monetizableOutputs = analyzeCodebase({
          repoName: parsedResolved.repo,
          owner: parsedResolved.owner,
          repo: parsedResolved.repo,
          defaultBranch: repoInfo.defaultBranch,
          fileTreeSummary: repoInfo.fileTreeSummary,
          readmeContent: repoInfo.readmeContent,
          manifestContent: repoInfo.manifestContent,
          parsedDependencies: repoInfo.parsedDependencies,
          recentCommits: repoInfo.recentCommits,
        });
        analysisResult = {
          repoUrl: `https://github.com/${repoInfo.owner}/${repoInfo.repo}`,
          owner: repoInfo.owner,
          repo: repoInfo.repo,
          defaultBranch: repoInfo.defaultBranch,
          fileTreeSummary: repoInfo.fileTreeSummary,
          readmeContent: repoInfo.readmeContent,
          contextMarkdown: monetizableOutputs.onboarding.claudeMd,
          mermaidArchitecture: monetizableOutputs.architecture.mermaidGraph,
          analyzedAt: new Date().toISOString(),
          commitSha: repoInfo.recentCommits?.[0]?.sha,
          totalFiles: repoInfo.totalFiles,
          skippedFilesCount: repoInfo.skippedFilesCount,
          sanitizedSecretsCount: repoInfo.sanitizedSecretsCount,
          sanitizedSecretTypes: repoInfo.sanitizedSecretTypes,
          licenseSpdx: repoInfo.licenseSpdx || undefined,
          monetizableOutputs,
        };
        await saveL2CachedAnalysis(parsedResolved.owner, parsedResolved.repo, analysisResult).catch(() => {});
      }

      const memories = await getProjectMemoriesDb(userId, resolvedKey, { useAdmin: true, limit: 25 });
      if (!analysisResult) {
        return jsonRpcResult(rpcId, {
          isError: true,
          content: [{ type: 'text', text: `Could not resolve repository context for ${resolvedKey}.` }],
        });
      }

      const primer = buildUniversalLlmPrimer(analysisResult, memories);
      return jsonRpcResult(rpcId, {
        content: [{ type: 'text', text: primer }],
      });
    }

    if (toolName === 'gitcontextgen_recall') {
      const normalizedKey =
        typeof args.repo_key === 'string' && args.repo_key.trim()
          ? normalizeRepoKey(args.repo_key) || undefined
          : undefined;
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const category =
        typeof args.category === 'string' && VALID_CATEGORIES.has(args.category as MemoryCategory)
          ? (args.category as MemoryCategory)
          : undefined;
      const limit =
        typeof args.limit === 'number' && Number.isFinite(args.limit)
          ? Math.min(Math.max(Math.floor(args.limit), 1), 50)
          : 15;

      const memories = await getProjectMemoriesDb(userId, normalizedKey, {
        useAdmin: true,
        limit: 100,
      });

      const filtered = memories
        .filter((m) => (!category || m.category === category))
        .filter((m) => {
          if (!query) return true;
          return (
            m.topic.toLowerCase().includes(query) ||
            m.content.toLowerCase().includes(query) ||
            m.repo_key.toLowerCase().includes(query)
          );
        })
        .slice(0, limit);

      return jsonRpcResult(rpcId, {
        content: [
          {
            type: 'text',
            text:
              filtered.length > 0
                ? filtered
                    .map(
                      (m) =>
                        `[${m.category}] (${m.repo_key}) ${m.topic}\n${m.content}${
                          m.commit_sha ? `\ncommit: ${m.commit_sha}` : ''
                        }`
                    )
                    .join('\n\n---\n\n')
                : 'No matching project memories found.',
          },
        ],
      });
    }

    if (toolName === 'gitcontextgen_remember') {
      const normalizedKey = normalizeRepoKey(typeof args.repo_key === 'string' ? args.repo_key : undefined);
      const rawTopic = typeof args.topic === 'string' ? args.topic.trim() : '';
      const rawContent = typeof args.content === 'string' ? args.content.trim() : '';
      const category: MemoryCategory =
        typeof args.category === 'string' && VALID_CATEGORIES.has(args.category as MemoryCategory)
          ? (args.category as MemoryCategory)
          : 'architecture';

      if (!normalizedKey || !rawTopic || rawTopic.length > 160 || !rawContent || rawContent.length > 4000) {
        return jsonRpcResult(rpcId, {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'Invalid arguments: repo_key ("owner/repo"), topic (1-160 chars), and content (1-4000 chars) are required.',
            },
          ],
        });
      }

      const safeTopic = sanitizeSecrets(rawTopic);
      const safeContent = sanitizeSecrets(rawContent);
      const commitSha =
        typeof args.commit_sha === 'string' && args.commit_sha.trim()
          ? args.commit_sha.trim().slice(0, 64)
          : undefined;
      const sourceAgent =
        typeof args.source_agent === 'string' && args.source_agent.trim()
          ? args.source_agent.trim().slice(0, 64)
          : 'mcp-remote';

      const saved = await addProjectMemoryDb(
        userId,
        {
          repo_key: normalizedKey,
          topic: safeTopic,
          category,
          content: safeContent,
          commit_sha: commitSha,
          source_agent: sourceAgent,
        },
        { useAdmin: true }
      );

      return jsonRpcResult(rpcId, {
        content: [
          {
            type: 'text',
            text: `Saved project memory (${saved.id}) for ${saved.repo_key} under [${saved.category}]: ${saved.topic}`,
          },
        ],
      });
    }

    return jsonRpcError(rpcId, -32601, `Unknown tool: ${toolName}`, 404);
  } catch (err: any) {
    console.error('[MCP Endpoint] Tool execution error:', err?.message || err);
    return jsonRpcResult(rpcId, {
      isError: true,
      content: [{ type: 'text', text: 'Failed to execute MCP tool cleanly.' }],
    });
  }
}
