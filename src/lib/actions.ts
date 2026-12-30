'use server';

import { headers } from 'next/headers';
import { parseGitHubUrl, fetchGitHubRepoDetails } from './github';
import { generateClaudeContext, generateReleaseNotes, generateContextExport, generateHeuristicMermaidGraph } from './ai-engine';
import { calculateReadinessScore, ExportFormat } from './readiness';
import { isTestHarnessEnabled, changelogEnabled, isAuthorizedFounderTestUser } from './env';
import { APP_ORIGIN } from './config';
import { getUpstashRedis } from './redis';
import { RepositoryAnalysisResult, Project, AnalyzedCodebaseOutputs, MemoryCategory, ProjectMemory, McpAccessToken } from './types';
import { analyzeCodebase } from './analyzer/engine';
import { sanitizeSecrets } from './sanitizer/engine';
import { sanitizeAnalysisResultForL2Cache } from './sanitizer/l2CacheSanitizer';
import {
  getUserProjects,
  getUserSubscriptionDb,
  getL2CachedAnalysis,
  saveL2CachedAnalysis,
  getProjectById,
  createProject,
  updateProjectStatus,
  deleteProjectDb,
  saveDocAssets,
  getDocAssets,
  getReleases,
  addReleaseDb,
  getSubscribers,
  addSubscriberDb,
  getProjectMemoriesDb,
  addProjectMemoryDb,
  deleteProjectMemoryDb,
  listMcpTokensDb,
  createMcpTokenDb,
  revokeMcpTokenDb,
} from './db';
import { sendBroadcastEmail } from './resend';
import { auditPackageVulnerabilities } from './integrations/osv';
import { generateKrokiDiagramUrls } from './integrations/kroki';
import { generateReadinessRadarChartUrl } from './integrations/quickchart';
import { createClient } from './supabase/server';
import { validateRepoCreationLimit, getUserEntitlements } from './entitlements';
import { buildCondensedAstContext, generateDeepSeekContext, checkAndRecordGitHubFetchLimit, verifyTurnstileToken } from './services/deepseekService';

const VALID_EXPORT_FORMATS = new Set<ExportFormat>([
  'agents',
  'claude',
  'copilot',
  'cursor',
  'cursorrules',
  'legacy_cursor',
  'replit',
  'windsurf',
  'agent_readme',
  'wordpress',
]);

const MAX_REPO_URL_CHARS = 300;
const MAX_TOKEN_CHARS = 300;
const MAX_ID_CHARS = 128;
const MAX_REPO_NAME_CHARS = 200;
const MAX_FILE_TREE_CHARS = 50_000;
const MAX_README_CHARS = 25_000;
const MAX_MARKDOWN_CHARS = 200_000;
const MAX_MERMAID_CHARS = 100_000;
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

function createActionRequestId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`;
}

function stripWebhookSecret<T>(project: T): T {
  if (!project || typeof project !== 'object') return project;
  const copy = { ...(project as Record<string, unknown>) };
  delete copy.webhook_secret;
  return copy as T;
}

function scrubNestedStrings(value: unknown, depth = 0): unknown {
  if (depth > 8) return undefined;
  if (typeof value === 'string') return sanitizeSecrets(value);
  if (Array.isArray(value)) return value.slice(0, 500).map((item) => scrubNestedStrings(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = scrubNestedStrings(v, depth + 1);
    }
    return out;
  }
  return value;
}

const actionRateLimits = new Map<string, { count: number; expires: number }>();

async function checkActionRateLimit(scope: string, key: string, maxRequests: number, windowMs: number): Promise<boolean> {
  const redis = getUpstashRedis();
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
  const mapKey = `action_rl:${scope}:${key}`;

  if (redis) {
    try {
      const count = await redis.incr(mapKey);
      if (count === 1) {
        await redis.expire(mapKey, windowSec);
      }
      return count <= maxRequests;
    } catch {
      // Fall through to in-memory isolate limiter
    }
  }

  const now = Date.now();
  if (actionRateLimits.size > 2000) {
    for (const [k, v] of actionRateLimits.entries()) {
      if (v.expires <= now) actionRateLimits.delete(k);
    }
  }
  const existing = actionRateLimits.get(mapKey);
  if (existing && existing.expires > now) {
    if (existing.count >= maxRequests) return false;
    existing.count += 1;
    return true;
  }
  actionRateLimits.set(mapKey, { count: 1, expires: now + windowMs });
  return true;
}

async function resolveServerIp(fallbackIp?: string): Promise<string> {
  if (isTestHarnessEnabled() && fallbackIp) {
    return fallbackIp.slice(0, 128);
  }
  try {
    const hdrs = await headers();
    const forwarded = hdrs.get('cf-connecting-ip') || hdrs.get('x-forwarded-for')?.split(',')[0]?.trim() || hdrs.get('x-real-ip');
    if (forwarded) return forwarded.slice(0, 128);
  } catch {
    // Non-request context (e.g. unit test script)
  }
  return '127.0.0.1';
}

function isValidNonEmptyString(val: unknown, maxLen: number): val is string {
  return typeof val === 'string' && val.trim().length > 0 && val.length <= maxLen;
}

function resolveTierFromStatus(
  planTier?: string | null,
  status?: string | null,
  currentPeriodEnd?: string | null
): 'FREE' | 'STARTER' | 'PRO' | 'AGENCY' {
  if (!planTier || (status !== 'active' && status !== 'trialing')) return 'FREE';
  if (currentPeriodEnd) {
    const expiresAt = Date.parse(currentPeriodEnd);
    if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) return 'FREE';
  }
  const normalized = planTier.toUpperCase();
  if (normalized === 'STARTER' || normalized === 'PRO' || normalized === 'AGENCY') return normalized;
  return 'FREE';
}

// Global in-memory cache for analyzed repositories (24-hour TTL with max size limit)
const analysisCache = new Map<string, { data: RepositoryAnalysisResult; timestamp: number }>();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_SIZE = 100;

function setInCache(key: string, value: { data: RepositoryAnalysisResult; timestamp: number }) {
  if (analysisCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = analysisCache.keys().next().value;
    if (oldestKey) analysisCache.delete(oldestKey);
  }
  analysisCache.set(key, value);
}

export async function analyzeRepositoryAction(
  repoUrl: string,
  userToken?: string,
  options?: {
    userIp?: string;
    userId?: string;
    userTier?: 'FREE' | 'STARTER' | 'PRO' | 'AGENCY';
    turnstileToken?: string;
    bypassCache?: boolean;
  }
): Promise<{ success: boolean; status?: number; data?: RepositoryAnalysisResult; cached?: boolean; error?: string }> {
  try {
    // 1. Strictly verify authenticated Supabase session & founder allowlist BEFORE input parsing,
    //    L1/L2 cache reads, bypassCache, Turnstile, GitHub fetches, or AI calls.
    //    Never trust caller-supplied options.userId or options.userTier (even in test harness mode).
    let resolvedUserId: string;
    try {
      const supabase = await createClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user || !user.id) {
        return {
          success: false,
          status: 401,
          error: 'Unauthorized: Please sign in with GitHub to access AI analysis.',
        };
      }
      resolvedUserId = user.id;
    } catch {
      return {
        success: false,
        status: 401,
        error: 'Unauthorized: Authentication verification failed.',
      };
    }

    if (!isAuthorizedFounderTestUser(resolvedUserId)) {
      return {
        success: false,
        status: 403,
        error: 'Forbidden: AI analysis is currently restricted to authorized testing accounts.',
      };
    }

    let resolvedUserTier: 'FREE' | 'STARTER' | 'PRO' | 'AGENCY' = 'FREE';
    try {
      const sub = await getUserSubscriptionDb(resolvedUserId);
      resolvedUserTier = resolveTierFromStatus(sub?.tier, sub?.status, sub?.current_period_end);
    } catch {
      resolvedUserTier = 'FREE';
    }

    if (!isValidNonEmptyString(repoUrl, MAX_REPO_URL_CHARS)) {
      return { success: false, status: 400, error: `Please enter a valid GitHub repository URL (max ${MAX_REPO_URL_CHARS} characters).` };
    }
    if (userToken !== undefined && (typeof userToken !== 'string' || userToken.length > MAX_TOKEN_CHARS)) {
      return { success: false, status: 400, error: 'Invalid GitHub token format.' };
    }

    const parsed = parseGitHubUrl(repoUrl);
    if (!parsed) {
      return { success: false, status: 400, error: 'Invalid GitHub URL. Format example: https://github.com/owner/repository' };
    }

    const clientIp = await resolveServerIp(options?.userIp);

    const cacheKey = `${parsed.owner}/${parsed.repo}`.toLowerCase();
    const shouldBypassCache = Boolean(options?.bypassCache);
    if (!shouldBypassCache) {
      const existingCache = analysisCache.get(cacheKey);
      if (existingCache && Date.now() - existingCache.timestamp < CACHE_TTL_MS) {
        return { success: true, data: existingCache.data, cached: true };
      }

      // L2 Database Cache Check: Bypass GitHub API if cached within 12 hours
      const l2Cached = await getL2CachedAnalysis(parsed.owner, parsed.repo);
      if (l2Cached) {
        setInCache(cacheKey, { data: l2Cached, timestamp: Date.now() });
        return { success: true, data: l2Cached, cached: true };
      }
    }

    // Pre-Fetch Anti-DoS Rate Limiter & Turnstile Guard (protects server GITHUB_TOKEN on cache misses)
    if (process.env.NODE_ENV === 'production' && process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY && !resolvedUserId) {
      const turnstileCheck = await verifyTurnstileToken(options?.turnstileToken, clientIp);
      if (!turnstileCheck.valid) {
        return { success: false, error: turnstileCheck.reason || 'Bot verification failed. Please retry.' };
      }
    }

    const fetchRateCheck = await checkAndRecordGitHubFetchLimit(clientIp, resolvedUserId, false);
    if (!fetchRateCheck.allowed) {
      return {
        success: false,
        error: fetchRateCheck.reason || 'Rate limit exceeded. Please sign in with GitHub to continue.',
      };
    }

    void userToken;
    const repoInfo = await fetchGitHubRepoDetails(parsed.owner, parsed.repo);

    const [contextMarkdown, vulnSummary] = await Promise.all([
      generateClaudeContext(
        `${repoInfo.owner}/${repoInfo.repo}`,
        repoInfo.fileTreeSummary,
        repoInfo.readmeContent,
        repoInfo.manifestContent
      ),
      auditPackageVulnerabilities(repoInfo.parsedDependencies, repoInfo.ecosystem),
    ]);

    const readinessResult = calculateReadinessScore(
      repoInfo.fileTreeSummary,
      repoInfo.manifestContent,
      repoInfo.readmeContent,
      vulnSummary.totalVulnerabilities,
      repoInfo.licenseSpdx
    );

    const radarChartUrl = generateReadinessRadarChartUrl(
      {
        overallScore: readinessResult.overallScore,
        setupScore: readinessResult.setupClarity.score,
        testScore: readinessResult.testClarity.score,
        archScore: readinessResult.architectureClarity.score,
        safetyScore: readinessResult.boundarySafety.score,
        multiAgentScore: readinessResult.multiAgentCoverage.score,
      },
      repoInfo.repo
    );

    const monetizableOutputs = analyzeCodebase({
      repoName: repoInfo.repo,
      owner: repoInfo.owner,
      repo: repoInfo.repo,
      defaultBranch: repoInfo.defaultBranch,
      fileTreeSummary: repoInfo.fileTreeSummary,
      readmeContent: repoInfo.readmeContent,
      manifestContent: repoInfo.manifestContent,
      parsedDependencies: repoInfo.parsedDependencies,
      recentCommits: repoInfo.recentCommits,
    });

    // P1-1: Rely on deterministic AST Mermaid generator, saving unmetered LLM spend & latency
    const finalMermaidArchitecture = monetizableOutputs.architecture.mermaidGraph || generateHeuristicMermaidGraph(`${repoInfo.owner}/${repoInfo.repo}`, repoInfo.fileTreeSummary);
    const krokiUrls = generateKrokiDiagramUrls(finalMermaidArchitecture, repoInfo.repo);

    const condensedAst = buildCondensedAstContext({
      repoName: repoInfo.repo,
      owner: repoInfo.owner,
      repo: repoInfo.repo,
      defaultBranch: repoInfo.defaultBranch,
      fileTreeSummary: repoInfo.fileTreeSummary,
      readmeContent: repoInfo.readmeContent,
      manifestContent: repoInfo.manifestContent,
      parsedDependencies: repoInfo.parsedDependencies,
      recentCommits: repoInfo.recentCommits,
    });

    const commitSha = repoInfo.recentCommits?.[0]?.sha || repoInfo.defaultBranch || 'main';
    const deepSeekResult = await generateDeepSeekContext({
      repoOwner: repoInfo.owner,
      repoName: repoInfo.repo,
      commitSha,
      userId: resolvedUserId,
      userIp: clientIp,
      condensedAstContext: condensedAst,
      userTier: resolvedUserTier,
      turnstileToken: options?.turnstileToken,
    });

    const isDeepSeek = deepSeekResult.engine === 'deepseek';
    monetizableOutputs.analysisEngine = deepSeekResult.engine;
    monetizableOutputs.deepseekEnhanced = isDeepSeek;

    let finalClaudeMd = monetizableOutputs.onboarding.claudeMd || contextMarkdown;
    if (isDeepSeek && deepSeekResult.content) {
      finalClaudeMd = `# CLAUDE.md — ${repoInfo.repo} Multi-Agent Architecture Dossier (⚡ AI-Enhanced Analysis)
