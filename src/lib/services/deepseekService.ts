import crypto from 'crypto';
import type { Redis } from '@upstash/redis';
import { getUpstashRedis } from '../redis';
import { DeepSeekAnalysisOptions, DeepSeekAnalysisResult, SubscriptionTier } from '../types';
import { getCachedData, setCachedData } from '../cacheStore';
import { CodebaseAnalysisInput, detectFramework } from '../analyzer/engine';
import { sanitizeSecrets } from '../sanitizer/engine';
import { APP_HOST } from '../config';
import { isAuthorizedFounderTestUser } from '../env';

/**
 * -------------------------------------------------------------------------
 * DeepSeek Pricing & Budget Constants
 * -------------------------------------------------------------------------
 * DeepSeek V4 Flash (`deepseek-flash`) conservative peak rates (USD / 1M tokens):
 * - Input (Cache Miss): $0.30 per 1,000,000 tokens
 * - Input (Cache Hit):  $0.006 per 1,000,000 tokens
 * - Output:             $1.20 per 1,000,000 tokens
 * Off-peak rates are 50% lower; peak rates are used conservatively to avoid
 * under-accounting across Chinese public holiday ambiguity.
 */
export const DEEPSEEK_MODEL = 'deepseek-flash';
export const MAX_INPUT_TOKENS = 4000;
export const MAX_INPUT_CHARS = 14000; // ~3.5 chars/token safety ceiling
export const MAX_COMPLETION_TOKENS = 1200;
export const DEFAULT_DAILY_BUDGET_USD = 10.0;
export const GUEST_DAILY_FREE_LIMIT = 2;
export const PRO_HOURLY_RATE_LIMIT = 5; // Max 5 requests per minute
export const PRO_MONTHLY_QUOTA = 100; // Max 100 repo analyses per month

/**
 * Static system prompt prefix designed to trigger DeepSeek's 64-token
 * boundary Native Prompt Caching, cutting input token pricing by up to 90%.
 */
export const STATIC_SYSTEM_PROMPT_PREFIX = `You are GitContextGen's High-Precision Repository Intelligence Engine.
You specialize in analyzing condensed AST signatures, manifests, route trees, and exported symbols to generate enterprise-grade architecture dossiers, developer onboarding manuals (CLAUDE.md), and strict AI coding agent instructions (.cursorrules).

Core Operating Invariants:
1. Ground all instructions strictly in the provided manifest dependencies, directory structures, and code signatures.
2. Formulate explicit, executable terminal commands for installation, testing, linting, and build verification.
3. Identify architectural boundaries, design systems, and data flow paradigms.
4. Output must be production-ready Markdown with clear headings and zero hallucinated dependencies.
5. Emphasize security safeguards, input sanitization, and secret prevention.`;

// In-Memory Multi-Tier Fallback Storage (when Upstash Redis is not active or for local dev/testing)
interface LocalStoreState {
  guestCounts: Map<string, number>;
  githubFetchCounts: Map<string, { count: number; timestamp: number }>;
  userMinuteCounts: Map<string, { count: number; timestamp: number }>;
  userMonthlyCounts: Map<string, number>;
  dailySpendingUsd: Map<string, number>;
  circuitBreakerTripped: boolean;
  circuitBreakerTrippedAt?: number;
  circuitBreakerReason?: string;
  consecutiveErrors: number;
}

const CIRCUIT_BREAKER_COOLDOWN_MS = 5 * 60 * 1000;
const USER_GITHUB_HOURLY_FETCH_LIMIT = 40;
const MAX_LOCAL_STATE_ENTRIES = 2000;

function trimMapSize<K, V>(map: Map<K, V>): void {
  if (map.size <= MAX_LOCAL_STATE_ENTRIES) return;
  const excess = map.size - MAX_LOCAL_STATE_ENTRIES;
  const iter = map.keys();
  for (let i = 0; i < excess; i++) {
    const key = iter.next().value;
    if (key !== undefined) map.delete(key);
  }
}

const localState: LocalStoreState = {
  guestCounts: new Map(),
  githubFetchCounts: new Map(),
  userMinuteCounts: new Map(),
  userMonthlyCounts: new Map(),
  dailySpendingUsd: new Map(),
  circuitBreakerTripped: false,
  consecutiveErrors: 0,
};

function getRedis(): Redis | null {
  return getUpstashRedis();
}

function getUtcDateKey(): string {
  const d = new Date();
  return d.toISOString().split('T')[0]; // YYYY-MM-DD
}

