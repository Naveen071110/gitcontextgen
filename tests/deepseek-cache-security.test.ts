/**
 * Phase 2C-1C-C.2D: DeepSeek Redis/Disk Cache Security Suite (Option A)
 *
 * Pure unit + mocked contract tests ONLY (no live Redis, DeepSeek API,
 * filesystem ~/.gitcontextgen/cache writes, Supabase, or Cloudflare workerd).
 */
import assert from 'assert';
import Module from 'module';
import { CACHE_TTL_MS } from '../src/lib/cacheStore';
import type { DeepSeekAnalysisResult } from '../src/lib/types';

// Synthetic test tokens built dynamically so static secret scanners never flag fixtures.
const FAKE_OPENAI_KEY = ['sk-', 'proj-', 'SyntheticTestKeyValue0123456789abcdef'].join('');
const FAKE_GITHUB_TOKEN = ['ghp_', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].join('');
const FAKE_AWS_KEY = ['AKIA', '0123456789ABCDEF'].join('');
const FAKE_STRIPE_KEY = ['sk_', 'live_', 'SyntheticTestStripeKey0123456789'].join('');

interface MockRedisCall {
  key: string;
  value: unknown;
  options?: { ex?: number };
}

interface MockHarnessState {
  redisEnabled: boolean;
  redisGetImpl: (key: string) => Promise<unknown>;
  redisSetImpl: (key: string, value: unknown, options?: { ex?: number }) => Promise<void>;
  redisSetCalls: MockRedisCall[];
  localStore: Map<string, unknown>;
  localSetCalls: Array<{ key: string; value: unknown }>;
  localSetThrow: boolean;
}

const state: MockHarnessState = {
  redisEnabled: false,
  redisGetImpl: async () => null,
  redisSetImpl: async (key, value, options) => {
    state.redisSetCalls.push({ key, value, options });
  },
  redisSetCalls: [],
  localStore: new Map(),
  localSetCalls: [],
  localSetThrow: false,
};

function resetHarness(): void {
  state.redisEnabled = false;
  state.redisGetImpl = async () => null;
  state.redisSetImpl = async (key, value, options) => {
    state.redisSetCalls.push({ key, value, options });
  };
  state.redisSetCalls = [];
  state.localStore.clear();
  state.localSetCalls = [];
  state.localSetThrow = false;
}

// Intercept ../redis and ../cacheStore so we never touch live Upstash or ~/.gitcontextgen/cache.
const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
(Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown })._load = function (
  request: string,
  parent: unknown,
  isMain: boolean
) {
  if (request === '../redis') {
    return {
      getUpstashRedis: () =>
        state.redisEnabled
          ? {
              get: async (key: string) => state.redisGetImpl(key),
              set: async (key: string, value: unknown, options?: { ex?: number }) =>
                state.redisSetImpl(key, value, options),
              incr: async () => 1,
              incrby: async () => 0,
              expire: async () => 1,
            }
          : null,
    };
  }
  if (request === '../cacheStore') {
    return {
      CACHE_TTL_MS,
      getCachedData: (key: string) => (state.localStore.has(key) ? state.localStore.get(key) : null),
      setCachedData: (key: string, value: unknown) => {
        if (state.localSetThrow) {
          throw new Error('Simulated disk write failure');
        }
        state.localSetCalls.push({ key, value });
        state.localStore.set(key, value);
      },
    };
  }
  return originalLoad.apply(this, [request, parent, isMain]);
};

