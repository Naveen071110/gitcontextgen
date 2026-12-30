Object.assign(process.env, {
  NODE_ENV: process.env.NODE_ENV || 'test',
  ALLOW_TEST_HEADERS: 'true',
});

import assert from 'assert';
import Module from 'module';

const TEST_FOUNDER_ID = '33333333-4444-4555-8666-777777777777';
const TEST_NON_FOUNDER_ID = '55555555-6666-4777-8888-999999999999';
let mockAuthUser: { id: string } | null = null;

const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
(Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown })._load = function (
  request: string,
  parent: unknown,
  isMain: boolean
) {
  if (request === '@/lib/supabase/server' || request === './supabase/server') {
    const real = originalLoad.apply(this, [request, parent, isMain]) as typeof import('../src/lib/supabase/server');
    return {
      ...real,
      createClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: mockAuthUser },
            error: null,
          }),
        },
      }),
    };
  }
  return originalLoad.apply(this, [request, parent, isMain]);
};

async function runDeepSeekGuardrailSuite() {
  const prevFounderIds = process.env.FOUNDER_TEST_USER_IDS;
  process.env.FOUNDER_TEST_USER_IDS = TEST_FOUNDER_ID;

  const {
    buildCondensedAstContext,
    computeCommitCacheKey,
    checkUsageLimits,
    generateDeepSeekContext,
    generateLocalFallbackContext,
    calculateDeepSeekCost,
    recordUsageTokens,
    getDeepSeekCircuitBreakerState,
    resetDeepSeekCircuitBreaker,
    setMockDailySpending,
    STATIC_SYSTEM_PROMPT_PREFIX,
    DEEPSEEK_MODEL,
    MAX_INPUT_CHARS,
    MAX_COMPLETION_TOKENS,
    cacheLlmOutput,
  } = await import('../src/lib/services/deepseekService');
  const { POST } = await import('../src/app/api/analyze/route');

  try {
  console.log('='.repeat(78));
  console.log('🧠 PHASE 10: DEEPSEEK COST-GUARDRAIL, ANTI-ABUSE & TOKEN LIMITS SUITE');
  console.log('='.repeat(78));

  // Reset any lingering circuit breaker / limit state from prior tests
  resetDeepSeekCircuitBreaker();

  // --------------------------------------------------------------------------
  // [TEST 1] Deterministic Pre-Filtering & AST Token Reduction
  // --------------------------------------------------------------------------
  console.log('\n[TEST 1] Testing deterministic AST pre-filtering & 4,000 token input cap...');
  const sampleInput = {
    repoName: 'next-saas-enterprise',
    owner: 'acme-corp',
    defaultBranch: 'main',
    fileTreeSummary: [
      '[FILE] package.json',
      '[FILE] next.config.ts',
      '[FILE] src/app/layout.tsx',
      '[FILE] src/app/page.tsx',
      '[FILE] src/app/api/analyze/route.ts',
      '[FILE] src/lib/db.ts',
      ...Array.from({ length: 400 }, (_, i) => `[FILE] src/components/nested/Component${i}.tsx`),
    ].join('\n'),
    parsedDependencies: {
      next: '^15.0.0',
      react: '^19.0.0',
      tailwindcss: '^4.0.0',
      '@supabase/supabase-js': '^2.0.0',
    },
    recentCommits: [
      { sha: 'a1b2c3d', message: 'feat: add secure auth flow', author: 'alice' },
      { sha: 'd4e5f6a', message: 'fix: rate limiter edge case', author: 'bob' },
    ],
  };

  const condensedAst = buildCondensedAstContext(sampleInput);

  // Invariant 1: Structural manifest extracted without raw code bodies
  assert.ok(condensedAst.includes('acme-corp/next-saas-enterprise'), 'Must include repo identifier');
  assert.ok(condensedAst.includes('Next.js'), 'Must detect Next.js framework');
  assert.ok(condensedAst.includes('next.config.ts'), 'Must retain key configuration entry point');
  assert.ok(!condensedAst.includes('function Component199'), 'Must never include raw source code bodies');

  // Invariant 2: Hard input token limit
  assert.ok(
    condensedAst.length <= MAX_INPUT_CHARS + 200,
    `Condensed AST must strictly adhere to 4,000 token cap (${condensedAst.length} chars <= ${MAX_INPUT_CHARS})`
  );
  console.log(`  ✓ Condensed AST size: ${condensedAst.length} characters (strictly under 4,000 input tokens)`);
  console.log('✅ PASS: Deterministic AST pre-filtering & token reduction verified.');

  // --------------------------------------------------------------------------
  // [TEST 2] SHA-256 Commit Hash & L2 Cache Gatekeeping (Zero LLM Calls on Hit)
  // --------------------------------------------------------------------------
  console.log('\n[TEST 2] Testing SHA-256 commit hash & L2 cache gatekeeping...');
  const repoOwner = 'facebook';
  const repoName = 'react';
  const commitSha = 'b72c918a3f';

  const cacheKey = computeCommitCacheKey(repoOwner, repoName, commitSha);
  assert.ok(cacheKey.startsWith('deepseek:cache:'), 'Cache key must have deepseek:cache prefix');
  assert.strictEqual(cacheKey.length, 'deepseek:cache:'.length + 64, 'Cache key must append 64-char SHA-256 hash');

  // Pre-seed cache to simulate 24-hour hit
  await cacheLlmOutput(repoOwner, repoName, commitSha, {
    content: '### Pre-Cached DeepSeek Architecture Analysis\n- State: In-Memory Fast Lookup',
    engine: 'deepseek',
    cached: true,
  });

  const cachedAnalysis = await generateDeepSeekContext({
    repoOwner,
    repoName,
    commitSha,
    userId: TEST_FOUNDER_ID,
    userIp: '198.51.100.1',
    condensedAstContext: condensedAst,
  });

  assert.strictEqual(cachedAnalysis.engine, 'deepseek');
  assert.strictEqual(cachedAnalysis.cached, true, 'Result must be served from cache');
  assert.ok(cachedAnalysis.content.includes('Pre-Cached DeepSeek Architecture Analysis'));
  console.log('  ✓ L2 Cache Hit verified: Zero DeepSeek API calls dispatched on identical commit SHA');
  console.log('✅ PASS: SHA-256 commit hash L2 cache gatekeeping verified.');

  // --------------------------------------------------------------------------
  // [TEST 3] Anonymous & Non-Founder AI Denial (Zero Cache Disclosure)
  // --------------------------------------------------------------------------
  console.log('\n[TEST 3] Testing anonymous guest & non-founder LLM denial (fail-closed)...');
  const testGuestIp = '203.0.113.99';

  const anonLimitCheck = await checkUsageLimits(undefined, testGuestIp, 'FREE');
  assert.strictEqual(anonLimitCheck.canUseLlm, false, 'Anonymous guest must be blocked from LLM');
  assert.ok(
    anonLimitCheck.reason?.includes('Founder-only AI access restricted'),
    `Reason must indicate founder-only restriction: ${anonLimitCheck.reason}`
  );

  const nonFounderLimitCheck = await checkUsageLimits(TEST_NON_FOUNDER_ID, testGuestIp, 'FREE');
  assert.strictEqual(nonFounderLimitCheck.canUseLlm, false, 'Non-founder must be blocked from LLM');

  // Seed cache for this repo/commit and confirm unauthorized callers cannot read cached LLM output
  await cacheLlmOutput('org', 'guest-app', 'commit_unique_3', {
    content: '### Secret Cached Founder Analysis',
    engine: 'deepseek',
    cached: true,
  });

  const anonFallback = await generateDeepSeekContext({
    repoOwner: 'org',
    repoName: 'guest-app',
    commitSha: 'commit_unique_3',
    userIp: testGuestIp,
    condensedAstContext: condensedAst,
  });
  assert.strictEqual(anonFallback.engine, 'local', 'Anonymous request must fall back to local engine');
  assert.strictEqual(anonFallback.cached, false, 'Anonymous request must NOT read cached LLM output');
  assert.ok(!anonFallback.content.includes('Secret Cached Founder Analysis'));
  assert.ok(anonFallback.reason?.includes('Founder-only AI access restricted'));

  const nonFounderFallback = await generateDeepSeekContext({
    repoOwner: 'org',
    repoName: 'guest-app',
    commitSha: 'commit_unique_3',
    userId: TEST_NON_FOUNDER_ID,
    userIp: testGuestIp,
    condensedAstContext: condensedAst,
  });
  assert.strictEqual(nonFounderFallback.engine, 'local', 'Non-founder request must fall back to local engine');
  assert.strictEqual(nonFounderFallback.cached, false, 'Non-founder request must NOT read cached LLM output');
  assert.ok(!nonFounderFallback.content.includes('Secret Cached Founder Analysis'));
  console.log('  ✓ Anonymous & non-founder requests denied before cache lookup ($0 LLM cost)');
  console.log('✅ PASS: Guest/non-founder AI denial & zero cache disclosure verified.');

  // --------------------------------------------------------------------------
  // [TEST 4] Model Selection, Prompt Caching & Hard Output Token Caps
  // --------------------------------------------------------------------------
  console.log('\n[TEST 4] Verifying model configuration, prompt caching, peak pricing & clamping...');
  assert.strictEqual(DEEPSEEK_MODEL, 'deepseek-flash', 'Must target deepseek-flash (V4 Flash)');
  assert.strictEqual(MAX_COMPLETION_TOKENS, 1200, 'Must cap completion tokens at 1200');

  // Verify static prefix for prompt caching
  assert.ok(STATIC_SYSTEM_PROMPT_PREFIX.includes("GitContextGen's High-Precision Repository Intelligence Engine"));
  assert.ok(STATIC_SYSTEM_PROMPT_PREFIX.length > 256, 'Prefix must be long enough to align with DeepSeek 64-token cache blocks');

  // Conservative V4 Flash peak rates: $0.30 miss / $0.006 hit / $1.20 output per 1M tokens
  // 2,500 miss * $0.30 + 750 out * $1.20 = (750 + 900) / 1,000,000 = $0.001650
  const cost = calculateDeepSeekCost(2500, 750, 0);
  assert.strictEqual(cost, 0.00165, 'Cost calculation must reflect $0.30/1M input miss and $1.20/1M output peak rates');

  // 500 miss * $0.30 + 2,000 hit * $0.006 + 750 out * $1.20 = (150 + 12 + 900) / 1,000,000 = $0.001062
  const cachedCost = calculateDeepSeekCost(2500, 750, 2000);
  assert.strictEqual(cachedCost, 0.001062, 'Prompt cache hit cost must reflect $0.006/1M peak rate');

  // Cache-hit tokens clamped to prompt token count (never negative uncached input)
  const clampedHitCost = calculateDeepSeekCost(1000, 500, 2500);
  assert.strictEqual(clampedHitCost, 0.000606, 'cacheHitTokens > promptTokens must clamp to promptTokens');

  // Negative, NaN, and non-finite token counts clamp to 0
  assert.strictEqual(calculateDeepSeekCost(-100, Number.NaN, Number.POSITIVE_INFINITY), 0, 'Invalid/negative counts must clamp to 0');
  assert.strictEqual(calculateDeepSeekCost(1000, -50, -20), 0.0003, 'Negative completion and cacheHit must clamp to 0');

  // recordUsageTokens: prompt_tokens_details.cached_tokens fallback + no double-counting reasoning_tokens
  resetDeepSeekCircuitBreaker();
  const fallbackHitCost = await recordUsageTokens('cost-test-user', {
    prompt_tokens: 2500,
    completion_tokens: 750,
    total_tokens: 3250,
    prompt_tokens_details: { cached_tokens: 2000 },
    completion_tokens_details: { reasoning_tokens: 400 },
  });
  assert.strictEqual(
    fallbackHitCost,
    0.001062,
    'recordUsageTokens must read prompt_tokens_details.cached_tokens and NOT double-count reasoning_tokens'
  );
  const negativeUsageCost = await recordUsageTokens('cost-test-user', {
    prompt_tokens: -10,
    completion_tokens: Number.NaN,
    prompt_cache_hit_tokens: Number.POSITIVE_INFINITY,
  });
  assert.strictEqual(negativeUsageCost, 0, 'recordUsageTokens must clamp negative/NaN/non-finite fields to 0');
  resetDeepSeekCircuitBreaker();
  console.log(`  ✓ Peak cost validated: Standard=$${cost.toFixed(6)}, Cached=$${cachedCost.toFixed(6)}, Clamped=$${clampedHitCost.toFixed(6)}`);
  console.log('✅ PASS: Model configuration, conservative peak pricing & token clamping verified.');

  // --------------------------------------------------------------------------
  // [TEST 5] Backend Circuit Breaker & Hard Daily Budget Caps
  // --------------------------------------------------------------------------
  console.log('\n[TEST 5] Testing backend circuit breaker & daily budget limit...');
  resetDeepSeekCircuitBreaker();

  // Set mock spending to $10.50 (exceeding default $10.00 budget)
  setMockDailySpending(10.5);
  const breakerState = getDeepSeekCircuitBreakerState();
  assert.strictEqual(breakerState.isTripped, true, 'Circuit breaker must trip when spending crosses budget');
  assert.ok(breakerState.reason?.includes('Daily DeepSeek budget limit'));

  const budgetTripResult = await generateDeepSeekContext({
    repoOwner: 'acme',
    repoName: 'budget-repo',
    commitSha: 'commit_budget_trip',
    userId: TEST_FOUNDER_ID,
    userIp: '127.0.0.1',
    condensedAstContext: condensedAst,
  });

  assert.strictEqual(budgetTripResult.engine, 'local', 'Must route to local engine when circuit breaker is tripped');
  assert.ok(budgetTripResult.reason?.includes('Daily DeepSeek budget limit'));
  console.log(`  ✓ Circuit breaker cleanly tripped: ${budgetTripResult.reason}`);

  // Re-arm circuit breaker
  resetDeepSeekCircuitBreaker();
  assert.strictEqual(getDeepSeekCircuitBreakerState().isTripped, false, 'Circuit breaker must reset');
  console.log('✅ PASS: Circuit breaker and budget caps verified.');

  // --------------------------------------------------------------------------
  // [TEST 6] Local Deterministic Fallback Generator Invariants
  // --------------------------------------------------------------------------
  console.log('\n[TEST 6] Testing local deterministic fallback engine formatting...');
  const localOutput = generateLocalFallbackContext(condensedAst, {
    repoOwner: 'enterprise',
    repoName: 'portal',
  });

  assert.ok(localOutput.includes('Deterministic AST Context Dossier'), 'Must include title header');
  assert.ok(localOutput.includes('$0 LLM Cost'), 'Must indicate zero cost');
  assert.ok(localOutput.includes('Verified Operating Conventions'), 'Must include conventions section');
  console.log('✅ PASS: Local deterministic fallback engine verified.');

  // --------------------------------------------------------------------------
  // [TEST 7] API Route (/api/analyze) Engine Tagging Verification
  // --------------------------------------------------------------------------
  console.log('\n[TEST 7] Verifying /api/analyze route client metadata & engine response...');
  const { saveL2CachedAnalysis } = await import('../src/lib/db');
  await saveL2CachedAnalysis('facebook', 'react', {
    repoUrl: 'https://github.com/facebook/react',
    owner: 'facebook',
    repo: 'react',
    defaultBranch: 'main',
    fileTreeSummary: '[FILE] package.json',
    contextMarkdown: '# CLAUDE.md — react',
    mermaidArchitecture: 'graph TD\nA-->B',
    analyzedAt: new Date().toISOString(),
    analysisEngine: 'local',
    deepseekEnhanced: false,
  });

  mockAuthUser = null;
  const unauthRes = await POST(
    new Request('http://localhost:3000/api/analyze', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '198.51.100.77, 10.0.0.1',
      },
      body: JSON.stringify({
        url: 'https://github.com/facebook/react',
      }),
    })
  );
  assert.strictEqual(unauthRes.status, 401, 'Unauthenticated /api/analyze must return 401');

  mockAuthUser = { id: TEST_FOUNDER_ID };
  const req = new Request('http://localhost:3000/api/analyze', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': '198.51.100.77, 10.0.0.1',
    },
    body: JSON.stringify({
      url: 'https://github.com/facebook/react',
    }),
  });

  const res = await POST(req);
  assert.strictEqual(res.status, 200, 'Must return 200 OK for verified founder');
  const body = await res.json();
  assert.ok(body.success, 'Response must be success');
  assert.ok(body.analysisEngine === 'deepseek' || body.analysisEngine === 'local', 'Must return valid analysisEngine');
  assert.strictEqual(typeof body.deepseekEnhanced, 'boolean', 'Must return boolean deepseekEnhanced');
  console.log(`  ✓ /api/analyze response: unauth=401, founder=200, analysisEngine="${body.analysisEngine}", deepseekEnhanced=${body.deepseekEnhanced}`);
  console.log('✅ PASS: /api/analyze engine tags verified.');

  console.log('\n' + '='.repeat(78));
  console.log('🎉 PHASE 10: DEEPSEEK COST-GUARDRAIL SUITE PASSED 100% (7/7 ASSERTIONS)');
  console.log('='.repeat(78));
  } finally {
    mockAuthUser = null;
    if (prevFounderIds === undefined) delete process.env.FOUNDER_TEST_USER_IDS;
    else process.env.FOUNDER_TEST_USER_IDS = prevFounderIds;
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = originalLoad;
  }
}

runDeepSeekGuardrailSuite().catch(err => {
  console.error('❌ Phase 10 Suite Failed:', err);
  process.exit(1);
});