function getUtcMonthKey(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Tier 1: Deterministic Pre-Filtering & AST Token Reduction
 * Extracts lightweight structural manifests without passing raw source code.
 */
export function buildCondensedAstContext(input: CodebaseAnalysisInput): string {
  const { framework, details } = detectFramework(input);

  // Filter and extract top manifest dependencies
  const rawDeps = input.parsedDependencies || {};
  const depKeys = Object.keys(rawDeps).slice(0, 40);
  const depSummary = depKeys.map(k => `${k}: ${rawDeps[k]}`).join(', ');

  // Filter file tree to key entry points and routes only
  const fileLines = (input.fileTreeSummary || '').split('\n').filter(Boolean);
  const structuralFiles = fileLines
    .filter(line => {
      const lower = line.toLowerCase();
      return (
        lower.includes('package.json') ||
        lower.includes('next.config') ||
        lower.includes('tsconfig') ||
        lower.includes('tailwind.config') ||
        lower.includes('app/') ||
        lower.includes('pages/') ||
        lower.includes('src/') ||
        lower.includes('api/') ||
        lower.includes('wp-config') ||
        lower.includes('artisan') ||
        lower.includes('composer.json') ||
        lower.includes('cargo.toml') ||
        lower.includes('go.mod') ||
        lower.includes('main.') ||
        lower.includes('index.')
      );
    })
    .slice(0, 50)
    .join('\n');

  // Recent commit messages
  const recentCommitsSummary = (input.recentCommits || [])
    .slice(0, 5)
    .map(c => `- [${c.sha || 'commit'}] ${c.message}`)
    .join('\n');

  // Build condensed, structured AST manifest
  let condensed = `### Repository Structural AST Dossier
- **Repository**: ${input.owner || 'unknown'}/${input.repoName}
- **Primary Framework**: ${framework}
- **Router Pattern**: ${details.hasAppRouter ? 'App Router' : details.hasPagesRouter ? 'Pages Router' : 'Standard'}
- **Styling Architecture**: ${details.styling}
- **Default Branch**: ${input.defaultBranch || 'main'}

#### Key Dependencies Manifest (${depKeys.length}):
${depSummary || 'None specified'}

#### Core Architecture & Entry Points:
${structuralFiles || fileLines.slice(0, 20).join('\n')}

#### Recent Commit History:
${recentCommitsSummary || 'No recent commits available'}
`;

  // Hard input token safety ceiling: truncate if exceeds character limit
  if (condensed.length > MAX_INPUT_CHARS) {
    condensed =
      condensed.slice(0, MAX_INPUT_CHARS) +
      '\n\n[... Truncated to comply with 4,000 token input guardrail ...]';
  }

  return condensed;
}

/**
 * Tier 2: SHA-256 Commit Hash & L2 Cache Gatekeeping
 */
export const MAX_DEEPSEEK_CACHE_BYTES = 256 * 1024; // 256 KB UTF-8 conservative cap for cached LLM results

const UTF8_ENCODER = new TextEncoder();
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export type DeepSeekSanitizationFailureReason =
  | 'non_plain_object'
  | 'dangerous_key'
  | 'invalid_content'
  | 'invalid_engine'
  | 'invalid_cached_flag'
  | 'invalid_tokens_used'
  | 'invalid_cost'
  | 'invalid_reason'
  | 'payload_too_large'
  | 'unserializable';

export type DeepSeekCacheSanitizationResult =
  | { ok: true; value: DeepSeekAnalysisResult }
  | { ok: false; reason: DeepSeekSanitizationFailureReason };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasDangerousOwnKey(obj: Record<string, unknown>): boolean {
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (DANGEROUS_KEYS.has(key)) return true;
  }
  return false;
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Pure, non-mutating validator and secret sanitizer for DeepSeek cache entries.
 * Reuses root sanitizeSecrets() directly (no kroki/pako or circular imports).
 * Enforces plain-object structure, allowlisted keys, string content, supported
 * engines, finite numeric metrics, and a conservative 256 KB UTF-8 byte cap.
 */
export function sanitizeDeepSeekCacheEntry(input: unknown): DeepSeekCacheSanitizationResult {
  try {
    if (!isPlainObject(input)) {
      return { ok: false, reason: 'non_plain_object' };
    }
    if (Object.getOwnPropertySymbols(input).length > 0 || hasDangerousOwnKey(input)) {
      return { ok: false, reason: 'dangerous_key' };
    }

    const rawContent = input.content;
    if (typeof rawContent !== 'string') {
      return { ok: false, reason: 'invalid_content' };
    }
    // O(1) UTF-16 length guard + UTF-8 byte ceiling before regex sanitization (prevents allocation & ReDoS spikes)
    if (
      rawContent.length > MAX_DEEPSEEK_CACHE_BYTES ||
      UTF8_ENCODER.encode(rawContent).length > MAX_DEEPSEEK_CACHE_BYTES
    ) {
      return { ok: false, reason: 'payload_too_large' };
    }

    const rawEngine = input.engine;
    if (rawEngine !== 'deepseek' && rawEngine !== 'local') {
      return { ok: false, reason: 'invalid_engine' };
    }

    let cachedFlag = false;
    if (Object.prototype.hasOwnProperty.call(input, 'cached')) {
      const rawCached = input.cached;
      if (rawCached !== undefined) {
        if (typeof rawCached !== 'boolean') {
          return { ok: false, reason: 'invalid_cached_flag' };
        }
        cachedFlag = rawCached;
      }
    }

    const sanitized: DeepSeekAnalysisResult = {
      content: sanitizeSecrets(rawContent),
      engine: rawEngine,
      cached: cachedFlag,
    };

    if (Object.prototype.hasOwnProperty.call(input, 'tokensUsed')) {
      const rawTokens = input.tokensUsed;
      if (rawTokens !== undefined) {
        if (!isPlainObject(rawTokens)) {
          return { ok: false, reason: 'invalid_tokens_used' };
        }
        if (Object.getOwnPropertySymbols(rawTokens).length > 0 || hasDangerousOwnKey(rawTokens)) {
          return { ok: false, reason: 'dangerous_key' };
        }
        const promptTokens = rawTokens.promptTokens;
        const completionTokens = rawTokens.completionTokens;
        const totalTokens = rawTokens.totalTokens;
        if (
          !isNonNegativeFiniteNumber(promptTokens) ||
          !isNonNegativeFiniteNumber(completionTokens) ||
          !isNonNegativeFiniteNumber(totalTokens)
        ) {
          return { ok: false, reason: 'invalid_tokens_used' };
        }
        sanitized.tokensUsed = { promptTokens, completionTokens, totalTokens };
      }
    }

    if (Object.prototype.hasOwnProperty.call(input, 'costUsd')) {
      const rawCostUsd = input.costUsd;
      if (rawCostUsd !== undefined) {
        if (!isNonNegativeFiniteNumber(rawCostUsd)) {
          return { ok: false, reason: 'invalid_cost' };
        }
        sanitized.costUsd = rawCostUsd;
      }
    }

    if (Object.prototype.hasOwnProperty.call(input, 'reason')) {
      const rawReason = input.reason;
      if (rawReason !== undefined) {
        if (typeof rawReason !== 'string') {
          return { ok: false, reason: 'invalid_reason' };
        }
        if (
          rawReason.length > MAX_DEEPSEEK_CACHE_BYTES ||
          UTF8_ENCODER.encode(rawReason).length > MAX_DEEPSEEK_CACHE_BYTES
        ) {
          return { ok: false, reason: 'payload_too_large' };
        }
        sanitized.reason = sanitizeSecrets(rawReason);
      }
    }

    // Re-check final serialized UTF-8 byte length after redaction expansion
    const serialized = JSON.stringify(sanitized);
    if (typeof serialized !== 'string') {
      return { ok: false, reason: 'unserializable' };
    }
    if (UTF8_ENCODER.encode(serialized).length > MAX_DEEPSEEK_CACHE_BYTES) {
      return { ok: false, reason: 'payload_too_large' };
    }

    return { ok: true, value: sanitized };
  } catch {
    return { ok: false, reason: 'unserializable' };
  }
}

export function computeCommitCacheKey(repoOwner: string, repoName: string, commitSha: string): string {
  const rawKey = `${repoOwner.toLowerCase()}/${repoName.toLowerCase()}@${commitSha.trim().toLowerCase()}`;
  const sha256 = crypto.createHash('sha256').update(rawKey).digest('hex');
  return `deepseek:cache:${sha256}`;
}

export async function getCachedLlmOutput(
  repoOwner: string,
  repoName: string,
  commitSha: string
): Promise<DeepSeekAnalysisResult | null> {
  let cacheKey: string;
  try {
    cacheKey = computeCommitCacheKey(repoOwner, repoName, commitSha);
  } catch {
    console.warn('[DeepSeek Cache] Skipped cache read due to invalid cache key input.');
    return null;
  }
  const redis = getRedis();

  if (redis) {
    try {
      const cached = await redis.get<unknown>(cacheKey);
      if (cached !== null && cached !== undefined) {
        const validated = sanitizeDeepSeekCacheEntry(cached);
        if (validated.ok) {
          return { ...validated.value, cached: true };
        }
        console.warn('[DeepSeek Cache] Rejected invalid cached entry:', {
          backend: 'redis',
          reason: validated.reason,
        });
      }
    } catch {
      // Fallback to local cache store
    }
  }

  const localCached = getCachedData<unknown>(cacheKey);
  if (localCached !== null && localCached !== undefined) {
    const validated = sanitizeDeepSeekCacheEntry(localCached);
    if (validated.ok) {
      return { ...validated.value, cached: true };
    }
    console.warn('[DeepSeek Cache] Rejected invalid cached entry:', {
      backend: 'local',
      reason: validated.reason,
    });
  }

  return null;
}

export async function cacheLlmOutput(
  repoOwner: string,
  repoName: string,
  commitSha: string,
  result: DeepSeekAnalysisResult
): Promise<void> {
  const sanitized = sanitizeDeepSeekCacheEntry(result);
  if (!sanitized.ok) {
    console.warn('[DeepSeek Cache] Skipped cache write due to validation failure:', {
      reason: sanitized.reason,
    });
    return;
  }

  let cacheKey: string;
  try {
    cacheKey = computeCommitCacheKey(repoOwner, repoName, commitSha);
  } catch {
    console.warn('[DeepSeek Cache] Skipped cache write due to invalid cache key input.');
    return;
  }
  const redis = getRedis();

  if (redis) {
    try {
      // 24-hour cache TTL
      await redis.set(cacheKey, sanitized.value, { ex: 86400 });
      return;
    } catch {
      // Non-fatal fallback
    }
  }

  try {
    setCachedData(cacheKey, sanitized.value);
  } catch {
    // Non-fatal fallback
  }
}

/**
 * Tier 3: Rate Limiting & User Tier Quotas
 */
export async function checkUsageLimits(
  userId: string | undefined,
  userIp: string,
  userTier?: SubscriptionTier | string
): Promise<{ canUseLlm: boolean; reason?: string }> {
  // 1. Check Circuit Breaker & Daily Budget First
  const circuitBreaker = getDeepSeekCircuitBreakerState();
  if (circuitBreaker.isTripped) {
    return { canUseLlm: false, reason: circuitBreaker.reason || 'Circuit breaker active' };
  }

  void userIp;
  void userTier;
  const redis = getRedis();

  // A. Fail-Closed Founder Allowlist Gate (anonymous guest LLM access disabled)
  if (!userId || !isAuthorizedFounderTestUser(userId)) {
    return {
      canUseLlm: false,
      reason: 'Founder-only AI access restricted; anonymous guest AI access is disabled.',
    };
  }

  // B. Authorized Founder / Per-User Rate & Monthly Quota Limits
  const minuteWindow = Math.floor(Date.now() / 60000);
  const rateLimitKey = `deepseek:ratelimit:user:${userId}:min:${minuteWindow}`;
  const monthKey = getUtcMonthKey();
  const monthlyQuotaKey = `deepseek:usage:user:${userId}:month:${monthKey}`;

  if (redis) {
    try {
      const minCount = (await redis.get<number>(rateLimitKey)) || 0;
      if (minCount >= PRO_HOURLY_RATE_LIMIT) {
        return {
          canUseLlm: false,
          reason: `Rate limit exceeded (max ${PRO_HOURLY_RATE_LIMIT} req/min). Please try again shortly.`,
        };
      }

      const monthlyCount = (await redis.get<number>(monthlyQuotaKey)) || 0;
      if (monthlyCount >= PRO_MONTHLY_QUOTA) {
        return {
          canUseLlm: false,
          reason: `Monthly quota of ${PRO_MONTHLY_QUOTA} repo analyses reached.`,
        };
      }
    } catch {
      // Fallback to local memory check
    }
  }

  const userMin = localState.userMinuteCounts.get(userId);
  const now = Date.now();
  if (userMin && now - userMin.timestamp < 60000 && userMin.count >= PRO_HOURLY_RATE_LIMIT) {
    return {
      canUseLlm: false,
      reason: `Rate limit exceeded (max ${PRO_HOURLY_RATE_LIMIT} req/min).`,
    };
  }

  const monthlyUsed = localState.userMonthlyCounts.get(`${userId}:${monthKey}`) || 0;
  if (monthlyUsed >= PRO_MONTHLY_QUOTA) {
    return {
      canUseLlm: false,
      reason: `Monthly quota of ${PRO_MONTHLY_QUOTA} repo analyses reached.`,
    };
  }

  return { canUseLlm: true };
}

/**
 * Increments usage counters after a successful LLM invocation.
 */
export async function incrementUsageCounter(
  userId: string | undefined,
  userIp: string,
  userTier?: SubscriptionTier | string
): Promise<void> {
  const dateKey = getUtcDateKey();
  const redis = getRedis();

  void userTier;
  if (!userId) {
    const guestKey = `deepseek:ratelimit:ip:${userIp}:${dateKey}`;
    if (redis) {
      try {
        const count = await redis.incr(guestKey);
        if (count === 1) await redis.expire(guestKey, 86400); // 24h
      } catch {}
    }
    const cur = localState.guestCounts.get(guestKey) || 0;
    localState.guestCounts.set(guestKey, cur + 1);
    trimMapSize(localState.guestCounts);
  } else {
    const minuteWindow = Math.floor(Date.now() / 60000);
    const rateLimitKey = `deepseek:ratelimit:user:${userId}:min:${minuteWindow}`;
    const monthKey = getUtcMonthKey();
    const monthlyQuotaKey = `deepseek:usage:user:${userId}:month:${monthKey}`;

    if (redis) {
      try {
        const minCount = await redis.incr(rateLimitKey);
        if (minCount === 1) await redis.expire(rateLimitKey, 120);
        const moCount = await redis.incr(monthlyQuotaKey);
        if (moCount === 1) await redis.expire(monthlyQuotaKey, 86400 * 32);
      } catch {}
    }

    const curMin = localState.userMinuteCounts.get(userId);
    const now = Date.now();
    if (!curMin || now - curMin.timestamp >= 60000) {
      localState.userMinuteCounts.set(userId, { count: 1, timestamp: now });
    } else {
      curMin.count++;
    }
    trimMapSize(localState.userMinuteCounts);

    const curMonth = localState.userMonthlyCounts.get(`${userId}:${monthKey}`) || 0;
    localState.userMonthlyCounts.set(`${userId}:${monthKey}`, curMonth + 1);
    trimMapSize(localState.userMonthlyCounts);
  }
}

const GUEST_GITHUB_HOURLY_FETCH_LIMIT = 15;

/**
 * Pre-fetch Anti-DoS Rate Limiter protecting server GITHUB_TOKEN (5,000 req/hr limit)
 * against exhaustion floods on cache misses (both guest and signed-in users).
 */
export async function checkAndRecordGitHubFetchLimit(
  userIp: string,
  userId?: string,
  hasUserToken?: boolean
): Promise<{ allowed: boolean; reason?: string }> {
  if (hasUserToken) {
    return { allowed: true };
  }

  const isSignedIn = Boolean(userId);
  const limit = isSignedIn ? USER_GITHUB_HOURLY_FETCH_LIMIT : GUEST_GITHUB_HOURLY_FETCH_LIMIT;
  const hourWindow = Math.floor(Date.now() / 3_600_000);
  const fetchKey = isSignedIn
    ? `github:fetchlimit:user:${userId}:${hourWindow}`
    : `github:fetchlimit:ip:${userIp}:${hourWindow}`;
  const redis = getRedis();

  if (redis) {
    try {
      const current = await redis.incr(fetchKey);
      if (current === 1) {
        await redis.expire(fetchKey, 3600);
      }
      if (current > limit) {
        return {
          allowed: false,
          reason: isSignedIn
            ? `Hourly repository analysis limit reached (${limit}/hr). Cached repositories load immediately.`
            : `Hourly guest analysis limit reached (${limit}/hr). Sign in with GitHub for higher limits.`,
        };
      }
      return { allowed: true };
    } catch {
      // Fallback to in-memory limiter
    }
  }

  const now = Date.now();
  const entry = localState.githubFetchCounts.get(fetchKey);
  if (!entry || now - entry.timestamp >= 3_600_000) {
    localState.githubFetchCounts.set(fetchKey, { count: 1, timestamp: now });
    trimMapSize(localState.githubFetchCounts);
    return { allowed: true };
  }

  if (entry.count >= limit) {
    return {
      allowed: false,
      reason: isSignedIn
        ? `Hourly repository analysis limit reached (${limit}/hr). Cached repositories load immediately.`
        : `Hourly guest analysis limit reached (${limit}/hr). Sign in with GitHub for higher limits.`,
    };
  }

  entry.count++;
  return { allowed: true };
}

/**
 * Cloudflare Turnstile token validation helper
 */
export async function verifyTurnstileToken(
  token?: string,
  ip?: string
): Promise<{ valid: boolean; reason?: string }> {
  const secretKey = process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
  if (!secretKey) {
    // If not configured, bypass gracefully
    return { valid: true };
  }

  if (!token) {
    return { valid: false, reason: 'Missing Cloudflare Turnstile verification token' };
  }

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        secret: secretKey,
        response: token,
        ...(ip ? { remoteip: ip } : {}),
      }),
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return { valid: false, reason: 'Turnstile verification service error' };
    }

    const outcome = await res.json();
    if (outcome?.success) {
      if (process.env.NODE_ENV === 'production' && outcome.hostname && outcome.hostname !== APP_HOST) {
        return { valid: false, reason: 'Turnstile hostname mismatch' };
      }
      return { valid: true };
    }
    return { valid: false, reason: 'Turnstile verification failed' };
  } catch {
    // Fail soft to local engine
    return { valid: false, reason: 'Turnstile network check error' };
  }
}