> **Engine**: AI Intelligence (Deterministic AST Pre-Filtered)
> **Verification Status**: Verified & Compiled by GitContextGen
> **Cursor Synchronization**: Fully paired with \`.cursor/rules/project-rules.mdc\` (\`alwaysApply: true\`).

---

## 🧠 AI Architectural Synthesis
${deepSeekResult.content}

---

${finalClaudeMd.replace(/^#\s+CLAUDE\.md[^\n]*\n/, '')}`;
      monetizableOutputs.onboarding.claudeMd = finalClaudeMd;
    }

    const result: RepositoryAnalysisResult = {
      repoUrl: `https://github.com/${repoInfo.owner}/${repoInfo.repo}`,
      owner: repoInfo.owner,
      repo: repoInfo.repo,
      defaultBranch: repoInfo.defaultBranch,
      fileTreeSummary: repoInfo.fileTreeSummary,
      readmeContent: repoInfo.readmeContent,
      contextMarkdown: finalClaudeMd,
      mermaidArchitecture: finalMermaidArchitecture,
      analyzedAt: new Date().toISOString(),
      commitSha: repoInfo.recentCommits?.[0]?.sha,
      totalFiles: repoInfo.totalFiles,
      skippedFilesCount: repoInfo.skippedFilesCount,
      sanitizedSecretsCount: repoInfo.sanitizedSecretsCount,
      sanitizedSecretTypes: repoInfo.sanitizedSecretTypes,
      licenseSpdx: repoInfo.licenseSpdx || undefined,
      radarChartUrl,
      krokiDiagramUrls: krokiUrls,
      vulnerabilityCount: vulnSummary.totalVulnerabilities,
      criticalVulnerabilityCount: vulnSummary.criticalCount,
      monetizableOutputs,
      archetype: monetizableOutputs.archetype,
      analysisEngine: deepSeekResult.engine,
      deepseekEnhanced: isDeepSeek,
    };

    setInCache(cacheKey, { data: result, timestamp: Date.now() });
    try {
      const sanitizedForL2 = sanitizeAnalysisResultForL2Cache(result);
      if (sanitizedForL2.ok) {
        await saveL2CachedAnalysis(repoInfo.owner, repoInfo.repo, sanitizedForL2.value);
      } else {
        console.warn('[L2 Cache] Skipped L2 cache write due to sanitization failure:', { reason: sanitizedForL2.reason });
      }
    } catch (l2Err) {
      console.warn('[L2 Cache] Non-blocking cache persistence notice:', l2Err);
    }

    return { success: true, data: result, cached: false };
  } catch (err: unknown) {
    const requestId = createActionRequestId('anl');
    console.error(`[analyzeRepositoryAction] [${requestId}]`, err);
    const msg = err instanceof Error ? err.message : '';
    const safeMsg = msg.includes('Private repositories') || msg.includes('rate limit') || msg.includes('not found') || msg.includes('404')
      ? msg.slice(0, 200)
      : `Failed to analyze repository. Please verify the URL and try again. (ref: ${requestId})`;
    return {
      success: false,
      error: safeMsg,
    };
  }
}

export async function switchExportFormatAction(
  repoName: string,
  fileTreeSummary: string,
  format: ExportFormat,
  readmeContent?: string
): Promise<{ success: boolean; content?: string; error?: string }> {
  try {
    if (!isValidNonEmptyString(repoName, MAX_REPO_NAME_CHARS)) {
      return { success: false, error: `Invalid repository name (max ${MAX_REPO_NAME_CHARS} characters).` };
    }
    if (typeof fileTreeSummary !== 'string' || fileTreeSummary.length > MAX_FILE_TREE_CHARS) {
      return { success: false, error: `Invalid or oversized file tree summary (max ${MAX_FILE_TREE_CHARS} characters).` };
    }
    if (!VALID_EXPORT_FORMATS.has(format)) {
      return { success: false, error: 'Unsupported export format requested.' };
    }
    if (readmeContent !== undefined && (typeof readmeContent !== 'string' || readmeContent.length > MAX_README_CHARS)) {
      return { success: false, error: `README content exceeds ${MAX_README_CHARS} character limit.` };
    }

    const clientIp = await resolveServerIp();
    if (!await checkActionRateLimit('switchExport', clientIp, 30, 60_000)) {
      return { success: false, error: 'Too many format export requests. Please slow down.' };
    }

    // Use deterministic local synthesis ($0 cost, bounded execution) for interactive format switching
    const content = await generateContextExport(repoName.trim(), fileTreeSummary, format, readmeContent, undefined, { allowLlm: false });
    return { success: true, content };
  } catch (err: unknown) {
    const requestId = createActionRequestId('exp');
    console.error(`[switchExportFormatAction] [${requestId}]`, err);
    return { success: false, error: `Failed to generate context export format. (ref: ${requestId})` };
  }
}

// ---------------------------------------------------------------------------
// Server actions using Supabase persistence (replaces MockStore)
// ---------------------------------------------------------------------------

export async function getUserProjectsAction(): Promise<{ success: boolean; data?: any[]; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { success: false, error: 'Unauthorized' };
    if (!await checkActionRateLimit('getUserProjects', user.id, 60, 60_000)) {
      return { success: false, error: 'Rate limit exceeded.' };
    }
    const projects = await getUserProjects(user.id);
    return { success: true, data: projects.map((p) => stripWebhookSecret(p)) };
  } catch (err: unknown) {
    const requestId = createActionRequestId('lst');
    console.error(`[getUserProjectsAction] [${requestId}]`, err);
    return { success: false, error: `Failed to load projects. (ref: ${requestId})` };
  }
}

export async function getProjectAction(projectId: string): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    if (!isValidNonEmptyString(projectId, MAX_ID_CHARS)) {
      return { success: false, error: 'Invalid project ID.' };
    }
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { success: false, error: 'Unauthorized' };
    if (!await checkActionRateLimit('getProject', user.id, 60, 60_000)) {
      return { success: false, error: 'Rate limit exceeded.' };
    }
    const project = await getProjectById(projectId.trim(), user.id);
    if (!project) return { success: false, error: 'Project not found or access denied.' };

    const safeResults =
      project.analysis_results && typeof project.analysis_results === 'object' && !Array.isArray(project.analysis_results)
        ? project.analysis_results
        : undefined;

    // Hydrate missing fileTreeSummary or receipt fields from L2 cache when available
    if (project.repo_url && !safeResults?.fileTreeSummary) {
      const parsed = parseGitHubUrl(project.repo_url);
      if (parsed?.owner && parsed?.repo) {
        const l2 = await getL2CachedAnalysis(parsed.owner, parsed.repo).catch(() => null);
        if (l2) {
          const baseOutputs = safeResults || l2.monetizableOutputs;
          if (baseOutputs && typeof baseOutputs === 'object') {
            project.analysis_results = {
              ...baseOutputs,
              defaultBranch: safeResults?.defaultBranch || l2.defaultBranch,
              fileTreeSummary: l2.fileTreeSummary,
              commitSha: safeResults?.commitSha || l2.commitSha,
              totalFiles: safeResults?.totalFiles ?? l2.totalFiles,
              skippedFilesCount: safeResults?.skippedFilesCount ?? l2.skippedFilesCount,
              sanitizedSecretsCount: safeResults?.sanitizedSecretsCount ?? l2.sanitizedSecretsCount,
              sanitizedSecretTypes: safeResults?.sanitizedSecretTypes ?? l2.sanitizedSecretTypes,
              licenseSpdx: safeResults?.licenseSpdx || l2.licenseSpdx,
              vulnerabilityCount: safeResults?.vulnerabilityCount ?? l2.vulnerabilityCount,
              criticalVulnerabilityCount: safeResults?.criticalVulnerabilityCount ?? l2.criticalVulnerabilityCount,
            };
          }
        }
      }
    }

    return { success: true, data: stripWebhookSecret(project) };
  } catch (err: unknown) {
    const requestId = createActionRequestId('get');
    console.error(`[getProjectAction] [${requestId}]`, err);
    return { success: false, error: `Failed to load project. (ref: ${requestId})` };
  }
}

