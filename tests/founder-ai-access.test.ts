/**
 * Phase 2C-1C-C.2I-B: Founder-Only AI Access & GitHub OAuth Preservation Suite
 *
 * Uses strictly synthetic canonical UUIDs, mocked Supabase SSR auth, mocked
 * fetch, and mocked cache/DB dependencies. Zero live API calls and zero real
 * founder credentials or secrets.
 */
Object.assign(process.env, {
  NODE_ENV: 'test',
  ALLOW_TEST_HEADERS: 'true',
  NEXT_PUBLIC_APP_URL: 'https://repopulse-ai.singhnaveen360.workers.dev',
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import { CACHE_TTL_MS } from '../src/lib/cacheStore';
import type { RepositoryAnalysisResult } from '../src/lib/types';

// Synthetic UUIDs only — never commit the real founder UUID.
const FOUNDER_UUID = 'aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb';
const NON_FOUNDER_UUID = 'cccccccc-4444-4555-8666-dddddddddddd';

interface SpyCounters {
  supabaseGetUserCalls: number;
  l2GetCalls: number;
  l2SaveCalls: number;
  githubFetchCalls: number;
  deepSeekCalls: number;
  redisGetCalls: number;
  redisSetCalls: number;
  diskGetCalls: number;
  diskSetCalls: number;
  externalFetchCalls: number;
  exchangeCodeCalls: number;
}

const spies: SpyCounters = {
  supabaseGetUserCalls: 0,
  l2GetCalls: 0,
  l2SaveCalls: 0,
  githubFetchCalls: 0,
  deepSeekCalls: 0,
  redisGetCalls: 0,
  redisSetCalls: 0,
  diskGetCalls: 0,
  diskSetCalls: 0,
  externalFetchCalls: 0,
  exchangeCodeCalls: 0,
};

function resetSpies(): void {
  for (const key of Object.keys(spies) as Array<keyof SpyCounters>) {
    spies[key] = 0;
  }
}

let mockAuthResult: { user: { id: string } | null; error: Error | null; shouldThrow?: boolean } = {
  user: null,
  error: null,
};
const mockRedisEnabled = true;
const mockRedisStore = new Map<string, unknown>();
const mockDiskStore = new Map<string, unknown>();
const mockL2Store = new Map<string, RepositoryAnalysisResult>();
let mockSubscription: { tier: string; status: string; current_period_end?: string } | null = null;

function setFounderEnv(val: string | undefined): void {
  if (val === undefined) delete process.env.FOUNDER_TEST_USER_IDS;
  else process.env.FOUNDER_TEST_USER_IDS = val;
}

const origLoad = (Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown })._load;
(Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown })._load = function patchedLoad(
  request: string,
  parent: unknown,
  isMain: boolean
) {
  if (request === '@/lib/supabase/server' || request === './supabase/server') {
    return {
      isSupabaseConfigured: () => true,
      createClient: async () => ({
        auth: {
          getUser: async () => {
            spies.supabaseGetUserCalls++;
            if (mockAuthResult.shouldThrow) throw new Error('Simulated Supabase verification error');
            return { data: { user: mockAuthResult.user }, error: mockAuthResult.error };
          },
          exchangeCodeForSession: async () => {
            spies.exchangeCodeCalls++;
            return { data: {}, error: null };
          },
        },
      }),
      createAdminClient: () => {
        throw new Error('Unused in founder AI access suite');
      },
    };
  }
  if (request === 'next/headers') {
    return { headers: async () => new Map() };
  }
  if (request === '../redis' || request === './redis' || request === '@/lib/redis') {
    return {
      getUpstashRedis: () =>
        mockRedisEnabled
          ? {
              get: async (key: string) => {
                spies.redisGetCalls++;
                return mockRedisStore.has(key) ? mockRedisStore.get(key) : null;
              },
              set: async (key: string, value: unknown) => {
                spies.redisSetCalls++;
                mockRedisStore.set(key, value);
              },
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
      getCachedData: (key: string) => {
        spies.diskGetCalls++;
        return mockDiskStore.has(key) ? mockDiskStore.get(key) : null;
      },
      setCachedData: (key: string, value: unknown) => {
        spies.diskSetCalls++;
        mockDiskStore.set(key, value);
      },
    };
  }
  if (request === './github' || request === '@/lib/github') {
    const real = origLoad.call(this, request, parent, isMain) as typeof import('../src/lib/github');
    return {
      ...real,
      fetchGitHubRepoDetails: async (owner: string, repo: string) => {
        spies.githubFetchCalls++;
        return {
          owner,
          repo,
          defaultBranch: 'main',
          fileTreeSummary: '[FILE] package.json\n[FILE] src/index.ts',
          readmeContent: `# ${repo}`,
          manifestContent: JSON.stringify({ name: repo, scripts: { test: 'node -v' } }),
          parsedDependencies: {},
          recentCommits: [{ sha: 'abc1234', message: 'feat: test' }],
          totalFiles: 2,
          skippedFilesCount: 0,
          sanitizedSecretsCount: 0,
          sanitizedSecretTypes: [],
          licenseSpdx: 'MIT',
          ecosystem: 'npm' as const,
        };
      },
    };
  }
  if (request === './integrations/osv') {
    return { auditPackageVulnerabilities: async () => ({ totalVulnerabilities: 0, criticalCount: 0 }) };
  }
  if (request === './db' || request === '@/lib/db') {
    const real = origLoad.call(this, request, parent, isMain) as typeof import('../src/lib/db');
    return {
      ...real,
      getUserSubscriptionDb: async () => mockSubscription,
      getL2CachedAnalysis: async (owner: string, repo: string) => {
        spies.l2GetCalls++;
        return mockL2Store.get(`${owner}/${repo}`.toLowerCase()) || null;
      },
      saveL2CachedAnalysis: async (owner: string, repo: string, data: RepositoryAnalysisResult) => {
        spies.l2SaveCalls++;
        mockL2Store.set(`${owner}/${repo}`.toLowerCase(), data);
      },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

async function run(): Promise<void> {
  const prevFounderIds = process.env.FOUNDER_TEST_USER_IDS;
  const prevApiKey = process.env.DEEPSEEK_API_KEY;
  const prevTurnstile = process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
  const origFetch = globalThis.fetch;

  const analyzeRoute = await import('../src/app/api/analyze/route');
  const actions = await import('../src/lib/actions');
  const ds = await import('../src/lib/services/deepseekService');
  const aiEngine = await import('../src/lib/ai-engine');
  const callbackRoute = await import('../src/app/auth/callback/route');

  let passed = 0;
  async function check(label: string, fn: () => Promise<void> | void): Promise<void> {
    await fn();
    passed++;
    console.log(`✅ PASS [${passed}]: ${label}`);
  }

  try {
    delete process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
    process.env.DEEPSEEK_API_KEY = 'synthetic-test-key-value';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      spies.externalFetchCalls++;
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.deepseek.com')) {
        spies.deepSeekCalls++;
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '### Founder Synthetic Context\n- Verified' } }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected external fetch blocked in test: ${url}`);
    }) as typeof fetch;

    console.log('==============================================================================');
    console.log('🧪 Phase 2C-1C-C.2I-B: Founder-Only AI Access & OAuth Preservation Suite');
    console.log('==============================================================================');

    // [1] Login/signup/auth/middleware/dashboard files stay independent of FOUNDER_TEST_USER_IDS
    await check('Login/signup/OAuth/middleware/dashboard remain independent of FOUNDER_TEST_USER_IDS', () => {
      const repoRoot = path.resolve(__dirname, '..');
      const authFiles = [
        'src/app/auth/login/page.tsx',
        'src/app/auth/signup/page.tsx',
        'src/app/auth/callback/route.ts',
        'src/middleware.ts',
        'src/app/dashboard/page.tsx',
        'src/app/dashboard/[id]/page.tsx',
        'src/lib/supabase/server.ts',
        'src/lib/supabase/client.ts',
      ];
      for (const rel of authFiles) {
        const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
        assert.ok(!src.includes('FOUNDER_TEST_USER_IDS'), `${rel} must not reference FOUNDER_TEST_USER_IDS`);
        assert.ok(!src.includes('isAuthorizedFounderTestUser'), `${rel} must not call isAuthorizedFounderTestUser`);
      }
      const loginSrc = fs.readFileSync(path.join(repoRoot, 'src/app/auth/login/page.tsx'), 'utf8');
      assert.ok(loginSrc.includes("provider: 'github'") && loginSrc.includes("scopes: 'read:user'"));
    });

    // [2] OAuth callback succeeds for both founder and non-founder even with missing/malformed founder secret
    await check('OAuth callback succeeds regardless of missing or malformed FOUNDER_TEST_USER_IDS', async () => {
      for (const envVal of [undefined, '', 'not-a-uuid']) {
        setFounderEnv(envVal);
        resetSpies();
        const res = await callbackRoute.GET(
          new Request('https://repopulse-ai.singhnaveen360.workers.dev/auth/callback?code=test_code&next=/dashboard')
        );
        assert.equal(res.status, 307);
        assert.equal(spies.exchangeCodeCalls, 1);
        assert.equal(res.headers.get('location'), 'https://repopulse-ai.singhnaveen360.workers.dev/dashboard');
      }
    });

    // [3] GET /api/analyze returns 405 with Allow: POST
    await check('GET /api/analyze returns 405 Method Not Allowed with Allow: POST', async () => {
      setFounderEnv(FOUNDER_UUID);
      mockAuthResult = { user: { id: FOUNDER_UUID }, error: null };
      resetSpies();
      const res = await analyzeRoute.GET();
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('Allow'), 'POST');
      assert.equal(spies.l2GetCalls, 0);
      assert.equal(spies.githubFetchCalls, 0);
      assert.equal(spies.deepSeekCalls, 0);
    });

    // [4] Verified allowlisted founder succeeds on POST /api/analyze and analyzeRepositoryAction
    await check('Verified allowlisted founder succeeds on POST /api/analyze & analyzeRepositoryAction', async () => {
      setFounderEnv(FOUNDER_UUID);
      mockAuthResult = { user: { id: FOUNDER_UUID }, error: null };
      mockSubscription = { tier: 'PRO', status: 'expired' }; // must NOT resolve as active paid tier
      ds.resetDeepSeekCircuitBreaker();
      mockL2Store.clear();
      mockRedisStore.clear();
      mockDiskStore.clear();
      resetSpies();

      const res = await analyzeRoute.POST(
        new Request('http://localhost:3000/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://github.com/acme/founder-ok' }),
        })
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.analysisEngine, 'deepseek');
      assert.ok(spies.supabaseGetUserCalls >= 2, 'Both route.ts and actions.ts must verify Supabase user');
      assert.equal(spies.githubFetchCalls, 1);
      assert.equal(spies.deepSeekCalls, 1);
      assert.equal(spies.l2SaveCalls, 1);

      // Direct Server Action call also succeeds for verified founder
      const actionRes = await actions.analyzeRepositoryAction('https://github.com/acme/founder-ok');
      assert.equal(actionRes.success, true);
      assert.equal(actionRes.cached, true);
    });

    // [5] Anonymous POST /api/analyze returns 401 with zero cache/GitHub/AI access
    await check('Anonymous POST /api/analyze returns 401 with zero downstream operations', async () => {
      setFounderEnv(FOUNDER_UUID);
      mockAuthResult = { user: null, error: null };
      resetSpies();
      const res = await analyzeRoute.POST(
        new Request('http://localhost:3000/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://github.com/acme/founder-ok' }),
        })
      );
      assert.equal(res.status, 401);
      assert.equal(spies.l2GetCalls, 0);
      assert.equal(spies.githubFetchCalls, 0);
      assert.equal(spies.redisGetCalls, 0);
      assert.equal(spies.diskGetCalls, 0);
      assert.equal(spies.deepSeekCalls, 0);

      // Supabase verification error also fails closed with 401
      mockAuthResult = { user: null, error: new Error('jwt expired') };
      const errRes = await analyzeRoute.POST(
        new Request('http://localhost:3000/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://github.com/acme/founder-ok' }),
        })
      );
      assert.equal(errRes.status, 401);

      mockAuthResult = { user: null, error: null, shouldThrow: true };
      const throwRes = await analyzeRoute.POST(
        new Request('http://localhost:3000/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://github.com/acme/founder-ok' }),
        })
      );
      assert.equal(throwRes.status, 401);
    });

    // [6] Anonymous analyzeRepositoryAction returns denied 401 semantics before cache/GitHub/AI
    await check('Anonymous analyzeRepositoryAction returns status 401 with zero cache/GitHub/AI calls', async () => {
      setFounderEnv(FOUNDER_UUID);
      mockAuthResult = { user: null, error: null };
      resetSpies();
      const res = await actions.analyzeRepositoryAction('https://github.com/acme/founder-ok', undefined, {
        userId: FOUNDER_UUID,
        userTier: 'PRO',
        bypassCache: true,
      });
      assert.equal(res.success, false);
      assert.equal(res.status, 401);
      assert.equal(res.data, undefined);
      assert.equal(spies.l2GetCalls, 0);
      assert.equal(spies.githubFetchCalls, 0);
      assert.equal(spies.deepSeekCalls, 0);
    });

    // [7] Authenticated non-founder receives 403 on route & action with zero cache disclosure
    await check('Authenticated non-founder receives 403 on route & action with zero cache reads', async () => {
      setFounderEnv(FOUNDER_UUID);
      mockAuthResult = { user: { id: NON_FOUNDER_UUID }, error: null };
      resetSpies();

      const res = await analyzeRoute.POST(
        new Request('http://localhost:3000/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://github.com/acme/founder-ok' }),
        })
      );
      assert.equal(res.status, 403);
      assert.equal(spies.l2GetCalls, 0);
      assert.equal(spies.githubFetchCalls, 0);
      assert.equal(spies.redisGetCalls, 0);
      assert.equal(spies.diskGetCalls, 0);
      assert.equal(spies.deepSeekCalls, 0);

      const actionRes = await actions.analyzeRepositoryAction('https://github.com/acme/founder-ok');
      assert.equal(actionRes.success, false);
      assert.equal(actionRes.status, 403);
      assert.equal(actionRes.data, undefined);
      assert.equal(spies.l2GetCalls, 0);
      assert.equal(spies.githubFetchCalls, 0);
      assert.equal(spies.deepSeekCalls, 0);
    });

    // [8] Missing, empty, malformed, and nonmatching allowlists fail closed (403)
    await check('Missing, empty, malformed, and nonmatching allowlists fail closed with 403', async () => {
      mockAuthResult = { user: { id: FOUNDER_UUID }, error: null };
      for (const badEnv of [undefined, '', '   ', 'invalid-uuid', '00000000-0000-0000-0000-000000000000', NON_FOUNDER_UUID]) {
        setFounderEnv(badEnv);
        resetSpies();
        const routeRes = await analyzeRoute.POST(
          new Request('http://localhost:3000/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://github.com/acme/founder-ok' }),
          })
        );
        assert.equal(routeRes.status, 403, `Expected 403 for env=${String(badEnv)}`);
        const actionRes = await actions.analyzeRepositoryAction('https://github.com/acme/founder-ok');
        assert.equal(actionRes.status, 403, `Expected action 403 for env=${String(badEnv)}`);
        assert.equal(spies.l2GetCalls, 0);
        assert.equal(spies.deepSeekCalls, 0);
      }
    });

    // [9] Spoofed body userId, options.userId, headers, query params, and test-harness identity cannot override session
    await check('Spoofed founder UUID in body, headers, query, options, or test headers cannot bypass 403', async () => {
      setFounderEnv(FOUNDER_UUID);
      mockAuthResult = { user: { id: NON_FOUNDER_UUID }, error: null };
      resetSpies();

      const spoofRouteRes = await analyzeRoute.POST(
        new Request(`http://localhost:3000/api/analyze?userId=${FOUNDER_UUID}&user_id=${FOUNDER_UUID}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-test-user-id': FOUNDER_UUID,
            'x-mock-user-id': FOUNDER_UUID,
            'x-user-id': FOUNDER_UUID,
          },
          body: JSON.stringify({
            url: 'https://github.com/acme/founder-ok',
            userId: FOUNDER_UUID,
            userTier: 'AGENCY',
            bypassCache: true,
          }),
        })
      );
      assert.equal(spoofRouteRes.status, 403);

      const spoofActionRes = await actions.analyzeRepositoryAction('https://github.com/acme/founder-ok', undefined, {
        userId: FOUNDER_UUID,
        userTier: 'AGENCY',
        bypassCache: true,
      });
      assert.equal(spoofActionRes.success, false);
      assert.equal(spoofActionRes.status, 403);
      assert.equal(spies.l2GetCalls, 0);
      assert.equal(spies.githubFetchCalls, 0);
      assert.equal(spies.redisGetCalls, 0);
      assert.equal(spies.diskGetCalls, 0);
      assert.equal(spies.deepSeekCalls, 0);
    });

    // [10] Non-founder/anonymous generateDeepSeekContext() denied before Redis/disk/cache/API
    await check('Direct generateDeepSeekContext() denies anon & non-founder before Redis/disk/DeepSeek', async () => {
      setFounderEnv(FOUNDER_UUID);
      const cacheKey = ds.computeCommitCacheKey('acme', 'cached-llm', 'sha999');
      mockRedisStore.set(cacheKey, { content: '### Secret Cached Entry', engine: 'deepseek', cached: true });
      mockDiskStore.set(cacheKey, { content: '### Secret Disk Entry', engine: 'deepseek', cached: true });

      for (const callerId of [undefined, NON_FOUNDER_UUID, '   ', ` ${FOUNDER_UUID}`]) {
        resetSpies();
        const res = await ds.generateDeepSeekContext({
          repoOwner: 'acme',
          repoName: 'cached-llm',
          commitSha: 'sha999',
          userId: callerId,
          userIp: '198.51.100.55',
          condensedAstContext: '### Repo\n- Test',
        });
        assert.equal(res.engine, 'local');
        assert.equal(res.cached, false);
        assert.ok(!res.content.includes('Secret Cached Entry'));
        assert.ok(!res.content.includes('Secret Disk Entry'));
        assert.equal(spies.redisGetCalls, 0);
        assert.equal(spies.redisSetCalls, 0);
        assert.equal(spies.diskGetCalls, 0);
        assert.equal(spies.diskSetCalls, 0);
        assert.equal(spies.deepSeekCalls, 0);
        assert.equal(spies.externalFetchCalls, 0);
      }
    });

    // [11] ai-engine.ts cannot invoke direct DeepSeek SDK paths through allowLlm
    await check('ai-engine.ts never invokes direct DeepSeek SDK calls even with allowLlm: true', async () => {
      resetSpies();
      const coord = await aiEngine.synthesizeMasterCoordinatorContext(
        'acme/demo',
        '[FILE] package.json',
        'claude',
        undefined,
        undefined,
        { allowLlm: true }
      );
      assert.ok(coord.compiledMarkdown.length > 0);
      const mermaid = await aiEngine.generateMermaidArchitecture(
        'acme/demo',
        '[FILE] src/app/page.tsx\n[FILE] src/lib/util.ts',
        undefined,
        undefined,
        { allowLlm: true }
      );
      assert.ok(mermaid.startsWith('graph TD'));
      const notes = await aiEngine.generateReleaseNotes(
        'acme/demo',
        [{ message: 'feat: deterministic' }],
        'technical',
        undefined,
        { allowLlm: true }
      );
      assert.ok(notes.includes('Release Highlights'));
      assert.equal(spies.deepSeekCalls, 0);
      assert.equal(spies.externalFetchCalls, 0);

      const aiEngineSrc = fs.readFileSync(path.resolve(__dirname, '../src/lib/ai-engine.ts'), 'utf8');
      assert.ok(!aiEngineSrc.includes('chat.completions.create'));
    });

    // [12] Existing GitHub login & OAuth callback independence confirmed with founder secret cleared
    await check('GitHub login & callback remain unaffected when founder secret is unset', async () => {
      setFounderEnv(undefined);
      mockAuthResult = { user: { id: NON_FOUNDER_UUID }, error: null };
      resetSpies();
      const cbRes = await callbackRoute.GET(
        new Request('https://repopulse-ai.singhnaveen360.workers.dev/auth/callback?code=nf_code&next=/dashboard')
      );
      assert.equal(cbRes.status, 307);
      assert.equal(spies.exchangeCodeCalls, 1);

      const aiRes = await analyzeRoute.POST(
        new Request('http://localhost:3000/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://github.com/acme/founder-ok' }),
        })
      );
      assert.equal(aiRes.status, 403);
    });

    // [13] Phase C.2J-B: Verified founder with FREE tier + Turnstile secret succeeds (no Turnstile trap)
    await check('Founder with FREE tier and CLOUDFLARE_TURNSTILE_SECRET_KEY set succeeds without Turnstile fallback', async () => {
      setFounderEnv(FOUNDER_UUID);
      process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY = 'synthetic-turnstile-secret-c2jb';
      mockAuthResult = { user: { id: FOUNDER_UUID }, error: null };
      mockSubscription = { tier: 'FREE', status: 'expired' };
      ds.resetDeepSeekCircuitBreaker();
      mockL2Store.clear();
      mockRedisStore.clear();
      mockDiskStore.clear();
      resetSpies();

      const res = await analyzeRoute.POST(
        new Request('http://localhost:3000/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://github.com/acme/founder-turnstile-ok' }),
        })
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.analysisEngine, 'deepseek');
      assert.equal(body.deepseekEnhanced, true);
      assert.equal(spies.deepSeekCalls, 1);

      // Generated CLAUDE.md uses the 3 provider-neutral phrases while preserving internal discriminants
      const claudeMd = String(body.data?.contextMarkdown || '');
      assert.ok(claudeMd.includes('AI-Enhanced Analysis'));
      assert.ok(claudeMd.includes('AI Intelligence'));
      assert.ok(claudeMd.includes('AI Architectural Synthesis'));
      assert.ok(!claudeMd.includes('DeepSeek Enhanced'));
      assert.ok(!claudeMd.includes('DeepSeek-V3 Intelligence'));
      assert.ok(!claudeMd.includes('DeepSeek Architectural Synthesis'));

      // Non-founder & anonymous remain blocked even with Turnstile secret set
      mockAuthResult = { user: { id: NON_FOUNDER_UUID }, error: null };
      resetSpies();
      const nfRes = await analyzeRoute.POST(
        new Request('http://localhost:3000/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://github.com/acme/founder-turnstile-ok' }),
        })
      );
      assert.equal(nfRes.status, 403);
      assert.equal(spies.redisGetCalls, 0);
      assert.equal(spies.diskGetCalls, 0);
      assert.equal(spies.l2GetCalls, 0);
      assert.equal(spies.deepSeekCalls, 0);
      assert.equal(spies.externalFetchCalls, 0);

      // Direct verifyTurnstileToken() without token still fails closed
      const directTurnstile = await ds.verifyTurnstileToken(undefined, '198.51.100.1');
      assert.equal(directTurnstile.valid, false);
      assert.ok(directTurnstile.reason?.includes('Missing Cloudflare Turnstile'));
    });

    // [14] Phase C.2J-B: Outbound provider request uses deepseek-flash, thinking disabled, max_tokens=1200
    await check('Outbound DeepSeek request sends deepseek-flash, thinking.type=disabled, and max_tokens=1200', async () => {
      setFounderEnv(FOUNDER_UUID);
      process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY = 'synthetic-turnstile-secret-c2jb';
      ds.resetDeepSeekCircuitBreaker();
      mockRedisStore.clear();
      mockDiskStore.clear();

      let capturedBody: Record<string, unknown> | null = null;
      const savedFetch = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('api.deepseek.com')) {
          capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: '### Synthetic Payload Verified' } }],
              usage: {
                prompt_tokens: 2500,
                completion_tokens: 750,
                total_tokens: 3250,
                prompt_tokens_details: { cached_tokens: 2000 },
                completion_tokens_details: { reasoning_tokens: 300 },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected external fetch blocked: ${url}`);
      }) as typeof fetch;

      try {
        const res = await ds.generateDeepSeekContext({
          repoOwner: 'acme',
          repoName: 'payload-check',
          commitSha: 'sha-payload-1',
          userId: FOUNDER_UUID,
          userIp: '198.51.100.1',
          userTier: 'FREE',
          condensedAstContext: '### Repo\n- payload-check',
        });
        assert.equal(res.engine, 'deepseek');
        assert.equal(res.costUsd, 0.001062);
        assert.ok(capturedBody !== null);
        const bodyObj = capturedBody as Record<string, unknown>;
        assert.equal(bodyObj.model, 'deepseek-flash');
        assert.deepEqual(bodyObj.thinking, { type: 'disabled' });
        assert.equal(bodyObj.max_tokens, 1200);
      } finally {
        globalThis.fetch = savedFetch;
      }
    });

    // [15] Phase C.2J-B: Safe status-only fallback diagnostics (zero secrets/raw bodies logged)
    await check('HTTP 400/500 and empty completion emit safe status-only warnings with zero secret/body leaks', async () => {
      setFounderEnv(FOUNDER_UUID);
      const sentinelKey = 'sk-SENTINEL_SECRET_KEY_NEVER_LOG';
      const sentinelBody = 'RAW_PROVIDER_ERROR_BODY_SHOULD_NOT_LOG';
      const sentinelRepo = 'PRIVATE_REPO_AST_SENTINEL';
      process.env.DEEPSEEK_API_KEY = sentinelKey;
      const savedFetch = globalThis.fetch;
      const savedWarn = console.warn;
      const savedError = console.error;
      const logged: string[] = [];

      console.warn = (...args: unknown[]) => {
        logged.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      };
      console.error = (...args: unknown[]) => {
        logged.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      };

      try {
        for (const status of [400, 500]) {
          ds.resetDeepSeekCircuitBreaker();
          globalThis.fetch = (async () =>
            new Response(JSON.stringify({ error: sentinelBody }), {
              status,
              headers: { 'Content-Type': 'application/json' },
            })) as typeof fetch;

          const res = await ds.generateDeepSeekContext({
            repoOwner: 'acme',
            repoName: `err-${status}`,
            commitSha: `sha-err-${status}`,
            userId: FOUNDER_UUID,
            userIp: '198.51.100.2',
            userTier: 'FREE',
            condensedAstContext: sentinelRepo,
          });
          assert.equal(res.engine, 'local');
          assert.equal(res.cached, false);
          assert.ok(res.reason?.includes(`HTTP ${status}`));
        }

        // Empty completion case
        ds.resetDeepSeekCircuitBreaker();
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ choices: [{ message: { content: '' } }], usage: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as typeof fetch;
        const emptyRes = await ds.generateDeepSeekContext({
          repoOwner: 'acme',
          repoName: 'err-empty',
          commitSha: 'sha-err-empty',
          userId: FOUNDER_UUID,
          userIp: '198.51.100.2',
          userTier: 'FREE',
          condensedAstContext: sentinelRepo,
        });
        assert.equal(emptyRes.engine, 'local');
        assert.equal(emptyRes.cached, false);

        const combined = logged.join('\n');
        assert.ok(combined.includes('"category":"http_error"') && combined.includes('"httpStatus":400'));
        assert.ok(combined.includes('"httpStatus":500'));
        assert.ok(combined.includes('"category":"empty_completion"'));
        assert.ok(!combined.includes(sentinelKey), 'API key must never appear in logs');
        assert.ok(!combined.includes(sentinelBody), 'Raw provider error body must never appear in logs');
        assert.ok(!combined.includes(sentinelRepo), 'Repository AST content must never appear in logs');
        assert.ok(!combined.includes('synthetic-turnstile-secret-c2jb'), 'Turnstile secret must never appear in logs');
      } finally {
        console.warn = savedWarn;
        console.error = savedError;
        globalThis.fetch = savedFetch;
        process.env.DEEPSEEK_API_KEY = 'synthetic-test-key-value';
        delete process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
      }
    });

    console.log('==============================================================================');
    console.log(`🎉 PHASE 2C-1C-C.2I-B + C.2J-B SUITE PASSED 100% (${passed}/${passed} SCENARIOS)`);
    console.log('==============================================================================');
  } finally {
    globalThis.fetch = origFetch;
    if (prevFounderIds === undefined) delete process.env.FOUNDER_TEST_USER_IDS;
    else process.env.FOUNDER_TEST_USER_IDS = prevFounderIds;
    if (prevApiKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = prevApiKey;
    if (prevTurnstile === undefined) delete process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
    else process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY = prevTurnstile;
    (Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown })._load = origLoad;
  }
}

run().catch((err) => {
  console.error('❌ Founder AI Access Suite Failed:', err);
  process.exit(1);
});