/**
 * Tier 4 & 5: Token Cost Tracking, Daily Budget & Circuit Breaker
 */
function clampNonNegativeTokenCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return value;
}

type DeepSeekFallbackCategory =
  | 'turnstile_rejected'
  | 'http_error'
  | 'empty_completion'
  | 'validation_failed'
  | 'timeout'
  | 'network_error';

function logFallbackDiagnostic(category: DeepSeekFallbackCategory, httpStatus?: number): void {
  const entry: { category: DeepSeekFallbackCategory; httpStatus?: number } = { category };
  if (typeof httpStatus === 'number' && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599) {
    entry.httpStatus = httpStatus;
  }
  console.warn('[DeepSeek Fallback]', entry);
}

export function calculateDeepSeekCost(
  promptTokens: number,
  completionTokens: number,
  cacheHitTokens: number = 0
): number {
  const safePromptTokens = clampNonNegativeTokenCount(promptTokens);
  // DeepSeek completion_tokens already includes reasoning_tokens; do not double-count.
  const safeCompletionTokens = clampNonNegativeTokenCount(completionTokens);
  const safeCacheHitTokens = Math.min(safePromptTokens, clampNonNegativeTokenCount(cacheHitTokens));
  const uncachedPromptTokens = Math.max(0, safePromptTokens - safeCacheHitTokens);
  const promptCost = (uncachedPromptTokens * 0.30 + safeCacheHitTokens * 0.006) / 1_000_000;
  const completionCost = (safeCompletionTokens * 1.20) / 1_000_000;
  return Number((promptCost + completionCost).toFixed(6));
}