export async function getDocAssetsAction(projectId: string): Promise<{ success: boolean; data?: any[]; error?: string }> {
  try {
    if (!isValidNonEmptyString(projectId, MAX_ID_CHARS)) {
      return { success: false, error: 'Invalid project ID.' };
    }
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { success: false, error: 'Unauthorized' };
    if (!await checkActionRateLimit('getDocAssets', user.id, 60, 60_000)) {
      return { success: false, error: 'Rate limit exceeded.' };
    }
    const assets = await getDocAssets(projectId.trim(), user.id);
    return { success: true, data: assets };
  } catch (err: unknown) {
    const requestId = createActionRequestId('doc');
    console.error(`[getDocAssetsAction] [${requestId}]`, err);
    return { success: false, error: `Failed to load document assets. (ref: ${requestId})` };
  }
}

export async function getReleasesAction(projectId: string): Promise<{ success: boolean; data?: any[]; error?: string }> {
  try {
    if (!changelogEnabled()) {
      return { success: false, error: 'Changelog features are disabled.' };
    }
    if (!isValidNonEmptyString(projectId, MAX_ID_CHARS)) {
      return { success: false, error: 'Invalid project ID.' };
    }
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { success: false, error: 'Unauthorized' };
    if (!await checkActionRateLimit('getReleases', user.id, 60, 60_000)) {
      return { success: false, error: 'Rate limit exceeded.' };
    }
    const project = await getProjectById(projectId.trim(), user.id);
    if (!project) return { success: false, error: 'Project not found or access denied.' };
    const releases = await getReleases(projectId.trim());
    return { success: true, data: releases };
  } catch (err: unknown) {
    const requestId = createActionRequestId('rel');
    console.error(`[getReleasesAction] [${requestId}]`, err);
    return { success: false, error: `Failed to load releases. (ref: ${requestId})` };
  }
}

const MAX_ANALYSIS_RESULTS_BYTES = 2_000_000;
const UTF8_ENCODER = new TextEncoder();