async function runSuite(): Promise<void> {
  console.log('='.repeat(78));
  console.log('🧪 Phase 2C-1C-C.2D: DeepSeek Redis/Disk Cache Security Suite');
  console.log('   PURE UNIT + MOCKED CONTRACT (no live Redis, disk cache, or DeepSeek API)');
  console.log('='.repeat(78));

  const ds = await import('../src/lib/services/deepseekService');
  const {
    MAX_DEEPSEEK_CACHE_BYTES,
    sanitizeDeepSeekCacheEntry,
    computeCommitCacheKey,
    getCachedLlmOutput,
    cacheLlmOutput,
    generateDeepSeekContext,
    getDeepSeekCircuitBreakerState,
    resetDeepSeekCircuitBreaker,
  } = ds;

  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.DEEPSEEK_API_KEY;
  const originalTurnstile = process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
  const originalFounderIds = process.env.FOUNDER_TEST_USER_IDS;
  const TEST_FOUNDER_1 = '22222222-3333-4444-8555-666666666601';
  const TEST_FOUNDER_2 = '22222222-3333-4444-8555-666666666602';
  const TEST_FOUNDER_3 = '22222222-3333-4444-8555-666666666603';

  try {
    delete process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
    process.env.DEEPSEEK_API_KEY = 'unit-test-configured-key-value';
    process.env.FOUNDER_TEST_USER_IDS = `${TEST_FOUNDER_1},${TEST_FOUNDER_2},${TEST_FOUNDER_3}`;

    // ------------------------------------------------------------------------
    // [1] Valid DeepSeek cache entry accepted (+ secret scrub + markdown intact)
    // ------------------------------------------------------------------------
    const validDeepSeek: DeepSeekAnalysisResult = {
      content: `### Architecture\n\`\`\`ts\nexport const ok = true;\n\`\`\`\nKey: ${FAKE_OPENAI_KEY}`,
      engine: 'deepseek',
      cached: false,
      tokensUsed: { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
      costUsd: 0.000039,
      reason: `Note with ${FAKE_GITHUB_TOKEN}`,
    };
    const r1 = sanitizeDeepSeekCacheEntry(validDeepSeek);
    assert.strictEqual(r1.ok, true);
    if (r1.ok) {
      assert.strictEqual(r1.value.engine, 'deepseek');
      assert.strictEqual(r1.value.cached, false);
      assert.ok(r1.value.content.includes('export const ok = true;'), 'Code fence must be preserved');
      assert.ok(!r1.value.content.includes(FAKE_OPENAI_KEY), 'Secret in content must be redacted');
      assert.ok(!r1.value.reason?.includes(FAKE_GITHUB_TOKEN), 'Secret in reason must be redacted');
      assert.deepStrictEqual(r1.value.tokensUsed, { promptTokens: 120, completionTokens: 80, totalTokens: 200 });
      assert.strictEqual(r1.value.costUsd, 0.000039);
    }
    console.log('✅ [1] Valid DeepSeek cache entry accepted with content/reason scrubbing & Markdown intact.');

    // ------------------------------------------------------------------------
    // [2] Valid local cache entry accepted
    // ------------------------------------------------------------------------
    const r2 = sanitizeDeepSeekCacheEntry({
      content: '### Deterministic Local Dossier\n- Clean output',
      engine: 'local',
      cached: true,
    });
    assert.strictEqual(r2.ok, true);
    if (r2.ok) {
      assert.strictEqual(r2.value.engine, 'local');
      assert.strictEqual(r2.value.cached, true);
      assert.strictEqual(r2.value.tokensUsed, undefined);
      assert.strictEqual(r2.value.costUsd, undefined);
    }
    console.log('✅ [2] Valid local cache entry accepted.');

    // ------------------------------------------------------------------------
    // [3] Non-string result content rejected
    // ------------------------------------------------------------------------
    for (const badContent of [null, undefined, 123, true, {}, ['x']]) {
      const res = sanitizeDeepSeekCacheEntry({ content: badContent, engine: 'deepseek', cached: false });
      assert.strictEqual(res.ok, false);
      if (!res.ok) assert.strictEqual(res.reason, 'invalid_content');
    }
    console.log('✅ [3] Non-string content values rejected.');

    // ------------------------------------------------------------------------
    // [4] Null, array, primitive, non-plain, unsupported engine, malformed entries rejected
    // ------------------------------------------------------------------------
    for (const bad of [null, undefined, 'string', 42, false, [], new Date(), new Map(), new RegExp('a')]) {
      const res = sanitizeDeepSeekCacheEntry(bad);
      assert.strictEqual(res.ok, false);
      if (!res.ok) assert.strictEqual(res.reason, 'non_plain_object');
    }
    const badEngine = sanitizeDeepSeekCacheEntry({ content: 'ok', engine: 'openai', cached: false });
    assert.strictEqual(badEngine.ok, false);
    if (!badEngine.ok) assert.strictEqual(badEngine.reason, 'invalid_engine');

    const badCached = sanitizeDeepSeekCacheEntry({ content: 'ok', engine: 'deepseek', cached: 'true' });
    assert.strictEqual(badCached.ok, false);
    if (!badCached.ok) assert.strictEqual(badCached.reason, 'invalid_cached_flag');

    const badReason = sanitizeDeepSeekCacheEntry({ content: 'ok', engine: 'deepseek', reason: { nested: 1 } });
    assert.strictEqual(badReason.ok, false);
    if (!badReason.ok) assert.strictEqual(badReason.reason, 'invalid_reason');

    const throwingObj = {};
    Object.defineProperty(throwingObj, 'content', {
      enumerable: true,
      get() {
        throw new Error('getter boom');
      },
    });
    const rThrow = sanitizeDeepSeekCacheEntry(throwingObj);
    assert.strictEqual(rThrow.ok, false);
    if (!rThrow.ok) assert.strictEqual(rThrow.reason, 'unserializable');

    // Extra unknown fields are stripped by strict allowlist
    const withExtra = sanitizeDeepSeekCacheEntry({
      content: 'safe',
      engine: 'deepseek',
      cached: false,
      leakedExtra: FAKE_AWS_KEY,
    });
    assert.strictEqual(withExtra.ok, true);
    if (withExtra.ok) {
      assert.strictEqual('leakedExtra' in withExtra.value, false);
    }
    console.log('✅ [4] Null/array/primitive/non-plain/invalid-engine/throwing-getter rejected & extras dropped.');

    // ------------------------------------------------------------------------
    // [5] Dangerous prototype-related keys and symbol keys handled safely
    // ------------------------------------------------------------------------
    const protoJson = JSON.parse('{"__proto__":{"polluted":true},"content":"ok","engine":"deepseek","cached":false}');
    const rProto = sanitizeDeepSeekCacheEntry(protoJson);
    assert.strictEqual(rProto.ok, false);
    if (!rProto.ok) assert.strictEqual(rProto.reason, 'dangerous_key');
    assert.strictEqual(({} as Record<string, unknown>).polluted, undefined, 'Object.prototype must stay unpolluted');

    for (const key of ['constructor', 'prototype']) {
      const obj: Record<string, unknown> = { content: 'ok', engine: 'deepseek', cached: false };
      obj[key] = { evil: true };
      const rKey = sanitizeDeepSeekCacheEntry(obj);
      assert.strictEqual(rKey.ok, false);
      if (!rKey.ok) assert.strictEqual(rKey.reason, 'dangerous_key');
    }

    const symObj: Record<PropertyKey, unknown> = { content: 'ok', engine: 'deepseek', cached: false };
    symObj[Symbol('hidden')] = FAKE_STRIPE_KEY;
    const rSym = sanitizeDeepSeekCacheEntry(symObj);
    assert.strictEqual(rSym.ok, false);
    if (!rSym.ok) assert.strictEqual(rSym.reason, 'dangerous_key');

    const tokenProto = JSON.parse(
      '{"content":"ok","engine":"deepseek","tokensUsed":{"__proto__":{"x":1},"promptTokens":1,"completionTokens":1,"totalTokens":2}}'
    );
    const rTokProto = sanitizeDeepSeekCacheEntry(tokenProto);
    assert.strictEqual(rTokProto.ok, false);
    if (!rTokProto.ok) assert.strictEqual(rTokProto.reason, 'dangerous_key');

    // Null-prototype valid plain object works cleanly
    const nullProto = Object.create(null) as Record<string, unknown>;
    nullProto.content = 'safe null-proto';
    nullProto.engine = 'deepseek';
    nullProto.cached = false;
    const rNullProto = sanitizeDeepSeekCacheEntry(nullProto);
    assert.strictEqual(rNullProto.ok, true);
    console.log('✅ [5] Prototype-related keys and symbol keys rejected safely; null-proto plain object accepted.');

    // ------------------------------------------------------------------------
    // [6] Non-finite / negative tokensUsed and costUsd rejected
    // ------------------------------------------------------------------------
    for (const badMetric of [NaN, Infinity, -Infinity, -1, '10', null]) {
      const rTok = sanitizeDeepSeekCacheEntry({
        content: 'ok',
        engine: 'deepseek',
        tokensUsed: { promptTokens: badMetric, completionTokens: 1, totalTokens: 1 },
      });
      assert.strictEqual(rTok.ok, false);
      if (!rTok.ok) assert.strictEqual(rTok.reason, 'invalid_tokens_used');

      const rCost = sanitizeDeepSeekCacheEntry({
        content: 'ok',
        engine: 'deepseek',
        costUsd: badMetric,
      });
      assert.strictEqual(rCost.ok, false);
      if (!rCost.ok) assert.strictEqual(rCost.reason, 'invalid_cost');
    }
    const rTokArray = sanitizeDeepSeekCacheEntry({
      content: 'ok',
      engine: 'deepseek',
      tokensUsed: [1, 2, 3],
    });
    assert.strictEqual(rTokArray.ok, false);
    if (!rTokArray.ok) assert.strictEqual(rTokArray.reason, 'invalid_tokens_used');
    console.log('✅ [6] Non-finite, negative, non-numeric, and non-plain tokensUsed/costUsd rejected.');

    // ------------------------------------------------------------------------
    // [7] Oversized entries rejected (ASCII & multibyte UTF-8)
    // ------------------------------------------------------------------------
    assert.strictEqual(MAX_DEEPSEEK_CACHE_BYTES, 256 * 1024);
    const oversizedAscii = 'a'.repeat(MAX_DEEPSEEK_CACHE_BYTES + 1);
    const rBig = sanitizeDeepSeekCacheEntry({ content: oversizedAscii, engine: 'deepseek', cached: false });
    assert.strictEqual(rBig.ok, false);
    if (!rBig.ok) assert.strictEqual(rBig.reason, 'payload_too_large');

    // Multibyte UTF-8 (😀 = 4 bytes per code point; 70,000 chars = 280,000 bytes > 256 KB)
    const oversizedUtf8 = '😀'.repeat(70_000);
    assert.ok(oversizedUtf8.length < MAX_DEEPSEEK_CACHE_BYTES, 'UTF-16 code unit count is under 256K');
    const rUtf8 = sanitizeDeepSeekCacheEntry({ content: oversizedUtf8, engine: 'deepseek', cached: false });
    assert.strictEqual(rUtf8.ok, false);
    if (!rUtf8.ok) assert.strictEqual(rUtf8.reason, 'payload_too_large');

    // Oversized reason rejected
    const rBigReason = sanitizeDeepSeekCacheEntry({
      content: 'ok',
      engine: 'deepseek',
      reason: 'r'.repeat(MAX_DEEPSEEK_CACHE_BYTES + 1),
    });
    assert.strictEqual(rBigReason.ok, false);
    if (!rBigReason.ok) assert.strictEqual(rBigReason.reason, 'payload_too_large');
    console.log('✅ [7] Oversized ASCII, multibyte UTF-8, and reason entries rejected before regex execution.');

    // ------------------------------------------------------------------------
    // [8] Original input objects are never mutated
    // ------------------------------------------------------------------------
    const originalTokens = { promptTokens: 10, completionTokens: 20, totalTokens: 30 };
    const originalInput: DeepSeekAnalysisResult = {
      content: `Keep intact: ${FAKE_STRIPE_KEY}`,
      engine: 'deepseek',
      cached: false,
      tokensUsed: originalTokens,
      costUsd: 0.0001,
      reason: `Reason: ${FAKE_AWS_KEY}`,
    };
    const rClone = sanitizeDeepSeekCacheEntry(originalInput);
    assert.strictEqual(rClone.ok, true);
    assert.ok(originalInput.content.includes(FAKE_STRIPE_KEY), 'Caller content must remain unmutated');
    assert.ok(originalInput.reason?.includes(FAKE_AWS_KEY), 'Caller reason must remain unmutated');
    if (rClone.ok) {
      assert.notStrictEqual(rClone.value, originalInput);
      assert.notStrictEqual(rClone.value.tokensUsed, originalTokens);
      rClone.value.tokensUsed!.promptTokens = 999;
      assert.strictEqual(originalTokens.promptTokens, 10);
    }
    console.log('✅ [8] Original input and nested tokensUsed object remain unmutated.');

    // ------------------------------------------------------------------------
    // [9] Redis cache hit is revalidated & re-sanitized
    // ------------------------------------------------------------------------
    resetHarness();
    state.redisEnabled = true;
    state.redisGetImpl = async () => ({
      content: `Legacy redis entry with ${FAKE_GITHUB_TOKEN}`,
      engine: 'deepseek',
      cached: false,
      tokensUsed: { promptTokens: 5, completionTokens: 6, totalTokens: 11 },
      extraSecret: FAKE_AWS_KEY,
    });
    const redisHit = await getCachedLlmOutput('Acme', 'Demo', 'abc123');
    assert.ok(redisHit !== null);
    assert.strictEqual(redisHit.cached, true);
    assert.strictEqual(redisHit.engine, 'deepseek');
    assert.ok(!redisHit.content.includes(FAKE_GITHUB_TOKEN));
    assert.strictEqual('extraSecret' in redisHit, false);
    console.log('✅ [9] Redis cache hit revalidated, re-sanitized, and extras stripped.');

    // ------------------------------------------------------------------------
    // [10] Invalid Redis entry becomes a cache miss (no string spreading)
    // ------------------------------------------------------------------------
    resetHarness();
    state.redisEnabled = true;
    for (const badRedis of ['corrupted-string', '', 0, false, 999, [], { content: 123, engine: 'deepseek' }, { content: 'x'.repeat(MAX_DEEPSEEK_CACHE_BYTES + 1), engine: 'deepseek' }]) {
      state.redisGetImpl = async () => badRedis;
      const miss = await getCachedLlmOutput('Acme', 'Demo', 'bad-redis');
      assert.strictEqual(miss, null, `Malformed Redis value must become cache miss: ${typeof badRedis}`);
    }
    console.log('✅ [10] Invalid/corrupted/oversized Redis entries become cache misses (no string spread).');

    // ------------------------------------------------------------------------
    // [11] Disk/L1 cache hit is revalidated & re-sanitized
    // ------------------------------------------------------------------------
    resetHarness();
    const expectedKey = computeCommitCacheKey('Acme', 'LocalApp', 'def456');
    state.localStore.set(expectedKey, {
      content: `Legacy disk entry with ${FAKE_OPENAI_KEY}`,
      engine: 'deepseek',
      cached: false,
      reason: `legacy ${FAKE_STRIPE_KEY}`,
    });
    const localHit = await getCachedLlmOutput('Acme', 'LocalApp', 'def456');
    assert.ok(localHit !== null);
    assert.strictEqual(localHit.cached, true);
    assert.ok(!localHit.content.includes(FAKE_OPENAI_KEY));
    assert.ok(!localHit.reason?.includes(FAKE_STRIPE_KEY));
    console.log('✅ [11] Disk/L1 cache hit revalidated and re-sanitized.');

    // ------------------------------------------------------------------------
    // [12] Invalid disk/L1 entry becomes a cache miss
    // ------------------------------------------------------------------------
    resetHarness();
    state.localStore.set(computeCommitCacheKey('Acme', 'LocalApp', 'bad-disk'), {
      content: 'ok',
      engine: 'invalid',
      cached: false,
    });
    const localMiss = await getCachedLlmOutput('Acme', 'LocalApp', 'bad-disk');
    assert.strictEqual(localMiss, null);

    // Invalid Redis falls through to valid local entry cleanly
    resetHarness();
    state.redisEnabled = true;
    state.redisGetImpl = async () => 'malformed-redis-string';
    state.localStore.set(computeCommitCacheKey('Acme', 'Fallback', 'sha1'), {
      content: `Valid fallback ${FAKE_AWS_KEY}`,
      engine: 'deepseek',
      cached: false,
    });
    const fallbackHit = await getCachedLlmOutput('Acme', 'Fallback', 'sha1');
    assert.ok(fallbackHit !== null && !fallbackHit.content.includes(FAKE_AWS_KEY));
    console.log('✅ [12] Invalid disk/L1 entries become cache misses; invalid Redis safely falls through.');

    // ------------------------------------------------------------------------
    // [13] New model output is sanitized before return & before cache write
    // ------------------------------------------------------------------------
    resetHarness();
    resetDeepSeekCircuitBreaker();
    state.redisEnabled = true;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: `Generated docs\nToken: ${FAKE_GITHUB_TOKEN}\nKey: ${FAKE_OPENAI_KEY}` } }],
          usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const freshRes = await generateDeepSeekContext({
      repoOwner: 'acme',
      repoName: 'web',
      commitSha: 'fresh-sha-1',
      userId: TEST_FOUNDER_1,
      userIp: '198.51.100.10',
      condensedAstContext: '### Repo\n- Next.js',
    });
    assert.strictEqual(freshRes.engine, 'deepseek');
    assert.strictEqual(freshRes.cached, false);
    assert.ok(!freshRes.content.includes(FAKE_GITHUB_TOKEN), 'Returned content must scrub GitHub token');
    assert.ok(!freshRes.content.includes(FAKE_OPENAI_KEY), 'Returned content must scrub OpenAI key');
    assert.strictEqual(state.redisSetCalls.length, 1);
    const savedRedisVal = state.redisSetCalls[0].value as DeepSeekAnalysisResult;
    assert.ok(!savedRedisVal.content.includes(FAKE_GITHUB_TOKEN));
    assert.ok(!savedRedisVal.content.includes(FAKE_OPENAI_KEY));
    console.log('✅ [13] New DeepSeek output sanitized before return and before Redis write.');

    // ------------------------------------------------------------------------
    // [14] Cache write failures (Redis + disk) do not discard valid model output
    // ------------------------------------------------------------------------
    resetHarness();
    resetDeepSeekCircuitBreaker();
    state.redisEnabled = true;
    state.redisSetImpl = async () => {
      throw new Error('Redis write outage');
    };
    state.localSetThrow = true;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: `Valid response despite cache outage (${FAKE_STRIPE_KEY})` } }],
          usage: { prompt_tokens: 50, completion_tokens: 25, total_tokens: 75 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const resilientRes = await generateDeepSeekContext({
      repoOwner: 'acme',
      repoName: 'resilient',
      commitSha: 'fresh-sha-2',
      userId: TEST_FOUNDER_1,
      userIp: '198.51.100.11',
      condensedAstContext: '### Repo\n- API',
    });
    assert.strictEqual(resilientRes.engine, 'deepseek');
    assert.ok(resilientRes.content.includes('Valid response despite cache outage'));
    assert.ok(!resilientRes.content.includes(FAKE_STRIPE_KEY));
    assert.strictEqual(getDeepSeekCircuitBreakerState().isTripped, false);
    console.log('✅ [14] Redis & disk write failures preserve valid sanitized model response.');

    // ------------------------------------------------------------------------
    // [15] Sanitization failures do not increment or trip outer circuit breaker
    // ------------------------------------------------------------------------
    resetHarness();
    resetDeepSeekCircuitBreaker();
    state.redisEnabled = true;
    // Direct cacheLlmOutput failures must never throw or write
    for (let i = 0; i < 5; i++) {
      await cacheLlmOutput('acme', 'bad', `sha-${i}`, {
        content: 'x'.repeat(MAX_DEEPSEEK_CACHE_BYTES + 1),
        engine: 'deepseek',
        cached: false,
      });
    }
    assert.strictEqual(state.redisSetCalls.length, 0);
    assert.strictEqual(state.localSetCalls.length, 0);
    assert.strictEqual(getDeepSeekCircuitBreakerState().isTripped, false);

    // Oversized / non-string DeepSeek API completions fall back cleanly 5x without tripping breaker
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'y'.repeat(MAX_DEEPSEEK_CACHE_BYTES + 10) } }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    for (let i = 0; i < 5; i++) {
      const fb = await generateDeepSeekContext({
        repoOwner: 'acme',
        repoName: 'oversized',
        commitSha: `ov-${i}`,
        userId: i < 3 ? TEST_FOUNDER_2 : TEST_FOUNDER_3,
        userIp: `198.51.100.${20 + i}`,
        condensedAstContext: '### Repo\n- Big',
      });
      assert.strictEqual(fb.engine, 'local');
      assert.strictEqual(fb.reason, 'DeepSeek completion failed cache security validation');
    }
    assert.strictEqual(getDeepSeekCircuitBreakerState().isTripped, false, 'Breaker must NOT trip on validation failure');
    assert.strictEqual(state.redisSetCalls.length, 0);

    // Non-string truthy completion from DeepSeek API falls back cleanly without caching
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: { unexpected: FAKE_AWS_KEY } } }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;
    const nonStrRes = await generateDeepSeekContext({
      repoOwner: 'acme',
      repoName: 'nonstr',
      commitSha: 'ns-1',
      userId: TEST_FOUNDER_3,
      userIp: '198.51.100.30',
      condensedAstContext: '### Repo\n- NonStr',
    });
    assert.strictEqual(nonStrRes.engine, 'local');
    assert.strictEqual(nonStrRes.reason, 'Empty completion received from DeepSeek');
    assert.strictEqual(getDeepSeekCircuitBreakerState().isTripped, false);
    assert.strictEqual(state.redisSetCalls.length, 0);
    console.log('✅ [15] Sanitization/non-string failures skip writes & never trip circuit breaker.');

    // ------------------------------------------------------------------------
    // [16] Existing cache key format, Redis 24h TTL, and disk/L1 1h TTL preserved
    // ------------------------------------------------------------------------
    resetHarness();
    const keyA = computeCommitCacheKey('Owner', 'Repo', 'CommitSHA');
    const keyB = computeCommitCacheKey('owner', 'repo', '  commitsha ');
    assert.strictEqual(keyA, keyB);
    assert.ok(keyA.startsWith('deepseek:cache:'));
    assert.strictEqual(keyA.length, 'deepseek:cache:'.length + 64);

    state.redisEnabled = true;
    await cacheLlmOutput('Owner', 'Repo', 'CommitSHA', {
      content: '### Clean Docs',
      engine: 'deepseek',
      cached: false,
    });
    assert.strictEqual(state.redisSetCalls.length, 1);
    assert.strictEqual(state.redisSetCalls[0].key, keyA);
    assert.deepStrictEqual(state.redisSetCalls[0].options, { ex: 86400 });

    // Disk/L1 fallback preserves 1-hour CACHE_TTL_MS constant and key
    resetHarness();
    state.redisEnabled = false;
    await cacheLlmOutput('Owner', 'Repo', 'CommitSHA', {
      content: `### Disk Fallback ${FAKE_AWS_KEY}`,
      engine: 'deepseek',
      cached: false,
    });
    assert.strictEqual(CACHE_TTL_MS, 60 * 60 * 1000);
    assert.strictEqual(state.localSetCalls.length, 1);
    assert.strictEqual(state.localSetCalls[0].key, keyA);
    assert.ok(!(state.localSetCalls[0].value as DeepSeekAnalysisResult).content.includes(FAKE_AWS_KEY));

    // Malformed cache key arguments fail softly without throwing
    assert.strictEqual(await getCachedLlmOutput(null as unknown as string, 'Repo', 'sha'), null);
    await cacheLlmOutput(null as unknown as string, 'Repo', 'sha', {
      content: '### Clean Docs',
      engine: 'deepseek',
      cached: false,
    });
    console.log('✅ [16] Cache key format, Redis 24h TTL (ex: 86400), disk/L1 1h TTL, and bad-key guards preserved.');

    console.log('\n' + '='.repeat(78));
    console.log('🎉 PHASE 2C-1C-C.2D SUITE PASSED (16/16 SCENARIOS)');
    console.log('='.repeat(78));
  } finally {
    globalThis.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = originalApiKey;
    if (originalTurnstile === undefined) delete process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
    else process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY = originalTurnstile;
    if (originalFounderIds === undefined) delete process.env.FOUNDER_TEST_USER_IDS;
    else process.env.FOUNDER_TEST_USER_IDS = originalFounderIds;
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = originalLoad;
  }
}

runSuite().catch(err => {
  console.error('❌ Phase 2C-1C-C.2D Suite Failed:', err);
  process.exit(1);
});