export function getDailyBudgetLimit(): number {
  const envLimit = parseFloat(process.env.DEEPSEEK_DAILY_BUDGET_LIMIT_USD || '');
  return isNaN(envLimit) ? DEFAULT_DAILY_BUDGET_USD : envLimit;
}

export function getDeepSeekCircuitBreakerState(): {
  isTripped: boolean;
  dailySpendingUsd: number;
  dailyBudgetUsd: number;
  reason?: string;
} {
  const dateKey = getUtcDateKey();
  const spending = localState.dailySpendingUsd.get(dateKey) || 0;
  const budget = getDailyBudgetLimit();

  if (spending >= budget) {
    return {
      isTripped: true,
      dailySpendingUsd: spending,
      dailyBudgetUsd: budget,
      reason: `Daily DeepSeek budget limit ($${budget.toFixed(2)}) reached ($${spending.toFixed(4)} spent)`,
    };
  }

  if (localState.circuitBreakerTripped) {
    const trippedAt = localState.circuitBreakerTrippedAt || 0;
    if (trippedAt > 0 && Date.now() - trippedAt >= CIRCUIT_BREAKER_COOLDOWN_MS) {
      localState.circuitBreakerTripped = false;
      localState.circuitBreakerTrippedAt = undefined;
      localState.circuitBreakerReason = undefined;
      localState.consecutiveErrors = 0;
    } else {
      return {
        isTripped: true,
        dailySpendingUsd: spending,
        dailyBudgetUsd: budget,
        reason: localState.circuitBreakerReason || 'Circuit breaker active due to consecutive failures',
      };
    }
  }

  return {
    isTripped: false,
    dailySpendingUsd: spending,
    dailyBudgetUsd: budget,
  };
}