function getUtf8JsonByteLength(value: unknown): number | null {
  try {
    const serialized = JSON.stringify(value);
    if (typeof serialized !== 'string') return null;
    return UTF8_ENCODER.encode(serialized).length;
  } catch {
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function canonicalRepoKeyFromUrl(repoUrl: string): string | null {
  const parsed = parseGitHubUrl(repoUrl);
  if (!parsed?.owner || !parsed?.repo) return null;
  return `${parsed.owner}/${parsed.repo}`.toLowerCase();
}

function isValidCompletedAnalysisSnapshot(value: unknown): value is AnalyzedCodebaseOutputs {
  if (!isPlainObject(value)) return false;
  if (typeof value.framework !== 'string' || value.framework.trim().length === 0) return false;
  if (!isPlainObject(value.onboarding)) return false;
  const hasClaudeMd = typeof value.onboarding.claudeMd === 'string' && value.onboarding.claudeMd.trim().length > 0;
  const hasAgentsMd = typeof value.onboarding.agentsMd === 'string' && value.onboarding.agentsMd.trim().length > 0;
  if (!hasClaudeMd && !hasAgentsMd) return false;
  if (!isPlainObject(value.architecture) || typeof value.architecture.mermaidGraph !== 'string') return false;
  if (!Array.isArray(value.cursorRules)) return false;
  if (!isPlainObject(value.clientHandoffReport) || typeof value.clientHandoffReport.markdown !== 'string') return false;
  const byteLength = getUtf8JsonByteLength(value);
  return byteLength !== null && byteLength <= MAX_ANALYSIS_RESULTS_BYTES;
}

function mapL2CachedToPersistedOutputs(
  cached: unknown,
  expectedOwner: string,
  expectedRepo: string
): {
  outputs: AnalyzedCodebaseOutputs;
  contextMarkdown: string;
  mermaidArchitecture: string;
  analysisResult: RepositoryAnalysisResult;
} | null {
  if (!isPlainObject(cached)) return null;
  const expectedKey = `${expectedOwner}/${expectedRepo}`.toLowerCase();
  if (typeof cached.owner === 'string' && typeof cached.repo === 'string') {
    if (`${cached.owner}/${cached.repo}`.toLowerCase() !== expectedKey) return null;
  }
  const base = cached.monetizableOutputs;
  if (!isValidCompletedAnalysisSnapshot(base)) return null;

  const finiteNumber = (candidate: unknown, fallback: number | undefined): number | undefined =>
    typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : fallback;

  const merged: AnalyzedCodebaseOutputs = {
    ...base,
    defaultBranch:
      typeof cached.defaultBranch === 'string' && cached.defaultBranch.trim().length > 0
        ? cached.defaultBranch
        : base.defaultBranch,
    fileTreeSummary:
      typeof cached.fileTreeSummary === 'string'
        ? sanitizeSecrets(cached.fileTreeSummary.slice(0, 45_000))
        : typeof base.fileTreeSummary === 'string'
          ? sanitizeSecrets(base.fileTreeSummary.slice(0, 45_000))
          : undefined,
    commitSha: typeof cached.commitSha === 'string' ? cached.commitSha : base.commitSha,
    totalFiles: finiteNumber(cached.totalFiles, base.totalFiles),
    skippedFilesCount: finiteNumber(cached.skippedFilesCount, base.skippedFilesCount),
    sanitizedSecretsCount: finiteNumber(cached.sanitizedSecretsCount, base.sanitizedSecretsCount),
    sanitizedSecretTypes: Array.isArray(cached.sanitizedSecretTypes)
      ? cached.sanitizedSecretTypes.filter((t): t is string => typeof t === 'string')
      : base.sanitizedSecretTypes,
    licenseSpdx: typeof cached.licenseSpdx === 'string' ? cached.licenseSpdx : base.licenseSpdx,
    vulnerabilityCount: finiteNumber(cached.vulnerabilityCount, base.vulnerabilityCount),
    criticalVulnerabilityCount: finiteNumber(cached.criticalVulnerabilityCount, base.criticalVulnerabilityCount),
    analysisEngine:
      cached.analysisEngine === 'deepseek' || cached.analysisEngine === 'local'
        ? cached.analysisEngine
        : base.analysisEngine,
    deepseekEnhanced:
      typeof cached.deepseekEnhanced === 'boolean' ? cached.deepseekEnhanced : base.deepseekEnhanced,
  };

  const scrubbed = scrubNestedStrings(merged);
  if (!isValidCompletedAnalysisSnapshot(scrubbed)) return null;

  const rawContext =
    typeof cached.contextMarkdown === 'string' && cached.contextMarkdown.trim().length > 0
      ? cached.contextMarkdown
      : scrubbed.onboarding.claudeMd;
  const rawMermaid =
    typeof cached.mermaidArchitecture === 'string'
      ? cached.mermaidArchitecture
      : scrubbed.architecture.mermaidGraph;

  const contextMarkdown = sanitizeSecrets(rawContext);
  const mermaidArchitecture = sanitizeSecrets(rawMermaid);

  const analysisResult: RepositoryAnalysisResult = {
    repoUrl: `https://github.com/${expectedOwner}/${expectedRepo}`,
    owner: expectedOwner,
    repo: expectedRepo,
    defaultBranch: scrubbed.defaultBranch || 'main',
    fileTreeSummary: scrubbed.fileTreeSummary || '',
    contextMarkdown,
    mermaidArchitecture,
    analyzedAt: typeof cached.analyzedAt === 'string' ? cached.analyzedAt : new Date().toISOString(),
    commitSha: scrubbed.commitSha,
    totalFiles: scrubbed.totalFiles,
    skippedFilesCount: scrubbed.skippedFilesCount,
    sanitizedSecretsCount: scrubbed.sanitizedSecretsCount,
    sanitizedSecretTypes: scrubbed.sanitizedSecretTypes,
    licenseSpdx: scrubbed.licenseSpdx,
    vulnerabilityCount: scrubbed.vulnerabilityCount,
    criticalVulnerabilityCount: scrubbed.criticalVulnerabilityCount,
    monetizableOutputs: scrubbed,
    archetype: scrubbed.archetype,
    analysisEngine: scrubbed.analysisEngine || 'local',
    deepseekEnhanced: Boolean(scrubbed.deepseekEnhanced),
  };

  return { outputs: scrubbed, contextMarkdown, mermaidArchitecture, analysisResult };
}

function isDuplicateConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { status?: unknown; code?: unknown; cause?: { code?: unknown } };
  return rec.status === 409 || rec.code === '23505' || rec.cause?.code === '23505';
}

type PersistenceVerificationResult =
  | { status: 'verified'; project: Project }
  | { status: 'read_error' }
  | { status: 'mismatch_or_missing' };

function logSafeCleanupFailure(projectId: string, reason: 'zero_rows' | 'delete_error', err?: unknown): void {
  const safeId = projectId.slice(0, 12);
  if (reason === 'zero_rows') {
    console.warn('[actions] Incomplete project cleanup affected zero rows.', { projectIdPrefix: safeId });
    return;
  }
  const errStatus = err && typeof err === 'object' ? (err as { status?: unknown }).status : undefined;
  console.error('[actions] Incomplete project cleanup failed.', {
    projectIdPrefix: safeId,
    errorName: err instanceof Error ? err.name : 'unknown_error',
    ...(typeof errStatus === 'number' ? { status: errStatus } : {}),
  });
}

async function findExistingUserProject(userId: string, canonicalKey: string): Promise<Project | null> {
  const existingProjects = await getUserProjects(userId);
  return (
    existingProjects.find((p) => p.user_id === userId && canonicalRepoKeyFromUrl(p.repo_url) === canonicalKey) || null
  );
}

function isHealthyCompletedProject(project: Project | null | undefined): project is Project {
  return Boolean(
    project &&
    project.status === 'completed' &&
    isValidCompletedAnalysisSnapshot(project.analysis_results)
  );
}

async function verifyPersistedExistingProject(
  projectId: string,
  userId: string,
  expectedCanonicalKey: string,
  expectedSlug: string
): Promise<PersistenceVerificationResult> {
  // Non-destructive verification ONLY: never calls deleteProjectDb on an existing project
  let persisted: Project | null;
  try {
    persisted = await getProjectById(projectId, userId, { allowSlugFallback: false });
  } catch (err) {
    const errStatus = err && typeof err === 'object' ? (err as { status?: unknown }).status : undefined;
    console.warn('[actions] Post-recovery verification read failed; preserving existing project.', {
      projectIdPrefix: projectId.slice(0, 12),
      errorName: err instanceof Error ? err.name : 'unknown_error',
      ...(typeof errStatus === 'number' ? { status: errStatus } : {}),
    });
    return { status: 'read_error' };
  }

  if (persisted === null) {
    return { status: 'mismatch_or_missing' };
  }

  const matchesTargetRow =
    persisted.id === projectId &&
    persisted.user_id === userId &&
    persisted.slug === expectedSlug &&
    canonicalRepoKeyFromUrl(persisted.repo_url) === expectedCanonicalKey;

  if (matchesTargetRow && isHealthyCompletedProject(persisted)) {
    return { status: 'verified', project: persisted };
  }

  return { status: 'mismatch_or_missing' };
}

async function verifyPersistedCompletedProject(
  projectId: string,
  userId: string,
  expectedCanonicalKey: string,
  expectedSlug: string
): Promise<PersistenceVerificationResult> {
  let persisted: Project | null;
  try {
    persisted = await getProjectById(projectId, userId, { allowSlugFallback: false });
  } catch (err) {
    const errStatus = err && typeof err === 'object' ? (err as { status?: unknown }).status : undefined;
    console.warn('[actions] Post-insert verification read failed; skipping destructive cleanup.', {
      projectIdPrefix: projectId.slice(0, 12),
      errorName: err instanceof Error ? err.name : 'unknown_error',
      ...(typeof errStatus === 'number' ? { status: errStatus } : {}),
    });
    return { status: 'read_error' };
  }

  if (persisted === null) {
    return { status: 'mismatch_or_missing' };
  }

  const matchesTargetRow =
    persisted.id === projectId &&
    persisted.user_id === userId &&
    persisted.slug === expectedSlug &&
    canonicalRepoKeyFromUrl(persisted.repo_url) === expectedCanonicalKey;

  if (
    matchesTargetRow &&
    persisted.status === 'completed' &&
    isValidCompletedAnalysisSnapshot(persisted.analysis_results)
  ) {
    return { status: 'verified', project: persisted };
  }

  // Confirmed this exact newly created row is incomplete; attempt scoped cleanup and log failures safely
  if (matchesTargetRow) {
    try {
      const deleted = await deleteProjectDb(projectId, userId);
      if (!deleted) {
        logSafeCleanupFailure(projectId, 'zero_rows');
      }
    } catch (cleanupErr) {
      logSafeCleanupFailure(projectId, 'delete_error', cleanupErr);
    }
  }
  return { status: 'mismatch_or_missing' };
}

export async function saveProjectAction(payload: {
  repoUrl: string;
  contextMarkdown: string;
  mermaidArchitecture: string;
  brandingColor?: string;
  repoName?: string;
  status?: 'analyzing' | 'completed' | 'failed';
  analysis_results?: AnalyzedCodebaseOutputs;
}): Promise<{ success: boolean; projectId?: string; slug?: string; project?: Project; deduplicated?: boolean; needsRecovery?: boolean; error?: string }> {
  try {
    if (!payload || typeof payload !== 'object') {
      return { success: false, error: 'Invalid payload.' };
    }
    if (!isValidNonEmptyString(payload.repoUrl, MAX_REPO_URL_CHARS)) {
      return { success: false, error: `Invalid repository URL (max ${MAX_REPO_URL_CHARS} characters).` };
    }
    if (typeof payload.contextMarkdown !== 'string' || payload.contextMarkdown.length > MAX_MARKDOWN_CHARS) {
      return { success: false, error: `Context markdown exceeds ${MAX_MARKDOWN_CHARS} character limit.` };
    }
    if (typeof payload.mermaidArchitecture !== 'string' || payload.mermaidArchitecture.length > MAX_MERMAID_CHARS) {
      return { success: false, error: `Mermaid architecture exceeds ${MAX_MERMAID_CHARS} character limit.` };
    }
    if (payload.repoName !== undefined && (typeof payload.repoName !== 'string' || payload.repoName.length > MAX_REPO_NAME_CHARS)) {
      return { success: false, error: `Repository name exceeds ${MAX_REPO_NAME_CHARS} character limit.` };
    }
    if (payload.brandingColor !== undefined && (typeof payload.brandingColor !== 'string' || !HEX_COLOR_REGEX.test(payload.brandingColor))) {
      return { success: false, error: 'Invalid branding color format.' };
    }
    if (payload.status === 'analyzing') {
      return { success: false, error: 'Status "analyzing" is not permitted when saving a project.' };
    }
    if (payload.status !== undefined && payload.status !== 'completed' && payload.status !== 'failed') {
      return { success: false, error: 'Invalid project status.' };
    }

    const resolvedStatus: 'completed' | 'failed' = payload.status === 'failed' ? 'failed' : 'completed';

    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: 'Unauthorized: You must be signed in with GitHub to save a workspace.' };
    }

    if (!await checkActionRateLimit('saveProject', user.id, 15, 60_000)) {
      return { success: false, error: 'Too many save requests. Please wait a moment.' };
    }

    const parsed = parseGitHubUrl(payload.repoUrl);
    if (!parsed) {
      return { success: false, error: 'Invalid GitHub repository URL.' };
    }

    const canonicalRepoUrl = `https://github.com/${parsed.owner}/${parsed.repo}`;
    const canonicalKey = `${parsed.owner}/${parsed.repo}`.toLowerCase();

    let enrichedOutputs = payload.analysis_results;
    if (resolvedStatus === 'completed') {
      if (!isValidCompletedAnalysisSnapshot(enrichedOutputs)) {
        return {
          success: false,
          error: 'A valid non-empty analysis snapshot is required to save a completed workspace.',
        };
      }
      enrichedOutputs = scrubNestedStrings(enrichedOutputs) as AnalyzedCodebaseOutputs;
      if (typeof enrichedOutputs.fileTreeSummary === 'string') {
        enrichedOutputs = {
          ...enrichedOutputs,
          fileTreeSummary: sanitizeSecrets(enrichedOutputs.fileTreeSummary.slice(0, 45000)),
        };
      }
      if (!isValidCompletedAnalysisSnapshot(enrichedOutputs)) {
        return { success: false, error: 'analysis_results is invalid or exceeds maximum allowed size (2 MB).' };
      }
    } else if (enrichedOutputs !== undefined) {
      if (!isPlainObject(enrichedOutputs)) {
        return { success: false, error: 'Invalid analysis_results payload.' };
      }
      const rawBytes = getUtf8JsonByteLength(enrichedOutputs);
      if (rawBytes === null || rawBytes > MAX_ANALYSIS_RESULTS_BYTES) {
        return { success: false, error: 'analysis_results is invalid or exceeds maximum allowed size (2 MB).' };
      }
      enrichedOutputs = scrubNestedStrings(enrichedOutputs) as AnalyzedCodebaseOutputs;
      const scrubbedBytes = getUtf8JsonByteLength(enrichedOutputs);
      if (scrubbedBytes === null || scrubbedBytes > MAX_ANALYSIS_RESULTS_BYTES) {
        return { success: false, error: 'analysis_results is invalid or exceeds maximum allowed size (2 MB).' };
      }
    }

    // Canonical duplicate check before tier-limit check so re-saving an owned repo never duplicates or hits limits
    const existingProject = await findExistingUserProject(user.id, canonicalKey);
    if (existingProject) {
      return {
        success: true,
        projectId: existingProject.id,
        slug: existingProject.slug,
        project: stripWebhookSecret(existingProject),
        deduplicated: true,
        needsRecovery: !isHealthyCompletedProject(existingProject),
      };
    }

    // Enforce tier repository creation limits (Starter: 1, Pro: 5, Agency: Unlimited)
    const limitCheck = await validateRepoCreationLimit(user.id);
    if (!limitCheck.allowed) {
      return { success: false, error: limitCheck.error || 'Plan limit exceeded. Please upgrade your plan.' };
    }

    const repoName = payload.repoName?.trim() || `${parsed.owner}/${parsed.repo}`;
    const slug = `${parsed.repo}-${crypto.randomUUID().slice(0, 8)}`.toLowerCase();
    const safeContextMarkdown = sanitizeSecrets(payload.contextMarkdown);
    const safeMermaidArchitecture = sanitizeSecrets(payload.mermaidArchitecture);

    let created: Project;
    try {
      created = await createProject({
        user_id: user.id,
        repo_name: repoName,
        repo_url: canonicalRepoUrl,
        slug,
        status: resolvedStatus,
        analysis_results: enrichedOutputs,
        branding_color: payload.brandingColor || '#6366f1',
        audience_tone: 'technical',
      });
    } catch (createErr: unknown) {
      if (isDuplicateConflictError(createErr)) {
        const raceWinner = await findExistingUserProject(user.id, canonicalKey).catch(() => null);
        if (raceWinner && raceWinner.user_id === user.id) {
          return {
            success: true,
            projectId: raceWinner.id,
            slug: raceWinner.slug,
            project: stripWebhookSecret(raceWinner),
            deduplicated: true,
            needsRecovery: !isHealthyCompletedProject(raceWinner),
          };
        }
        return { success: false, error: 'Could not save workspace due to a duplicate conflict. Please refresh your dashboard and retry.' };
      }
      throw createErr;
    }

    // Verify persistence via getProjectById(..., { allowSlugFallback: false }); never clean up on read_error
    let verified: Project | null = null;
    if (resolvedStatus === 'completed') {
      const verifyResult = await verifyPersistedCompletedProject(created.id, user.id, canonicalKey, slug);
      if (verifyResult.status === 'read_error') {
        return {
          success: false,
          error: 'Could not verify whether the workspace was saved due to a temporary database error. Please refresh your dashboard before retrying.',
        };
      }
      if (verifyResult.status === 'verified') {
        verified = verifyResult.project;
      }
    } else {
      let fetched: Project | null;
      try {
        fetched = await getProjectById(created.id, user.id, { allowSlugFallback: false });
      } catch {
        return {
          success: false,
          error: 'Could not verify whether the workspace was saved due to a temporary database error. Please refresh your dashboard before retrying.',
        };
      }
      if (
        fetched &&
        fetched.id === created.id &&
        fetched.user_id === user.id &&
        fetched.slug === slug &&
        canonicalRepoKeyFromUrl(fetched.repo_url) === canonicalKey &&
        fetched.status === 'failed'
      ) {
        verified = fetched;
      }
    }

    if (!verified) {
      return { success: false, error: 'Project workspace could not be persisted with verified status. Please retry.' };
    }

    try {
      await saveDocAssets(verified.id, safeContextMarkdown, safeMermaidArchitecture, user.id);
    } catch (assetErr) {
      console.warn('[saveProjectAction] Non-blocking doc_assets persistence notice:', assetErr);
    }

    return { success: true, projectId: verified.id, slug: verified.slug, project: stripWebhookSecret(verified), deduplicated: false };
  } catch (err: unknown) {
    const requestId = createActionRequestId('sav');
    console.error(`[saveProjectAction] [${requestId}]`, err);
    return { success: false, error: `Failed to securely save project workspace. (ref: ${requestId})` };
  }
}

export async function createAndAnalyzeProjectAction(payload: {
  repoUrl: string;
  userToken?: string;
  brandingColor?: string;
}): Promise<{
  success: boolean;
  project?: Project;
  analysis?: RepositoryAnalysisResult;
  deduplicated?: boolean;
  cached?: boolean;
  needsRecovery?: boolean;
  error?: string;
  diagnostic?: string;
}> {
  try {
    if (!payload || typeof payload !== 'object') {
      return { success: false, error: 'Invalid payload.', diagnostic: 'Request body must be a valid object.' };
    }
    if (!isValidNonEmptyString(payload.repoUrl, MAX_REPO_URL_CHARS)) {
      return {
        success: false,
        error: `Please enter a valid GitHub repository URL (max ${MAX_REPO_URL_CHARS} characters).`,
        diagnostic: 'Repository URL is missing or exceeds maximum allowed length.',
      };
    }
    if (payload.userToken !== undefined && (typeof payload.userToken !== 'string' || payload.userToken.length > MAX_TOKEN_CHARS)) {
      return { success: false, error: 'Invalid GitHub token format.', diagnostic: 'Token exceeds allowed length.' };
    }
    if (payload.brandingColor !== undefined && (typeof payload.brandingColor !== 'string' || !HEX_COLOR_REGEX.test(payload.brandingColor))) {
      return { success: false, error: 'Invalid branding color format.', diagnostic: 'Color must be a 6-digit hex string.' };
    }

    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return {
        success: false,
        error: 'Unauthorized: You must be signed in with GitHub to add a repository.',
        diagnostic: 'Session missing or expired. Please sign in with GitHub.',
      };
    }

    if (!await checkActionRateLimit('createAndAnalyze', user.id, 10, 60_000)) {
      return {
        success: false,
        error: 'Rate limit exceeded. Please wait before creating another workspace.',
        diagnostic: 'Too many repository analysis requests for this account.',
      };
    }

    const parsed = parseGitHubUrl(payload.repoUrl.trim());
    if (!parsed || !parsed.owner || !parsed.repo) {
      return {
        success: false,
        error: 'Invalid GitHub URL. Must be in the format: https://github.com/owner/repository',
        diagnostic: 'Please ensure the URL points to a valid public or accessible repository on GitHub.',
      };
    }

    const canonicalRepoUrl = `https://github.com/${parsed.owner}/${parsed.repo}`;
    const canonicalKey = `${parsed.owner}/${parsed.repo}`.toLowerCase();

    // Canonical duplicate check FIRST (before repo-limit check and before any expensive GitHub fetch)
    const existingProject = await findExistingUserProject(user.id, canonicalKey);
    if (existingProject) {
      return {
        success: true,
        project: stripWebhookSecret(existingProject),
        deduplicated: true,
        needsRecovery: !isHealthyCompletedProject(existingProject),
      };
    }

    // Enforce tier repository creation limits (Starter: 1, Pro: 5, Agency: Unlimited)
    const limitCheck = await validateRepoCreationLimit(user.id);
    if (!limitCheck.allowed) {
      return {
        success: false,
        error: limitCheck.error || 'Plan limit exceeded. Please upgrade your subscription.',
        diagnostic: `Tier ${limitCheck.tier} limit reached (${limitCheck.currentCount}/${limitCheck.limit} repos). Upgrade to Starter, Pro, or Agency.`,
      };
    }

    // Attempt L2 cache reuse before calling GitHub API; validate structure, repo identity, and 2 MB cap
    let persistedOutputs: AnalyzedCodebaseOutputs | null = null;
    let contextMarkdown = '';
    let mermaidArchitecture = '';
    let analysisResult: RepositoryAnalysisResult | undefined;
    let usedL2Cache = false;

    const l2Raw = await getL2CachedAnalysis(parsed.owner, parsed.repo).catch(() => null);
    const mappedL2 = l2Raw ? mapL2CachedToPersistedOutputs(l2Raw, parsed.owner, parsed.repo) : null;
    if (mappedL2) {
      persistedOutputs = mappedL2.outputs;
      contextMarkdown = mappedL2.contextMarkdown;
      mermaidArchitecture = mappedL2.mermaidArchitecture;
      analysisResult = mappedL2.analysisResult;
      usedL2Cache = true;
    } else {
      // Cache missing, expired, malformed, or incompatible: run the supported synchronous analysis path
      let repoInfo;
      try {
        repoInfo = await fetchGitHubRepoDetails(parsed.owner, parsed.repo);
      } catch (ghErr: any) {
        const errMsg = ghErr?.message || '';
        const isPrivateOrNotFound = errMsg.includes('404') || errMsg.includes('Not Found') || errMsg.includes('private') || errMsg.includes('Private repositories');
        const isRateLimit = errMsg.includes('403') || errMsg.includes('429') || errMsg.includes('rate limit');

        let diagnostic = 'Failed to fetch repository from GitHub.';
        let userError = 'Failed to fetch repository from GitHub. Please verify the URL and try again.';
        if (isPrivateOrNotFound) {
          userError = "Private repositories aren't supported yet, or this repository does not exist.";
          diagnostic = "Private repositories aren't supported yet. Please verify the repository is public and exists on GitHub.";
        } else if (isRateLimit) {
          userError = 'GitHub API rate limit exceeded. Please try again shortly.';
          diagnostic = 'GitHub API rate limit reached. Cached repositories load without hitting GitHub; please retry shortly.';
        }

        return {
          success: false,
          error: userError,
          diagnostic,
        };
      }

      const monetizableOutputs = analyzeCodebase({
        repoName: parsed.repo,
        owner: parsed.owner,
        repo: parsed.repo,
        defaultBranch: repoInfo.defaultBranch,
        fileTreeSummary: repoInfo.fileTreeSummary,
        readmeContent: repoInfo.readmeContent,
        manifestContent: repoInfo.manifestContent,
        parsedDependencies: repoInfo.parsedDependencies,
        recentCommits: repoInfo.recentCommits,
      });

      contextMarkdown = sanitizeSecrets(monetizableOutputs.onboarding.claudeMd);
      mermaidArchitecture = sanitizeSecrets(monetizableOutputs.architecture.mermaidGraph);

      const vulnSummary = await auditPackageVulnerabilities(repoInfo.parsedDependencies, repoInfo.ecosystem).catch(() => ({
        totalVulnerabilities: 0,
        criticalCount: 0,
      }));

      const krokiUrls = generateKrokiDiagramUrls(mermaidArchitecture, repoInfo.repo);
      const readinessResult = calculateReadinessScore(
        repoInfo.fileTreeSummary,
        repoInfo.manifestContent,
        repoInfo.readmeContent,
        vulnSummary.totalVulnerabilities,
        repoInfo.licenseSpdx
      );

      const radarChartUrl = generateReadinessRadarChartUrl(
        {
          overallScore: readinessResult.overallScore,
          setupScore: readinessResult.setupClarity.score,
          testScore: readinessResult.testClarity.score,
          archScore: readinessResult.architectureClarity.score,
          safetyScore: readinessResult.boundarySafety.score,
          multiAgentScore: readinessResult.multiAgentCoverage.score,
        },
        repoInfo.repo
      );

      const scrubbedMonetizableOutputs = scrubNestedStrings(monetizableOutputs) as AnalyzedCodebaseOutputs;

      analysisResult = {
        repoUrl: `https://github.com/${repoInfo.owner}/${repoInfo.repo}`,
        owner: repoInfo.owner,
        repo: repoInfo.repo,
        defaultBranch: repoInfo.defaultBranch,
        fileTreeSummary: sanitizeSecrets(repoInfo.fileTreeSummary || ''),
        readmeContent: sanitizeSecrets(repoInfo.readmeContent || ''),
        contextMarkdown,
        mermaidArchitecture,
        analyzedAt: new Date().toISOString(),
        commitSha: repoInfo.recentCommits?.[0]?.sha,
        totalFiles: repoInfo.totalFiles,
        skippedFilesCount: repoInfo.skippedFilesCount,
        sanitizedSecretsCount: repoInfo.sanitizedSecretsCount,
        sanitizedSecretTypes: repoInfo.sanitizedSecretTypes,
        licenseSpdx: repoInfo.licenseSpdx || undefined,
        radarChartUrl,
        krokiDiagramUrls: krokiUrls,
        vulnerabilityCount: vulnSummary.totalVulnerabilities,
        criticalVulnerabilityCount: vulnSummary.criticalCount,
        monetizableOutputs: scrubbedMonetizableOutputs,
        analysisEngine: 'local',
        deepseekEnhanced: false,
      };

      const candidateOutputs: AnalyzedCodebaseOutputs = {
        ...scrubbedMonetizableOutputs,
        defaultBranch: repoInfo.defaultBranch,
        fileTreeSummary: sanitizeSecrets((repoInfo.fileTreeSummary || '').slice(0, 45_000)),
        commitSha: analysisResult.commitSha,
        totalFiles: analysisResult.totalFiles,
        skippedFilesCount: analysisResult.skippedFilesCount,
        sanitizedSecretsCount: analysisResult.sanitizedSecretsCount,
        sanitizedSecretTypes: analysisResult.sanitizedSecretTypes,
        licenseSpdx: analysisResult.licenseSpdx,
        vulnerabilityCount: analysisResult.vulnerabilityCount,
        criticalVulnerabilityCount: analysisResult.criticalVulnerabilityCount,
        analysisEngine: 'local',
        deepseekEnhanced: false,
      };

      const scrubbedOutputs = scrubNestedStrings(candidateOutputs);
      if (!isValidCompletedAnalysisSnapshot(scrubbedOutputs)) {
        return {
          success: false,
          error: 'Generated analysis snapshot could not be validated or exceeds maximum size (2 MB).',
          diagnostic: 'Refused to save an incomplete or oversized workspace snapshot.',
        };
      }
      persistedOutputs = scrubbedOutputs;

      // Best-effort L2 cache write: must never invalidate a successful save
      try {
        const sanitizedForL2 = sanitizeAnalysisResultForL2Cache(analysisResult);
        if (sanitizedForL2.ok) {
          await saveL2CachedAnalysis(repoInfo.owner, repoInfo.repo, sanitizedForL2.value);
        } else {
          console.warn('[createAndAnalyzeProjectAction] Skipped L2 cache write due to sanitization failure:', { reason: sanitizedForL2.reason });
        }
      } catch (l2Err) {
        console.warn('[createAndAnalyzeProjectAction] Non-blocking L2 cache persistence notice:', l2Err);
      }
    }

    const slug = `${parsed.repo}-${crypto.randomUUID().slice(0, 8)}`.toLowerCase();
    const persistedRepoUrl = analysisResult?.repoUrl || canonicalRepoUrl;
    const persistedCanonicalKey = canonicalRepoKeyFromUrl(persistedRepoUrl) || canonicalKey;

    let created: Project;
    try {
      created = await createProject({
        user_id: user.id,
        repo_name: `${parsed.owner}/${parsed.repo}`,
        repo_url: persistedRepoUrl,
        slug,
        status: 'completed',
        analysis_results: persistedOutputs,
        branding_color: payload.brandingColor || '#6366f1',
        audience_tone: 'technical',
      });
    } catch (createErr: unknown) {
      // Only treat genuine typed 409/23505 conflicts as duplicate recovery; arbitrary 503s MUST fail loudly
      if (isDuplicateConflictError(createErr)) {
        const raceWinner = await findExistingUserProject(user.id, persistedCanonicalKey).catch(() => null);
        if (raceWinner && raceWinner.user_id === user.id) {
          return {
            success: true,
            project: stripWebhookSecret(raceWinner),
            deduplicated: true,
            cached: usedL2Cache,
            needsRecovery: !isHealthyCompletedProject(raceWinner),
          };
        }
        return {
          success: false,
          error: 'Could not save workspace due to a duplicate conflict. Please refresh your dashboard and retry.',
          diagnostic: 'Duplicate conflict returned without a verified owned row for this repository.',
        };
      }
      throw createErr;
    }

    // Verify persistence via getProjectById(..., { allowSlugFallback: false }); never clean up on read_error
    const verifyResult = await verifyPersistedCompletedProject(created.id, user.id, persistedCanonicalKey, slug);
    if (verifyResult.status === 'read_error') {
      return {
        success: false,
        error: 'Could not verify whether the workspace was saved due to a temporary database error. Please refresh your dashboard before retrying.',
        diagnostic: 'Post-insert verification encountered a database read error; cleanup skipped to avoid removing a valid row.',
      };
    }
    if (verifyResult.status !== 'verified') {
      return {
        success: false,
        error: 'Project could not be persisted with its completed analysis snapshot. Please retry.',
        diagnostic: 'Post-insert verification failed (row missing, status mismatch, or analysis_results absent).',
      };
    }
    const verified = verifyResult.project;

    // Best-effort doc assets persistence for backwards-compatibility
    try {
      await saveDocAssets(verified.id, contextMarkdown, mermaidArchitecture, user.id);
    } catch (assetErr) {
      console.warn('[createAndAnalyzeProjectAction] Non-blocking doc_assets persistence notice:', assetErr);
    }

    return {
      success: true,
      project: stripWebhookSecret(verified),
      analysis: analysisResult,
      deduplicated: false,
      cached: usedL2Cache,
    };
  } catch (err: unknown) {
    const requestId = createActionRequestId('cap');
    console.error(`[createAndAnalyzeProjectAction] [${requestId}]`, err);
    return {
      success: false,
      error: `Failed to analyze and save repository workspace. (ref: ${requestId})`,
      diagnostic: 'An unexpected error occurred while analyzing and saving the repository. Please retry.',
    };
  }
}