export function resetDeepSeekCircuitBreaker(): void {
  localState.circuitBreakerTripped = false;
  localState.circuitBreakerTrippedAt = undefined;
  localState.circuitBreakerReason = undefined;
  localState.consecutiveErrors = 0;
  const dateKey = getUtcDateKey();
  localState.dailySpendingUsd.set(dateKey, 0);
  localState.guestCounts.clear();
  localState.userMinuteCounts.clear();
}

export function setMockDailySpending(usd: number): void {
  const dateKey = getUtcDateKey();
  localState.dailySpendingUsd.set(dateKey, usd);
}

export async function recordUsageTokens(
  identifier: string,
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_cache_hit_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  }
): Promise<number> {
  const promptTokens = clampNonNegativeTokenCount(usage?.prompt_tokens);
  const completionTokens = clampNonNegativeTokenCount(usage?.completion_tokens);
  const rawCacheHit = usage?.prompt_cache_hit_tokens ?? usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const cacheHitTokens = Math.min(promptTokens, clampNonNegativeTokenCount(rawCacheHit));
  const cost = calculateDeepSeekCost(promptTokens, completionTokens, cacheHitTokens);

  const dateKey = getUtcDateKey();
  const currentSpending = localState.dailySpendingUsd.get(dateKey) || 0;
  const newSpending = currentSpending + cost;
  localState.dailySpendingUsd.set(dateKey, newSpending);

  const budget = getDailyBudgetLimit();
  const redis = getRedis();
  if (redis) {
    try {
      const spendKey = `deepseek:spend:${dateKey}`;
      const microUsd = Math.round(cost * 1_000_000);
      const totalMicro = await redis.incrby(spendKey, microUsd);
      if (totalMicro === microUsd) await redis.expire(spendKey, 86400 * 2);
      const distributedUsd = totalMicro / 1_000_000;
      localState.dailySpendingUsd.set(dateKey, Math.max(newSpending, distributedUsd));
    } catch {
      // Retain local spend tracking
    }
  }

  if ((localState.dailySpendingUsd.get(dateKey) || newSpending) >= budget) {
    localState.circuitBreakerTripped = true;
    localState.circuitBreakerTrippedAt = Date.now();
    localState.circuitBreakerReason = `Daily budget exceeded ($${newSpending.toFixed(4)} >= $${budget.toFixed(2)})`;
    console.warn(`[DeepSeek Budget] Circuit breaker tripped for ${dateKey}: $${newSpending.toFixed(4)} spent.`);
  }

  return cost;
}