type ReSyncResultCode =
  | 'UNAUTHORIZED'
  | 'INVALID_INPUT'
  | 'RATE_LIMITED'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'READ_ERROR'
  | 'ALREADY_COMPLETED'
  | 'CONFLICT_OR_STALE'
  | 'ANALYSIS_FAILED'
  | 'PERSISTENCE_ERROR';

export async function reSyncProjectAction(
  projectId: string,
  options?: { forceFresh?: boolean }
): Promise<{
  success: boolean;
  project?: Project;
  analysis?: RepositoryAnalysisResult;
  cached?: boolean;
  alreadyCompleted?: boolean;
  needsRecovery?: boolean;
  code?: ReSyncResultCode;
  error?: string;
  diagnostic?: string;
}> {
  const requestId = createActionRequestId('rsy');
  try {
    if (!isValidNonEmptyString(projectId, MAX_ID_CHARS)) {
      return {
        success: false,
        code: 'INVALID_INPUT',
        needsRecovery: false,
        error: 'Invalid project ID.',
      };
    }
    if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) {
      return {
        success: false,
        code: 'INVALID_INPUT',
        needsRecovery: false,
        error: 'Invalid recovery options.',
      };
    }
    // Strict boolean check so truthy non-boolean inputs never bypass healthy-project protection or L2 cache
    const forceFresh = options?.forceFresh === true;

    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user || !user.id) {
      return {
        success: false,
        code: 'UNAUTHORIZED',
        needsRecovery: false,
        error: 'Unauthorized: Please sign in to recover this workspace.',
      };
    }

    if (!await checkActionRateLimit('reSyncProject', user.id, 6, 60_000)) {
      return {
        success: false,
        code: 'RATE_LIMITED',
        needsRecovery: true,
        error: 'Too many recovery requests. Please wait a minute and try again.',
      };
    }

    const cleanProjectId = projectId.trim();
    let existing: Project | null;
    try {
      existing = await getProjectById(cleanProjectId, user.id, { allowSlugFallback: false });
    } catch (readErr) {
      console.warn(`[reSyncProjectAction] [${requestId}] Initial project lookup failed.`, {
        errorName: readErr instanceof Error ? readErr.name : 'unknown_error',
      });
      return {
        success: false,
        code: 'READ_ERROR',
        needsRecovery: true,
        error: 'Database service is temporarily unavailable. Please retry shortly.',
      };
    }

    if (!existing) {
      return {
        success: false,
        code: 'NOT_FOUND',
        needsRecovery: false,
        error: 'Project workspace not found or access denied.',
      };
    }

    if (existing.user_id !== user.id) {
      return {
        success: false,
        code: 'FORBIDDEN',
        needsRecovery: false,
        error: 'Forbidden: You do not have permission to recover this workspace.',
      };
    }

    const wasHealthyCompleted = isHealthyCompletedProject(existing);
    if (wasHealthyCompleted && !forceFresh) {
      return {
        success: false,
        code: 'ALREADY_COMPLETED',
        alreadyCompleted: true,
        needsRecovery: false,
        project: stripWebhookSecret(existing),
        error: 'This workspace is already completed. Use forceFresh: true to run a fresh analysis.',
      };
    }

    const parsed = parseGitHubUrl(existing.repo_url);
    if (!parsed?.owner || !parsed?.repo) {
      return {
        success: false,
        code: 'INVALID_INPUT',
        needsRecovery: true,
        error: 'This workspace has an invalid repository URL and cannot be recovered automatically.',
      };
    }

    const canonicalKey = `${parsed.owner}/${parsed.repo}`.toLowerCase();
    // Double-check exact owner match before any cache read, GitHub fetch, or DB write
    if (existing.user_id !== user.id) {
      return {
        success: false,
        code: 'FORBIDDEN',
        needsRecovery: false,
        error: 'Forbidden: You do not have permission to recover this workspace.',
      };
    }
    let persistedOutputs: AnalyzedCodebaseOutputs | null = null;
    let contextMarkdown = '';
    let mermaidArchitecture = '';
    let analysisResult: RepositoryAnalysisResult | undefined;
    let usedL2Cache = false;

    if (!forceFresh) {
      const l2Raw = await getL2CachedAnalysis(parsed.owner, parsed.repo).catch(() => null);
      const mappedL2 = l2Raw ? mapL2CachedToPersistedOutputs(l2Raw, parsed.owner, parsed.repo) : null;
      if (mappedL2) {
        persistedOutputs = mappedL2.outputs;
        contextMarkdown = mappedL2.contextMarkdown;
        mermaidArchitecture = mappedL2.mermaidArchitecture;
        analysisResult = mappedL2.analysisResult;
        usedL2Cache = true;
      }
    }

    if (!persistedOutputs) {
      const clientIp = await resolveServerIp();
      const fetchRateCheck = await checkAndRecordGitHubFetchLimit(clientIp, user.id, false);
      if (!fetchRateCheck.allowed) {
        return {
          success: false,
          code: 'RATE_LIMITED',
          needsRecovery: !wasHealthyCompleted,
          error: fetchRateCheck.reason || 'Hourly repository analysis limit reached. Please try again later.',
        };
      }

      let repoInfo;
      try {
        repoInfo = await fetchGitHubRepoDetails(parsed.owner, parsed.repo);
      } catch (ghErr: unknown) {
        const errMsg = ghErr instanceof Error ? ghErr.message : '';
        const isPrivateOrNotFound =
          errMsg.includes('404') ||
          errMsg.includes('Not Found') ||
          errMsg.includes('private') ||
          errMsg.includes('Private repositories');
        const isRateLimit = errMsg.includes('403') || errMsg.includes('429') || errMsg.includes('rate limit');

        let userError = 'Failed to fetch repository from GitHub. Please try again shortly.';
        let diagnostic = 'Repository analysis could not be completed during recovery.';
        if (isPrivateOrNotFound) {
          userError = "Private repositories aren't supported yet, or this repository no longer exists.";
          diagnostic = "Verify that the repository is public and still exists on GitHub.";
        } else if (isRateLimit) {
          userError = 'GitHub API rate limit exceeded. Please try again shortly.';
          diagnostic = 'GitHub API rate limit reached; no existing completed snapshot was overwritten.';
        }

        // Only move legacy stuck 'analyzing' rows to 'failed'; never touch healthy completed rows on failed forceFresh
        if (!wasHealthyCompleted && existing.status === 'analyzing') {
          try {
            await updateProjectStatus(existing.id, 'failed', undefined, user.id, { onlyIfIncomplete: true });
          } catch (markErr) {
            console.warn(`[reSyncProjectAction] [${requestId}] Non-blocking failed-status update notice.`, {
              projectIdPrefix: existing.id.slice(0, 12),
              errorName: markErr instanceof Error ? markErr.name : 'unknown_error',
            });
          }
        }

        return {
          success: false,
          code: 'ANALYSIS_FAILED',
          needsRecovery: !wasHealthyCompleted,
          error: userError,
          diagnostic,
        };
      }

      const monetizableOutputs = analyzeCodebase({
        repoName: parsed.repo,
        owner: parsed.owner,
        repo: parsed.repo,
        defaultBranch: repoInfo.defaultBranch,
        fileTreeSummary: repoInfo.fileTreeSummary,
        readmeContent: repoInfo.readmeContent,
        manifestContent: repoInfo.manifestContent,
        parsedDependencies: repoInfo.parsedDependencies,
        recentCommits: repoInfo.recentCommits,
      });

      contextMarkdown = sanitizeSecrets(monetizableOutputs.onboarding.claudeMd);
      mermaidArchitecture = sanitizeSecrets(monetizableOutputs.architecture.mermaidGraph);

      const vulnSummary = await auditPackageVulnerabilities(repoInfo.parsedDependencies, repoInfo.ecosystem).catch(() => ({
        totalVulnerabilities: 0,
        criticalCount: 0,
      }));

      const krokiUrls = generateKrokiDiagramUrls(mermaidArchitecture, repoInfo.repo);
      const readinessResult = calculateReadinessScore(
        repoInfo.fileTreeSummary,
        repoInfo.manifestContent,
        repoInfo.readmeContent,
        vulnSummary.totalVulnerabilities,
        repoInfo.licenseSpdx
      );

      const radarChartUrl = generateReadinessRadarChartUrl(
        {
          overallScore: readinessResult.overallScore,
          setupScore: readinessResult.setupClarity.score,
          testScore: readinessResult.testClarity.score,
          archScore: readinessResult.architectureClarity.score,
          safetyScore: readinessResult.boundarySafety.score,
          multiAgentScore: readinessResult.multiAgentCoverage.score,
        },
        repoInfo.repo
      );

      const scrubbedMonetizableOutputs = scrubNestedStrings(monetizableOutputs) as AnalyzedCodebaseOutputs;

      analysisResult = {
        repoUrl: `https://github.com/${repoInfo.owner}/${repoInfo.repo}`,
        owner: repoInfo.owner,
        repo: repoInfo.repo,
        defaultBranch: repoInfo.defaultBranch,
        fileTreeSummary: sanitizeSecrets(repoInfo.fileTreeSummary || ''),
        readmeContent: sanitizeSecrets(repoInfo.readmeContent || ''),
        contextMarkdown,
        mermaidArchitecture,
        analyzedAt: new Date().toISOString(),
        commitSha: repoInfo.recentCommits?.[0]?.sha,
        totalFiles: repoInfo.totalFiles,
        skippedFilesCount: repoInfo.skippedFilesCount,
        sanitizedSecretsCount: repoInfo.sanitizedSecretsCount,
        sanitizedSecretTypes: repoInfo.sanitizedSecretTypes,
        licenseSpdx: repoInfo.licenseSpdx || undefined,
        radarChartUrl,
        krokiDiagramUrls: krokiUrls,
        vulnerabilityCount: vulnSummary.totalVulnerabilities,
        criticalVulnerabilityCount: vulnSummary.criticalCount,
        monetizableOutputs: scrubbedMonetizableOutputs,
        analysisEngine: 'local',
        deepseekEnhanced: false,
      };

      const candidateOutputs: AnalyzedCodebaseOutputs = {
        ...scrubbedMonetizableOutputs,
        defaultBranch: repoInfo.defaultBranch,
        fileTreeSummary: sanitizeSecrets((repoInfo.fileTreeSummary || '').slice(0, 45_000)),
        commitSha: analysisResult.commitSha,
        totalFiles: analysisResult.totalFiles,
        skippedFilesCount: analysisResult.skippedFilesCount,
        sanitizedSecretsCount: analysisResult.sanitizedSecretsCount,
        sanitizedSecretTypes: analysisResult.sanitizedSecretTypes,
        licenseSpdx: analysisResult.licenseSpdx,
        vulnerabilityCount: analysisResult.vulnerabilityCount,
        criticalVulnerabilityCount: analysisResult.criticalVulnerabilityCount,
        analysisEngine: 'local',
        deepseekEnhanced: false,
      };

      const scrubbedOutputs = scrubNestedStrings(candidateOutputs);
      if (!isValidCompletedAnalysisSnapshot(scrubbedOutputs)) {
        return {
          success: false,
          code: 'ANALYSIS_FAILED',
          needsRecovery: !wasHealthyCompleted,
          error: 'Generated analysis snapshot could not be validated or exceeds maximum size (2 MB).',
        };
      }
      persistedOutputs = scrubbedOutputs;

      try {
        const sanitizedForL2 = sanitizeAnalysisResultForL2Cache(analysisResult);
        if (sanitizedForL2.ok) {
          await saveL2CachedAnalysis(repoInfo.owner, repoInfo.repo, sanitizedForL2.value);
        } else {
          console.warn(`[reSyncProjectAction] [${requestId}] Skipped L2 cache write due to sanitization failure.`, { reason: sanitizedForL2.reason });
        }
      } catch (l2Err) {
        console.warn(`[reSyncProjectAction] [${requestId}] Non-blocking L2 cache persistence notice.`, {
          errorName: l2Err instanceof Error ? l2Err.name : 'unknown_error',
        });
      }
    }

    let updated: Project | null;
    try {
      updated = await updateProjectStatus(
        existing.id,
        'completed',
        persistedOutputs,
        user.id,
        { onlyIfIncomplete: !forceFresh }
      );
    } catch (updateErr) {
      console.warn(`[reSyncProjectAction] [${requestId}] Project update failed.`, {
        projectIdPrefix: existing.id.slice(0, 12),
        errorName: updateErr instanceof Error ? updateErr.name : 'unknown_error',
      });
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        needsRecovery: !wasHealthyCompleted,
        error: 'Database service is temporarily unavailable while saving recovery results. Please retry shortly.',
      };
    }

    if (!updated) {
      if (!forceFresh) {
        let reread: Project | null;
        try {
          reread = await getProjectById(existing.id, user.id, { allowSlugFallback: false });
        } catch (rereadErr) {
          console.warn(`[reSyncProjectAction] [${requestId}] Conflict re-read failed.`, {
            projectIdPrefix: existing.id.slice(0, 12),
            errorName: rereadErr instanceof Error ? rereadErr.name : 'unknown_error',
          });
          return {
            success: false,
            code: 'READ_ERROR',
            needsRecovery: true,
            error: 'Could not confirm recovery status due to a temporary database error. Please refresh before retrying.',
          };
        }
        if (isHealthyCompletedProject(reread)) {
          return {
            success: false,
            code: 'CONFLICT_OR_STALE',
            alreadyCompleted: true,
            needsRecovery: false,
            project: stripWebhookSecret(reread),
            error: 'This workspace was already completed by another request.',
          };
        }
        return {
          success: false,
          code: 'PERSISTENCE_ERROR',
          needsRecovery: true,
          error: 'Could not update this workspace snapshot automatically. Please refresh and retry.',
        };
      }

      return {
        success: false,
        code: 'NOT_FOUND',
        needsRecovery: false,
        error: 'Project workspace not found or access denied.',
      };
    }

    // Non-destructive verification: NEVER deletes the existing project or its linked records
    const verifyResult = await verifyPersistedExistingProject(existing.id, user.id, canonicalKey, existing.slug);
    if (verifyResult.status === 'read_error') {
      return {
        success: false,
        code: 'READ_ERROR',
        needsRecovery: true,
        error: 'Recovery update may have completed, but persistence could not be verified due to a temporary database error. Please refresh before retrying.',
      };
    }
    if (verifyResult.status !== 'verified') {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        needsRecovery: true,
        error: 'Recovery results could not be verified as completed. Please retry.',
      };
    }

    const verified = verifyResult.project;

    // Best-effort doc_assets append only; preserves existing releases, subscribers, and project_memories
    try {
      await saveDocAssets(verified.id, contextMarkdown, mermaidArchitecture, user.id);
    } catch (assetErr) {
      console.warn(`[reSyncProjectAction] [${requestId}] Non-blocking doc_assets persistence notice.`, {
        projectIdPrefix: verified.id.slice(0, 12),
        errorName: assetErr instanceof Error ? assetErr.name : 'unknown_error',
      });
    }

    return {
      success: true,
      project: stripWebhookSecret(verified),
      analysis: analysisResult,
      cached: usedL2Cache,
      alreadyCompleted: false,
      needsRecovery: false,
    };
  } catch (err: unknown) {
    console.error(`[reSyncProjectAction] [${requestId}]`, err instanceof Error ? err.name : 'unknown_error');
    return {
      success: false,
      code: 'PERSISTENCE_ERROR',
      needsRecovery: true,
      error: `Failed to recover workspace. (ref: ${requestId})`,
    };
  }
}

export async function getUserEntitlementsAction(): Promise<{
  success: boolean;
  data?: any;
  error?: string;
}> {
  try {
    const clientIp = await resolveServerIp();
    if (!await checkActionRateLimit('entitlements', clientIp, 60, 60_000)) {
      return { success: false, error: 'Rate limit exceeded.' };
    }
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return { success: true, data: { tier: 'FREE', maxRepos: 1, currentRepoCount: 0, canCreateRepo: true } };
    }
    const entitlements = await getUserEntitlements(user.id);
    return { success: true, data: entitlements };
  } catch (err: unknown) {
    const requestId = createActionRequestId('ent');
    console.error(`[getUserEntitlementsAction] [${requestId}]`, err);
    return { success: false, error: `Failed to load user entitlements. (ref: ${requestId})` };
  }
}


export async function deleteProjectAction(projectId: string): Promise<{ success: boolean; error?: string }> {
  try {
    if (!isValidNonEmptyString(projectId, MAX_ID_CHARS)) {
      return { success: false, error: 'Invalid project ID.' };
    }
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: 'Unauthorized: Please sign in to delete workspaces.' };
    }

    if (!await checkActionRateLimit('deleteProject', user.id, 20, 60_000)) {
      return { success: false, error: 'Too many delete requests. Please wait a moment.' };
    }

    const cleanProjectId = projectId.trim();
    const existingProject = await getProjectById(cleanProjectId, user.id);
    if (!existingProject || existingProject.user_id !== user.id) {
      return { success: false, error: 'Forbidden: You do not have permission to delete this workspace.' };
    }

    const deleted = await deleteProjectDb(cleanProjectId, user.id);
    if (!deleted) {
      return { success: false, error: 'Failed to delete workspace or access denied.' };
    }

    return { success: true };
  } catch (err: unknown) {
    console.error('Error deleting project:', err);
    return { success: false, error: 'Failed to delete workspace.' };
  }
}