/**
 * Deterministic Local Fallback Generator
 * Fast, 100% offline, $0 LLM cost generator when guardrails trip.
 */
export function generateLocalFallbackContext(
  condensedAstContext: string,
  options?: Partial<DeepSeekAnalysisOptions>
): string {
  const repoName = options?.repoName || 'Workspace';
  const owner = options?.repoOwner || 'Local';

  return `### 🛠️ Deterministic AST Context Dossier (${owner}/${repoName})
> **Engine**: Local Deterministic AST Generator ($0 LLM Cost)
> **Guardrail Status**: Active • Zero Third-Party Cloud Data Egress

#### Architectural Overview
${condensedAstContext.split('\n').slice(0, 15).join('\n')}

#### Verified Operating Conventions
1. **Module Boundaries**: Respect established project imports and directory separations.
2. **Type Invariants**: Preserve strict TypeScript typing across all exported functions.
3. **Execution Safety**: Execute dependency installation and build verification commands via standardized npm scripts.
4. **Secret Protection**: Ensure environment secrets and tokens are never included in repository commits.
`;
}

/**
 * Master DeepSeek Context Generator with 5-Tier Defense Matrix
 */
export async function generateDeepSeekContext(
  options: DeepSeekAnalysisOptions
): Promise<DeepSeekAnalysisResult> {
  // 0. Fail-Closed Founder Authorization Gate (before usage checks, Turnstile, cache reads, Redis/disk, or LLM fetch)
  if (!isAuthorizedFounderTestUser(options.userId)) {
    return {
      content: generateLocalFallbackContext(options.condensedAstContext, options),
      engine: 'local',
      cached: false,
      reason: 'Founder-only AI access restricted',
    };
  }

  // 1. Check Circuit Breaker, Budget Caps, and User Rate Limits
  const limitCheck = await checkUsageLimits(options.userId, options.userIp, options.userTier);
  if (!limitCheck.canUseLlm) {
    return {
      content: generateLocalFallbackContext(options.condensedAstContext, options),
      engine: 'local',
      cached: false,
      reason: limitCheck.reason,
    };
  }

  // Optional Turnstile Bot Check on non-founder / guest paths (verified founders exempt from FREE-tier Turnstile trap)
  if ((!options.userId || options.userTier === 'FREE') && !isAuthorizedFounderTestUser(options.userId)) {
    if (process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY) {
      const turnstile = await verifyTurnstileToken(options.turnstileToken, options.userIp);
      if (!turnstile.valid) {
        logFallbackDiagnostic('turnstile_rejected');
        return {
          content: generateLocalFallbackContext(options.condensedAstContext, options),
          engine: 'local',
          cached: false,
          reason: turnstile.reason || 'Bot detection gate active',
        };
      }
    }
  }

  // 2. Check SHA-256 Commit Cache (Zero DeepSeek API calls on hit)
  const cachedResult = await getCachedLlmOutput(options.repoOwner, options.repoName, options.commitSha);
  if (cachedResult) {
    return cachedResult;
  }

  // Check distributed daily spending in Redis before dispatching DeepSeek call
  const redis = getRedis();
  if (redis) {
    try {
      const spendKey = `deepseek:spend:${getUtcDateKey()}`;
      const remoteMicro = (await redis.get<number>(spendKey)) || 0;
      const remoteUsd = remoteMicro / 1_000_000;
      const budget = getDailyBudgetLimit();
      if (remoteUsd >= budget) {
        localState.dailySpendingUsd.set(getUtcDateKey(), remoteUsd);
        return {
          content: generateLocalFallbackContext(options.condensedAstContext, options),
          engine: 'local',
          cached: false,
          reason: `Daily DeepSeek budget limit ($${budget.toFixed(2)}) reached ($${remoteUsd.toFixed(4)} spent)`,
        };
      }
    } catch {
      // Fall back to local spend tracker
    }
  }

  // Verify API Key Configuration
  const apiKey = (process.env.DEEPSEEK_API_KEY || '').trim();
  const lowerKey = apiKey.toLowerCase();
  if (
    !apiKey ||
    lowerKey.includes('your_deepseek') ||
    lowerKey.includes('placeholder') ||
    lowerKey.includes('changeme') ||
    lowerKey.includes('mock') ||
    lowerKey.includes('dummy')
  ) {
    return {
      content: generateLocalFallbackContext(options.condensedAstContext, options),
      engine: 'local',
      cached: false,
      reason: 'DEEPSEEK_API_KEY not configured or placeholder detected',
    };
  }

  // Scrub secrets before outbound LLM transmission
  const sanitizedAstContext = sanitizeSecrets(options.condensedAstContext.slice(0, MAX_INPUT_CHARS));

  // 3. Dispatch DeepSeek Request with Strict Caps
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 18000); // 18s abort guard

  try {
    const response = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        thinking: { type: 'disabled' },
        messages: [
          { role: 'system', content: STATIC_SYSTEM_PROMPT_PREFIX },
          {
            role: 'user',
            content: `Analyze this condensed AST repository dossier and synthesize a high-fidelity development context dossier:\n\n${sanitizedAstContext}`,
          },
        ],
        max_tokens: MAX_COMPLETION_TOKENS,
        temperature: 0.2,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      localState.consecutiveErrors++;
      if (localState.consecutiveErrors >= 3) {
        localState.circuitBreakerTripped = true;
        localState.circuitBreakerTrippedAt = Date.now();
        localState.circuitBreakerReason = `Circuit breaker tripped after 3 consecutive DeepSeek HTTP ${response.status} errors`;
      }
      logFallbackDiagnostic('http_error', response.status);
      return {
        content: generateLocalFallbackContext(options.condensedAstContext, options),
        engine: 'local',
        cached: false,
        reason: `DeepSeek API returned HTTP ${response.status}`,
      };
    }

    const data = await response.json();
    const resultText = data?.choices?.[0]?.message?.content;

    if (typeof resultText !== 'string' || !resultText) {
      logFallbackDiagnostic('empty_completion', response.status);
      return {
        content: generateLocalFallbackContext(options.condensedAstContext, options),
        engine: 'local',
        cached: false,
        reason: 'Empty completion received from DeepSeek',
      };
    }

    // Success: Reset error streak
    localState.consecutiveErrors = 0;

    // 4. Record Token Cost & Increment Rate Limit Counters
    const costUsd = await recordUsageTokens(options.userId || options.userIp, data.usage);
    await incrementUsageCounter(options.userId, options.userIp, options.userTier);

    const candidateResult: DeepSeekAnalysisResult = {
      content: resultText,
      engine: 'deepseek',
      cached: false,
      tokensUsed: {
        promptTokens: clampNonNegativeTokenCount(data.usage?.prompt_tokens),
        completionTokens: clampNonNegativeTokenCount(data.usage?.completion_tokens),
        totalTokens: clampNonNegativeTokenCount(data.usage?.total_tokens),
      },
      costUsd,
    };

    const sanitizedResult = sanitizeDeepSeekCacheEntry(candidateResult);
    if (!sanitizedResult.ok) {
      logFallbackDiagnostic('validation_failed');
      return {
        content: generateLocalFallbackContext(options.condensedAstContext, options),
        engine: 'local',
        cached: false,
        reason: 'DeepSeek completion failed cache security validation',
      };
    }

    const finalResult = sanitizedResult.value;

    // 5. Cache Result for 24 Hours (isolated so cache failures never trip the circuit breaker)
    try {
      await cacheLlmOutput(options.repoOwner, options.repoName, options.commitSha, finalResult);
    } catch {
      // Non-fatal: valid sanitized response is still returned
    }

    return finalResult;
  } catch (error: unknown) {
    localState.consecutiveErrors++;
    if (localState.consecutiveErrors >= 3) {
      localState.circuitBreakerTripped = true;
      localState.circuitBreakerTrippedAt = Date.now();
      localState.circuitBreakerReason = 'Circuit breaker tripped due to consecutive network failures';
    }
    const isAbort = error instanceof Error && error.name === 'AbortError';
    logFallbackDiagnostic(isAbort ? 'timeout' : 'network_error');
    return {
      content: generateLocalFallbackContext(options.condensedAstContext, options),
      engine: 'local',
      cached: false,
      reason: isAbort ? 'DeepSeek API timed out (18s)' : 'DeepSeek API network error',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