export async function publishReleaseAction(payload: {
  projectId: string;
  versionTag: string;
  commitSummary?: string;
  diffSummary?: string;
  audienceTone?: 'technical' | 'marketing';
}): Promise<{ success: boolean; releaseId?: string; error?: string }> {
  try {
    if (!changelogEnabled()) {
      return { success: false, error: 'Changelog features are disabled.' };
    }
    if (!payload || typeof payload !== 'object') {
      return { success: false, error: 'Invalid payload.' };
    }
    if (!isValidNonEmptyString(payload.projectId, MAX_ID_CHARS)) {
      return { success: false, error: 'Invalid project ID.' };
    }
    if (!isValidNonEmptyString(payload.versionTag, 64)) {
      return { success: false, error: 'Version tag is required (max 64 characters).' };
    }
    if (payload.commitSummary !== undefined && (typeof payload.commitSummary !== 'string' || payload.commitSummary.length > 2000)) {
      return { success: false, error: 'Commit summary exceeds 2000 character limit.' };
    }
    if (payload.diffSummary !== undefined && (typeof payload.diffSummary !== 'string' || payload.diffSummary.length > 10_000)) {
      return { success: false, error: 'Diff summary exceeds 10000 character limit.' };
    }

    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: 'Unauthorized: Please sign in to publish releases.' };
    }

    if (!await checkActionRateLimit('publishRelease', user.id, 10, 60_000)) {
      return { success: false, error: 'Too many release publish requests. Please wait a moment.' };
    }

    const project = await getProjectById(payload.projectId.trim(), user.id);
    if (!project) {
      return { success: false, error: 'Project workspace not found.' };
    }

    // Cross-user ownership security boundary: prevent IDOR release publishing & email spam
    if (project.user_id !== user.id) {
      return { success: false, error: 'Forbidden: You do not have permission to publish releases for this project.' };
    }

    const generatedNotes = await generateReleaseNotes(
      project.repo_url,
      payload.versionTag,
      payload.diffSummary || payload.commitSummary || 'Routine features, bug fixes, and performance updates.',
      payload.audienceTone || project.audience_tone || 'technical'
    );

    const release = await addReleaseDb(
      project.id,
      payload.versionTag,
      payload.commitSummary || 'Routine updates',
      generatedNotes
    );

    const subscribers = await getSubscribers(project.id);
    if (subscribers.length > 0) {
      const parsed = parseGitHubUrl(project.repo_url);
      const repoName = parsed ? `${parsed.owner}/${parsed.repo}` : 'Repository';

      const escapeHtmlText = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

      await Promise.allSettled(
        subscribers.map((sub) =>
          sendBroadcastEmail({
            to: [sub.email],
            subject: `🚀 [${repoName}] Release ${payload.versionTag} Published`,
            html: `<div style="font-family: sans-serif; background: #0a0a0a; color: #fff; padding: 24px; border-radius: 12px;">
              <h2 style="color: #06b6d4;">${escapeHtmlText(repoName)} ${escapeHtmlText(payload.versionTag)}</h2>
              <div style="background: #171717; padding: 16px; border-radius: 8px; font-family: monospace; white-space: pre-wrap;">
                ${escapeHtmlText(generatedNotes)}
              </div>
              <p style="margin-top: 16px;"><a href="${APP_ORIGIN}/p/${encodeURIComponent(project.slug)}" style="color: #6366f1;">View Showcase Changelog →</a></p>
            </div>`,
          }).catch((e: unknown) => console.error(`Failed to send email to subscriber [ID: ${sub.id}]:`, e))
        )
      );
    }

    return { success: true, releaseId: release.id };
  } catch (err: unknown) {
    console.error('Error publishing release:', err);
    return { success: false, error: 'Failed to publish release notes.' };
  }
}

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export async function addSubscriberAction(
  projectId: string,
  email: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!changelogEnabled()) {
      return { success: false, error: 'Subscriptions are currently disabled.' };
    }
    if (!isValidNonEmptyString(projectId, MAX_ID_CHARS)) {
      return { success: false, error: 'Invalid project ID.' };
    }
    const cleanProjectId = projectId.trim();
    const cleanEmail = (typeof email === 'string' ? email : '').trim().toLowerCase();
    if (!cleanEmail || cleanEmail.length > 254 || !EMAIL_REGEX.test(cleanEmail)) {
      return { success: false, error: 'Please enter a valid email address.' };
    }

    const clientIp = await resolveServerIp();
    if (!await checkActionRateLimit('addSubscriberIp', clientIp, 10, 60_000)) {
      return { success: false, error: 'Too many subscription requests. Please try again in a moment.' };
    }

    const project = await getProjectById(cleanProjectId);
    if (!project) {
      return { success: false, error: 'Target workspace not found.' };
    }

    if (!await checkActionRateLimit('addSubscriberProj', cleanProjectId, 5, 60_000)) {
      return { success: false, error: 'Too many subscription requests. Please try again in a moment.' };
    }

    const added = await addSubscriberDb(cleanProjectId, cleanEmail);
    if (!added) {
      return { success: false, error: 'Unable to subscribe right now. Please try again later.' };
    }
    return { success: true };
  } catch (err: unknown) {
    console.error('Error adding subscriber:', err);
    return { success: false, error: 'Failed to subscribe.' };
  }
}

export const subscribeEmailAction = addSubscriberAction;

const VALID_MEMORY_CATEGORIES = new Set<MemoryCategory>(['architecture', 'bug_fix', 'convention', 'env_config']);

export async function getProjectMemoriesAction(
  repoKey?: string
): Promise<{ success: boolean; data?: ProjectMemory[]; error?: string }> {
  try {
    if (repoKey !== undefined && (typeof repoKey !== 'string' || repoKey.length > 150)) {
      return { success: false, error: 'Invalid repository key.' };
    }
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { success: false, error: 'Unauthorized' };
    if (!await checkActionRateLimit('getMemories', user.id, 60, 60_000)) {
      return { success: false, error: 'Rate limit exceeded.' };
    }
    const memories = await getProjectMemoriesDb(user.id, repoKey);
    return { success: true, data: memories };
  } catch (err: unknown) {
    console.error('Error loading project memories:', err);
    return { success: false, error: 'Failed to load project memories.' };
  }
}

export async function addProjectMemoryAction(payload: {
  repoKey: string;
  topic: string;
  category: MemoryCategory;
  content: string;
  commitSha?: string;
  sourceAgent?: string;
}): Promise<{ success: boolean; data?: ProjectMemory; error?: string }> {
  try {
    if (!payload || typeof payload !== 'object') {
      return { success: false, error: 'Invalid payload.' };
    }
    if (!isValidNonEmptyString(payload.repoKey, 150)) {
      return { success: false, error: 'Valid repository identifier (owner/repo) is required.' };
    }
    if (!isValidNonEmptyString(payload.topic, 160)) {
      return { success: false, error: 'Memory topic is required (max 160 characters).' };
    }
    if (!VALID_MEMORY_CATEGORIES.has(payload.category)) {
      return { success: false, error: 'Invalid memory category.' };
    }
    if (!isValidNonEmptyString(payload.content, 4000)) {
      return { success: false, error: 'Memory details are required (max 4000 characters).' };
    }
    if (payload.commitSha !== undefined && (typeof payload.commitSha !== 'string' || payload.commitSha.length > 64)) {
      return { success: false, error: 'Invalid commit SHA.' };
    }

    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return { success: false, error: 'Unauthorized: Sign in to save project memories.' };
    }
    if (!await checkActionRateLimit('addMemory', user.id, 30, 60_000)) {
      return { success: false, error: 'Too many memory write requests. Please wait a moment.' };
    }

    const parsedRepoKey = parseGitHubUrl(`https://github.com/${payload.repoKey.trim().replace(/^\/+|\/+$/g, '')}`);
    if (!parsedRepoKey?.owner || !parsedRepoKey?.repo) {
      return { success: false, error: 'repoKey must be in valid "owner/repo" format.' };
    }

    // Scrub potential credentials before persisting to cloud memory
    const safeTopic = sanitizeSecrets(payload.topic.trim());
    const safeContent = sanitizeSecrets(payload.content.trim());
    const safeCommitSha = payload.commitSha?.trim() ? sanitizeSecrets(payload.commitSha.trim()) : undefined;
    const safeSourceAgent = typeof payload.sourceAgent === 'string' && payload.sourceAgent.trim()
      ? sanitizeSecrets(payload.sourceAgent.trim().slice(0, 64))
      : 'dashboard';

    const memory = await addProjectMemoryDb(user.id, {
      repo_key: `${parsedRepoKey.owner}/${parsedRepoKey.repo}`.toLowerCase(),
      topic: safeTopic,
      category: payload.category,
      content: safeContent,
      commit_sha: safeCommitSha,
      source_agent: safeSourceAgent,
    });

    return { success: true, data: memory };
  } catch (err: unknown) {
    console.error('Error saving project memory:', err);
    return { success: false, error: 'Failed to save project memory.' };
  }
}

export async function deleteProjectMemoryAction(
  memoryId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!isValidNonEmptyString(memoryId, MAX_ID_CHARS)) {
      return { success: false, error: 'Invalid memory ID.' };
    }
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { success: false, error: 'Unauthorized' };
    if (!await checkActionRateLimit('deleteMemory', user.id, 30, 60_000)) {
      return { success: false, error: 'Rate limit exceeded.' };
    }
    const deleted = await deleteProjectMemoryDb(user.id, memoryId.trim());
    if (!deleted) return { success: false, error: 'Memory not found or access denied.' };
    return { success: true };
  } catch (err: unknown) {
    console.error('Error deleting project memory:', err);
    return { success: false, error: 'Failed to delete project memory.' };
  }
}

// ---------------------------------------------------------------------------
// Personal Remote MCP Access Tokens
// ---------------------------------------------------------------------------

export async function listMcpTokensAction(): Promise<{
  success: boolean;
  data?: McpAccessToken[];
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { success: false, error: 'Unauthorized' };
    if (!await checkActionRateLimit('listMcpTokens', user.id, 60, 60_000)) {
      return { success: false, error: 'Rate limit exceeded.' };
    }
    const tokens = await listMcpTokensDb(user.id);
    return { success: true, data: tokens };
  } catch (err: unknown) {
    console.error('Error listing MCP tokens:', err);
    return { success: false, error: 'Failed to load MCP access tokens.' };
  }
}

export async function createMcpTokenAction(
  label?: string
): Promise<{
  success: boolean;
  token?: McpAccessToken;
  rawToken?: string;
  error?: string;
}> {
  try {
    if (label !== undefined && (typeof label !== 'string' || label.length > 64)) {
      return { success: false, error: 'Token label must be 64 characters or fewer.' };
    }
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { success: false, error: 'Unauthorized' };
    if (!await checkActionRateLimit('createMcpToken', user.id, 10, 60_000)) {
      return { success: false, error: 'Rate limit exceeded. Please wait before creating another token.' };
    }
    const { token, rawToken } = await createMcpTokenDb(user.id, label || 'Default MCP Token');
    return { success: true, token, rawToken };
  } catch (err: any) {
    const message = typeof err?.message === 'string' && err.message.includes('Maximum of 5')
      ? err.message
      : 'Failed to create MCP access token.';
    return { success: false, error: message };
  }
}

export async function revokeMcpTokenAction(
  tokenId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!isValidNonEmptyString(tokenId, MAX_ID_CHARS)) {
      return { success: false, error: 'Invalid token ID.' };
    }
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { success: false, error: 'Unauthorized' };
    if (!await checkActionRateLimit('revokeMcpToken', user.id, 20, 60_000)) {
      return { success: false, error: 'Rate limit exceeded.' };
    }
    const revoked = await revokeMcpTokenDb(user.id, tokenId.trim());
    if (!revoked) return { success: false, error: 'Token not found or access denied.' };
    return { success: true };
  } catch (err: unknown) {
    console.error('Error revoking MCP token:', err);
    return { success: false, error: 'Failed to revoke MCP access token.' };
  }
}
