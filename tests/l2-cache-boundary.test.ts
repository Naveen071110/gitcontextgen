/**
 * Phase 2C-1C-C.2B: Persistent L2 Cache Security Boundary Suite (5 Groups)
 *
 * Test classification (honest labels):
 * - Group 1 (16 cases): PURE UNIT TESTS against src/lib/sanitizer/l2CacheSanitizer.ts.
 * - Groups 2-5: MOCKED CONTRACT TESTS using Module._load stubs for Supabase,
 *   github.ts, osv.ts, entitlements.ts, redis.ts, and deepseekService.ts.
 *   NOT live Supabase cache_store, Upstash Redis, or Cloudflare workerd integration tests.
 *
 * Note: Only tests secret patterns covered by existing src/lib/sanitizer/engine.ts
 * (16-rule regex set). Does NOT claim coverage for missing patterns (e.g., standalone
 * DB URIs or HTTP Authorization: Bearer headers).
 */

import assert from 'node:assert/strict';
import Module from 'node:module';
import zlib from 'node:zlib';
import { NextRequest } from 'next/server';
import {
  L2CacheSanitizationError,
  MAX_L2_CACHE_BYTES,
  MAX_L2_CACHE_DEPTH,
  sanitizeAnalysisResultForL2Cache,
  sanitizeL2CacheValue,
} from '../src/lib/sanitizer/l2CacheSanitizer';
import { generateKrokiDiagramUrls } from '../src/lib/integrations/kroki';
import { buildUniversalLlmPrimer } from '../src/lib/primer';
import type { AnalyzedCodebaseOutputs, Project, RepositoryAnalysisResult } from '../src/lib/types';

// Synthetic secrets assembled at runtime
const SECRET_GH_TREE = ['ghp', '_', 'TREETOKEN0123456789ABCDEFGHIJKLMNOPQ'].join('');
const SECRET_GH_README = ['ghp', '_', 'READMETOKEN0123456789ABCDEFGHIJKLMNO'].join('');
const SECRET_GH_MERMAID = ['ghp', '_', 'MERMAIDTOKEN0123456789ABCDEFGHIJKLMN'].join('');
const SECRET_GH_NESTED = ['ghp', '_', 'NESTEDTOKEN0123456789ABCDEFGHIJKLMNO'].join('');
const SECRET_AWS_LLM = ['AKIA', '0123456789ABCDEF'].join('');
const USER_A = '11111111-1111-4111-8111-111111111111';
const PROJ_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeValidOutputs(override?: Partial<AnalyzedCodebaseOutputs>): AnalyzedCodebaseOutputs {
  return {
    framework: 'Next.js',
    onboarding: {
      claudeMd: '# CLAUDE.md — demo\n\nSetup: `npm install`',
      agentsMd: '# AGENTS.md — demo\n\nVerify: `npm test`',
      devCommands: ['npm test'],
      stylingStandards: 'Tailwind CSS',
      componentRules: 'Functional components',
    },
    cursorRules: [{ filename: 'project-rules.mdc', content: 'Keep tests green.', framework: 'Next.js' }],
    architecture: {
      mermaidGraph: 'graph TD;\nA[App]-->B[API];',
      flowchartNodes: [{ id: 'A', label: 'App', type: 'service' }],
    },
    clientHandoffReport: {
      title: 'Summary',
      summary: 'Clean repo',
      categories: {
        newFeatures: ['Added health check'],
        securityMaintenance: ['Reviewed deps'],
        userExperience: ['Improved empty state'],
      },
      markdown: '# Summary\n\nClean repository.',
    },
    ...override,
  };
}

function makeValidResult(override?: Partial<RepositoryAnalysisResult>): RepositoryAnalysisResult {
  const mermaid = override?.mermaidArchitecture ?? 'graph TD;\nA[App]-->B[API];';
  return {
    repoUrl: 'https://github.com/acme/demo',
    owner: 'acme',
    repo: 'demo',
    defaultBranch: 'main',
    fileTreeSummary: 'package.json\nsrc/index.ts',
    readmeContent: '# demo\n\nNormal README content.',
    contextMarkdown: '# CLAUDE.md — demo',
    mermaidArchitecture: mermaid,
    analyzedAt: '2026-12-29T00:00:00.000Z',
    commitSha: 'abc1234',
    totalFiles: 2,
    skippedFilesCount: 0,
    sanitizedSecretsCount: 0,
    sanitizedSecretTypes: [],
    licenseSpdx: 'MIT',
    krokiDiagramUrls: generateKrokiDiagramUrls(mermaid, 'demo'),
    monetizableOutputs: makeValidOutputs(),
    analysisEngine: 'local',
    deepseekEnhanced: false,
    ...override,
  };
}

function decodeKroki(url?: string): string {
  if (!url) return '';
  const match = url.match(/\/mermaid\/svg\/([A-Za-z0-9_-]+)/);
  if (!match) return '';
  const b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
  return zlib.inflateSync(Buffer.from(b64, 'base64')).toString('utf8');
}

const origWarn = console.warn;
const origError = console.error;
const origLog = console.log;
const capturedLogs: string[] = [];

console.warn = (...args: unknown[]) => {
  capturedLogs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
};
console.error = (...args: unknown[]) => {
  capturedLogs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
};

// Shared mutable mock state for Groups 2-5
interface UpsertRecord {
  table: string;
  row: Record<string, unknown>;
  opts: Record<string, unknown>;
}

const mockEnv = {
  supabaseConfigured: true,
  upserts: [] as UpsertRecord[],
  upsertError: null as { message: string } | null,
  mockStoreWrites: [] as Array<{ key: string; data: unknown }>,
  mockStoreCache: new Map<string, { data: unknown; timestamp: number }>(),
  l2Reads: new Map<string, unknown>(),
  authUser: { id: USER_A } as { id: string } | null,
  mcpUser: { userId: USER_A } as { userId: string } | null,
  projects: new Map<string, Project>(),
  repoFixture: {
    owner: 'acme',
    repo: 'writer-repo',
    defaultBranch: 'main',
    fileTreeSummary: 'package.json\nsrc/index.ts',
    readmeContent: '# writer-repo\nClean',
    manifestContent: JSON.stringify({ name: 'writer-repo', scripts: { test: 'node test.js' } }),
    parsedDependencies: {} as Record<string, string>,
    recentCommits: [{ sha: 'deadbee', message: 'feat: init' }],
    totalFiles: 2,
    skippedFilesCount: 0,
    sanitizedSecretsCount: 0,
    sanitizedSecretTypes: [] as string[],
    licenseSpdx: 'MIT',
    ecosystem: 'npm' as const,
  },
  deepSeekEngine: 'local' as 'local' | 'deepseek',
  deepSeekContent: '',
};

function resetMockEnv(owner = 'acme', repo = 'writer-repo'): void {
  mockEnv.supabaseConfigured = true;
  mockEnv.upserts = [];
  mockEnv.upsertError = null;
  mockEnv.mockStoreWrites = [];
  mockEnv.mockStoreCache = new Map();
  mockEnv.l2Reads = new Map();
  mockEnv.authUser = { id: USER_A };
  mockEnv.mcpUser = { userId: USER_A };
  mockEnv.projects = new Map();
  mockEnv.repoFixture = {
    owner,
    repo,
    defaultBranch: 'main',
    fileTreeSummary: 'package.json\nsrc/index.ts',
    readmeContent: `# ${repo}\nClean`,
    manifestContent: JSON.stringify({ name: repo, scripts: { test: 'node test.js' } }),
    parsedDependencies: {},
    recentCommits: [{ sha: 'deadbee', message: 'feat: init' }],
    totalFiles: 2,
    skippedFilesCount: 0,
    sanitizedSecretsCount: 0,
    sanitizedSecretTypes: [],
    licenseSpdx: 'MIT',
    ecosystem: 'npm',
  };
  mockEnv.deepSeekEngine = 'local';
  mockEnv.deepSeekContent = '';
}

const origLoad = (Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown })._load;
(Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown })._load = function patchedLoad(
  request: string,
  parent: unknown,
  isMain: boolean
) {
  if (request === './supabase/server' || request === '@/lib/supabase/server') {
    const clientFactory = () => ({
      auth: {
        getUser: async () => ({
          data: { user: mockEnv.authUser },
          error: null,
        }),
      },
      from: (table: string) => ({
        upsert: async (row: Record<string, unknown>, opts: Record<string, unknown>) => {
          mockEnv.upserts.push({ table, row, opts });
          return { data: null, error: mockEnv.upsertError };
        },
        select: () => ({
          eq: (_col: string, val: string) => ({
            maybeSingle: async () => {
              const entry = mockEnv.l2Reads.get(val);
              return {
                data: entry ? { analysis_results: entry, created_at: new Date().toISOString() } : null,
                error: null,
              };
            },
          }),
        }),
      }),
    });
    return {
      isSupabaseConfigured: () => mockEnv.supabaseConfigured,
      createClient: async () => clientFactory(),
      createAdminClient: () => clientFactory(),
    };
  }
  if (request === './mockStore') {
    return {
      MockStore: {
        getL2Cache: (key: string, ttlMs: number = 12 * 60 * 60 * 1000) => {
          const hit = mockEnv.mockStoreCache.get(key.toLowerCase());
          if (hit && Date.now() - hit.timestamp < ttlMs) return hit.data;
          return null;
        },
        setL2Cache: (key: string, data: unknown) => {
          mockEnv.mockStoreWrites.push({ key: key.toLowerCase(), data });
          mockEnv.mockStoreCache.set(key.toLowerCase(), { data, timestamp: Date.now() });
        },
        saveProject: (p: Partial<Project>) => {
          const row: Project = {
            id: p.id || PROJ_ID,
            user_id: p.user_id || USER_A,
            repo_name: p.repo_name || 'acme/repo',
            repo_url: p.repo_url || 'https://github.com/acme/repo',
            slug: p.slug || 'repo-01',
            status: p.status || 'completed',
            analysis_results: p.analysis_results,
            branding_color: p.branding_color || '#6366f1',
            audience_tone: 'technical',
            created_at: '2026-12-29T00:00:00.000Z',
          };
          mockEnv.projects.set(row.id, row);
          return row;
        },
        getProjects: (uid: string) => Array.from(mockEnv.projects.values()).filter((p) => p.user_id === uid),
        getProjectById: (id: string, uid?: string) => {
          const p = mockEnv.projects.get(id);
          return p && (!uid || p.user_id === uid) ? p : null;
        },
      },
    };
  }
  if (request === './redis' || request === '@/lib/redis') {
    return { getUpstashRedis: () => null };
  }
  if (request === 'next/headers') {
    return { headers: async () => new Map() };
  }
  if (request === './entitlements') {
    return {
      validateRepoCreationLimit: async () => ({ allowed: true, tier: 'FREE', currentCount: 0, limit: 1 }),
      getUserEntitlements: async () => ({ tier: 'FREE', maxRepos: 1, currentRepoCount: 0, canCreateRepo: true }),
    };
  }
  if (request === './integrations/osv') {
    return { auditPackageVulnerabilities: async () => ({ totalVulnerabilities: 0, criticalCount: 0 }) };
  }
  if (request === './ai-engine') {
    const real = origLoad.call(this, request, parent, isMain) as typeof import('../src/lib/ai-engine');
    return { ...real, generateClaudeContext: async () => '# CLAUDE.md\nMocked' };
  }
  if (request === './services/deepseekService') {
    return {
      buildCondensedAstContext: () => '',
      generateDeepSeekContext: async () => ({
        engine: mockEnv.deepSeekEngine,
        content: mockEnv.deepSeekContent,
      }),
      checkAndRecordGitHubFetchLimit: async () => ({ allowed: true }),
      verifyTurnstileToken: async () => ({ valid: true }),
    };
  }
  if (request === './github' || request === '@/lib/github') {
    const real = origLoad.call(this, request, parent, isMain) as typeof import('../src/lib/github');
    return {
      ...real,
      fetchGitHubRepoDetails: async () => ({ ...mockEnv.repoFixture }),
    };
  }
  if (request === './db' || request === '@/lib/db') {
    const realDb = origLoad.call(this, request, parent, isMain) as typeof import('../src/lib/db');
    return {
      ...realDb,
      getUserProjects: async (uid: string) => Array.from(mockEnv.projects.values()).filter((p) => p.user_id === uid),
      getUserSubscriptionDb: async () => null,
      getProjectById: async (id: string, uid?: string) => {
        const p = mockEnv.projects.get(id);
        return p && (!uid || p.user_id === uid) ? { ...p } : null;
      },
      createProject: async (payload: Partial<Project>) => {
        const row: Project = {
          id: PROJ_ID,
          user_id: payload.user_id || USER_A,
          repo_name: payload.repo_name || 'acme/repo',
          repo_url: payload.repo_url || 'https://github.com/acme/repo',
          slug: payload.slug || 'repo-01',
          status: payload.status || 'completed',
          analysis_results: payload.analysis_results,
          branding_color: payload.branding_color || '#6366f1',
          audience_tone: 'technical',
          created_at: '2026-12-29T00:00:00.000Z',
        };
        mockEnv.projects.set(row.id, row);
        return { ...row };
      },
      updateProjectStatus: async (
        id: string,
        status: Project['status'],
        analysisResults?: Project['analysis_results'],
        uid?: string
      ) => {
        const current = mockEnv.projects.get(id);
        if (!current || (uid && current.user_id !== uid)) return null;
        const next: Project = {
          ...current,
          status,
          ...(analysisResults !== undefined ? { analysis_results: analysisResults } : {}),
        };
        mockEnv.projects.set(id, next);
        return { ...next };
      },
      deleteProjectDb: async () => true,
      saveDocAssets: async () => {},
      getProjectMemoriesDb: async () => [],
      resolveUserByMcpTokenDb: async () => mockEnv.mcpUser,
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

async function run(): Promise<void> {
  const prevFounderIds = process.env.FOUNDER_TEST_USER_IDS;
  process.env.FOUNDER_TEST_USER_IDS = USER_A;
  try {
  // Load modules AFTER Module._load stubs are installed
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const dbMod = require('../src/lib/db') as typeof import('../src/lib/db');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const actionsMod = require('../src/lib/actions') as typeof import('../src/lib/actions');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mcpMod = require('../src/app/api/mcp/route') as typeof import('../src/app/api/mcp/route');

  origLog('==============================================================================');
  origLog('🧪 Phase 2C-1C-C.2B: Persistent L2 Cache Security Boundary Suite (5 Groups)');
  origLog('   Group 1: PURE UNIT · Groups 2-5: MOCKED CONTRACT (not live DB/Redis)');
  origLog('==============================================================================');

  // ---------------------------------------------------------------------------
  // GROUP 1 — Pure Helper Contracts (16 checks)
  // ---------------------------------------------------------------------------
  const valid1 = makeValidResult();
  const h1 = sanitizeAnalysisResultForL2Cache(valid1);
  assert.strictEqual(h1.ok, true);
  if (h1.ok) {
    assert.strictEqual(h1.mermaidRedacted, false);
    assert.deepStrictEqual(Object.keys(h1.value).sort(), Object.keys(valid1).sort());
  }

  const h2 = sanitizeAnalysisResultForL2Cache(makeValidResult({ readmeContent: `key=${SECRET_GH_README}` }));
  assert.strictEqual(h2.ok, true);
  if (h2.ok) assert.ok(!(h2.value.readmeContent || '').includes(SECRET_GH_README));

  const h3 = sanitizeAnalysisResultForL2Cache(
    makeValidResult({
      monetizableOutputs: makeValidOutputs({
        onboarding: { ...makeValidOutputs().onboarding, claudeMd: `k=${SECRET_GH_NESTED}` },
        clientHandoffReport: {
          ...makeValidOutputs().clientHandoffReport,
          categories: { newFeatures: [`arr=${SECRET_AWS_LLM}`], securityMaintenance: [], userExperience: [] },
        },
      }),
    })
  );
  assert.strictEqual(h3.ok, true);
  if (h3.ok) {
    assert.ok(!JSON.stringify(h3.value).includes(SECRET_GH_NESTED));
    assert.ok(!JSON.stringify(h3.value).includes(SECRET_AWS_LLM));
    assert.strictEqual(h3.value.monetizableOutputs?.clientHandoffReport.categories.newFeatures.length, 1);
  }

  const origImmut = makeValidResult({
    fileTreeSummary: `src/${SECRET_GH_TREE}.ts`,
    readmeContent: `tok ${SECRET_GH_README}`,
  });
  const h5 = sanitizeAnalysisResultForL2Cache(origImmut);
  assert.strictEqual(h5.ok, true);
  if (h5.ok) {
    assert.notStrictEqual(h5.value, origImmut);
    assert.notStrictEqual(h5.value.monetizableOutputs, origImmut.monetizableOutputs);
    assert.notStrictEqual(h5.value.krokiDiagramUrls, origImmut.krokiDiagramUrls);
    assert.ok(origImmut.fileTreeSummary.includes(SECRET_GH_TREE));
    assert.ok((origImmut.readmeContent || '').includes(SECRET_GH_README));
  }

  const cyclic: Record<string, unknown> = { a: 'ok' };
  cyclic.self = cyclic;
  const h6 = sanitizeL2CacheValue(cyclic);
  assert.strictEqual(h6.ok, false);
  if (!h6.ok) assert.strictEqual(h6.reason, 'cycle_detected');

  assert.strictEqual(sanitizeL2CacheValue(new Date()).ok, false);
  assert.strictEqual(sanitizeL2CacheValue(new Map()).ok, false);
  class CustomBox { x = 1; }
  const h7 = sanitizeL2CacheValue(new CustomBox());
  assert.strictEqual(h7.ok, false);
  if (!h7.ok) assert.strictEqual(h7.reason, 'non_plain_object');

  const h8a = sanitizeL2CacheValue({ fn: () => 1 });
  const h8b = sanitizeL2CacheValue({ sym: Symbol('x') });
  const h8c = sanitizeL2CacheValue({ badNum: Number.NaN });
  const sparse = new Array(2);
  sparse[0] = 'ok';
  const h8d = sanitizeL2CacheValue(sparse);
  const symKeyObj = { [Symbol('k')]: 'v' };
  const h8e = sanitizeL2CacheValue(symKeyObj);
  for (const res of [h8a, h8b, h8c, h8d, h8e]) {
    assert.strictEqual(res.ok, false);
    if (!res.ok) assert.strictEqual(res.reason, 'unsupported_value');
  }

  let deep: Record<string, unknown> = { leaf: 'ok' };
  for (let i = 0; i < MAX_L2_CACHE_DEPTH + 2; i++) deep = { nested: deep };
  const h9 = sanitizeL2CacheValue(deep);
  assert.strictEqual(h9.ok, false);
  if (!h9.ok) assert.strictEqual(h9.reason, 'max_depth_exceeded');

  // Shared non-cyclic reference must succeed (ancestor WeakSet, not global visited)
  const shared = { note: 'hello' };
  assert.strictEqual(sanitizeL2CacheValue({ a: shared, b: shared }).ok, true);

  // UTF-8 byte boundary (exact 2,000,000 accepted; multibyte '€' > 2,000,000 rejected)
  const overhead = Buffer.byteLength(JSON.stringify({ s: '' }), 'utf8');
  assert.strictEqual(sanitizeL2CacheValue({ s: 'a'.repeat(MAX_L2_CACHE_BYTES - overhead) }).ok, true);
  const mbRes = sanitizeL2CacheValue({ s: '€'.repeat(700_000) }); // 700,000 chars < 2M UTF-16, 2.1M UTF-8 bytes > 2M
  assert.strictEqual(mbRes.ok, false);
  if (!mbRes.ok) assert.strictEqual(mbRes.reason, 'payload_too_large');

  // Mermaid secret redaction regenerates Kroki URLs; unchanged Mermaid preserves them
  const dirtyMermaid = `graph TD;\nA["${SECRET_GH_MERMAID}"]-->B;`;
  const h14 = sanitizeAnalysisResultForL2Cache(makeValidResult({ mermaidArchitecture: dirtyMermaid }));
  assert.strictEqual(h14.ok, true);
  if (h14.ok) {
    assert.strictEqual(h14.mermaidRedacted, true);
    assert.ok(!h14.value.mermaidArchitecture.includes(SECRET_GH_MERMAID));
    assert.ok(!decodeKroki(h14.value.krokiDiagramUrls?.svgUrl).includes(SECRET_GH_MERMAID));
  }
  const cleanMermaidRes = makeValidResult();
  const h15 = sanitizeAnalysisResultForL2Cache(cleanMermaidRes);
  assert.strictEqual(h15.ok, true);
  if (h15.ok) {
    assert.strictEqual(h15.mermaidRedacted, false);
    assert.strictEqual(h15.value.krokiDiagramUrls?.svgUrl, cleanMermaidRes.krokiDiagramUrls?.svgUrl);
  }
  const badKroki = makeValidResult();
  (badKroki as unknown as Record<string, unknown>).krokiDiagramUrls = { svgUrl: 123, pngUrl: '', embedMarkdown: '' };
  const h16 = sanitizeAnalysisResultForL2Cache(badKroki);
  assert.strictEqual(h16.ok, false);

  // Hostile throwing getter fails closed as unserializable
  const hostile: Record<string, unknown> = {};
  Object.defineProperty(hostile, 'boom', {
    enumerable: true,
    get() { throw new Error('getter explosion'); },
  });
  const hGetter = sanitizeL2CacheValue(hostile);
  assert.strictEqual(hGetter.ok, false);
  if (!hGetter.ok) assert.strictEqual(hGetter.reason, 'unserializable');
  origLog('✅ Group 1 (Pure Unit): 16/16+ shared helper contracts passed (incl. throwing getter).');

  // ---------------------------------------------------------------------------
  // GROUP 2 — Central DB Write Contract (9 checks)
  // ---------------------------------------------------------------------------
  resetMockEnv('Acme', 'DbTest');
  const rawCaller = makeValidResult({
    owner: 'Acme',
    repo: 'DbTest',
    readmeContent: `raw ${SECRET_GH_README}`,
    fileTreeSummary: `src/${SECRET_GH_TREE}.ts`,
  });
  await dbMod.saveL2CachedAnalysis('Acme', 'DbTest', rawCaller);
  assert.strictEqual(mockEnv.upserts.length, 1);
  assert.strictEqual(mockEnv.upserts[0].table, 'cache_store');
  assert.strictEqual(mockEnv.upserts[0].row.repo_key, 'acme/dbtest');
  assert.deepStrictEqual(mockEnv.upserts[0].opts, { onConflict: 'repo_key' });
  const upsertedStr = JSON.stringify(mockEnv.upserts[0].row.analysis_results);
  assert.ok(!upsertedStr.includes(SECRET_GH_README) && !upsertedStr.includes(SECRET_GH_TREE));
  assert.ok(rawCaller.readmeContent!.includes(SECRET_GH_README), 'Caller object must remain unmutated');
  assert.ok(typeof mockEnv.upserts[0].row.created_at === 'string' && !Number.isNaN(Date.parse(mockEnv.upserts[0].row.created_at)));

  // MockStore branch receives sanitized clone
  mockEnv.supabaseConfigured = false;
  await dbMod.saveL2CachedAnalysis('Acme', 'MockTest', rawCaller);
  assert.strictEqual(mockEnv.mockStoreWrites.length, 1);
  assert.strictEqual(mockEnv.mockStoreWrites[0].key, 'acme/mocktest');
  const mockStr = JSON.stringify(mockEnv.mockStoreWrites[0].data);
  assert.ok(!mockStr.includes(SECRET_GH_README) && !mockStr.includes(SECRET_GH_TREE));
  assert.notStrictEqual(mockEnv.mockStoreWrites[0].data, rawCaller);

  // Sanitization failure -> throws L2CacheSanitizationError, ZERO DB write, ZERO MockStore write
  mockEnv.upserts = [];
  mockEnv.mockStoreWrites = [];
  const badObj = makeValidResult({ readmeContent: '€'.repeat(700_000) });
  mockEnv.supabaseConfigured = true;
  await assert.rejects(
    () => dbMod.saveL2CachedAnalysis('Acme', 'TooBig', badObj),
    (err: unknown) => err instanceof L2CacheSanitizationError && err.code === 'L2_CACHE_SANITIZATION_FAILED'
  );
  assert.strictEqual(mockEnv.upserts.length, 0);
  mockEnv.supabaseConfigured = false;
  await assert.rejects(
    () => dbMod.saveL2CachedAnalysis('Acme', 'TooBig', badObj),
    (err: unknown) => err instanceof L2CacheSanitizationError
  );
  assert.strictEqual(mockEnv.mockStoreWrites.length, 0);

  // Blank/invalid owner or repo fails closed with zero write
  mockEnv.supabaseConfigured = true;
  await assert.rejects(
    () => dbMod.saveL2CachedAnalysis('   ', 'Demo', makeValidResult()),
    (err: unknown) => err instanceof L2CacheSanitizationError && err.reason === 'unsupported_value'
  );
  assert.strictEqual(mockEnv.upserts.length, 0);

  // Existing DB error behavior preserved (does not throw raw DB error)
  mockEnv.supabaseConfigured = true;
  mockEnv.upsertError = { message: 'simulated upsert error' };
  await dbMod.saveL2CachedAnalysis('Acme', 'DbErr', makeValidResult());
  assert.strictEqual(mockEnv.upserts.length, 1);
  origLog('✅ Group 2 (Mocked Contract): 9/9 central saveL2CachedAnalysis DB & MockStore contracts passed.');

  // ---------------------------------------------------------------------------
  // GROUP 3 — All Four Production L2 Writers
  // ---------------------------------------------------------------------------
  // Writer 1: analyzeRepositoryAction
  resetMockEnv('acme', 'w1-analyze');
  mockEnv.repoFixture.fileTreeSummary = `package.json\n${SECRET_GH_TREE}`;
  mockEnv.repoFixture.readmeContent = `# W1\n${SECRET_GH_README}`;
  mockEnv.deepSeekEngine = 'deepseek';
  mockEnv.deepSeekContent = `LLM ${SECRET_AWS_LLM} ${SECRET_GH_MERMAID}`;
  const w1 = await actionsMod.analyzeRepositoryAction('https://github.com/acme/w1-analyze', undefined, { bypassCache: true });
  assert.strictEqual(w1.success, true);
  assert.strictEqual(mockEnv.upserts.length, 1);
  const w1Str = JSON.stringify(mockEnv.upserts[0].row.analysis_results);
  assert.ok(!w1Str.includes(SECRET_GH_TREE) && !w1Str.includes(SECRET_GH_README) && !w1Str.includes(SECRET_AWS_LLM) && !w1Str.includes(SECRET_GH_MERMAID));

  // Writer 2: createAndAnalyzeProjectAction
  resetMockEnv('acme', 'w2-cap');
  mockEnv.repoFixture.fileTreeSummary = `package.json\n${SECRET_GH_TREE}`;
  mockEnv.repoFixture.readmeContent = `# W2\n${SECRET_GH_README}`;
  const w2 = await actionsMod.createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/acme/w2-cap' });
  assert.strictEqual(w2.success, true);
  assert.strictEqual(mockEnv.upserts.length, 1);
  const w2Str = JSON.stringify(mockEnv.upserts[0].row.analysis_results);
  assert.ok(!w2Str.includes(SECRET_GH_TREE) && !w2Str.includes(SECRET_GH_README));

  // Writer 3: reSyncProjectAction
  resetMockEnv('acme', 'w3-resync');
  mockEnv.projects.set(PROJ_ID, {
    id: PROJ_ID,
    user_id: USER_A,
    repo_name: 'acme/w3-resync',
    repo_url: 'https://github.com/acme/w3-resync',
    slug: 'w3-resync-01',
    status: 'failed',
    branding_color: '#6366f1',
    audience_tone: 'technical',
    created_at: '2026-12-20T00:00:00.000Z',
  });
  mockEnv.repoFixture.fileTreeSummary = `package.json\n${SECRET_GH_TREE}`;
  mockEnv.repoFixture.readmeContent = `# W3\n${SECRET_GH_README}`;
  const w3 = await actionsMod.reSyncProjectAction(PROJ_ID);
  assert.strictEqual(w3.success, true);
  assert.strictEqual(mockEnv.upserts.length, 1);
  const w3Str = JSON.stringify(mockEnv.upserts[0].row.analysis_results);
  assert.ok(!w3Str.includes(SECRET_GH_TREE) && !w3Str.includes(SECRET_GH_README));

  // Writer 4: POST /api/mcp (also Group 4 live response check)
  resetMockEnv('acme', 'w4-mcp');
  mockEnv.repoFixture.fileTreeSummary = `package.json\nsrc/${SECRET_GH_TREE}/app.ts`;
  mockEnv.repoFixture.readmeContent = `# W4\n${SECRET_GH_README}`;
  const mcpReqDirty = new NextRequest('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer mcp_test_token' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'gitcontextgen_get_context', arguments: { repo_key: 'acme/w4-mcp' } },
    }),
  });
  const mcpResDirty = await mcpMod.POST(mcpReqDirty);
  assert.strictEqual(mcpResDirty.status, 200);
  const mcpJsonDirty = await mcpResDirty.json();
  const mcpTextDirty = mcpJsonDirty.result?.content?.[0]?.text || '';
  assert.strictEqual(mcpJsonDirty.result?.isError, undefined);
  assert.ok(mcpTextDirty.includes('Project Context Primer: acme/w4-mcp'));
  assert.ok(!mcpTextDirty.includes(SECRET_GH_TREE) && !mcpTextDirty.includes(SECRET_GH_README), 'Live MCP primer must omit synthetic secrets');
  assert.strictEqual(mockEnv.upserts.length, 1);
  assert.strictEqual(mockEnv.upserts[0].row.repo_key, 'acme/w4-mcp');
  const w4Str = JSON.stringify(mockEnv.upserts[0].row.analysis_results);
  assert.ok(!w4Str.includes(SECRET_GH_TREE) && !w4Str.includes(SECRET_GH_README), 'MCP L2 write must omit synthetic secrets');
  origLog('✅ Group 3 (Mocked Contract): All 4/4 production L2 writers scrub synthetic secrets.');

  // ---------------------------------------------------------------------------
  // GROUP 4 — MCP Live Response Fail-Closed & Auth Contract
  // ---------------------------------------------------------------------------
  // Cache miss with ordinary valid result
  resetMockEnv('acme', 'mcp-clean');
  const mcpResClean = await mcpMod.POST(
    new NextRequest('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer mcp_test_token' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'gitcontextgen_get_context', arguments: { repo_key: 'acme/mcp-clean' } },
      }),
    })
  );
  assert.strictEqual(mcpResClean.status, 200);
  const cleanJson = await mcpResClean.json();
  assert.ok(cleanJson.result?.content?.[0]?.text?.includes('acme/mcp-clean'));
  assert.strictEqual(mockEnv.upserts.length, 1);

  // Cache miss sanitization failure (oversized > 2 MB UTF-8) -> fail closed, zero L2 write, no raw fallback
  resetMockEnv('acme', 'mcp-oversize');
  mockEnv.repoFixture.readmeContent = '€'.repeat(700_000);
  const mcpResFail = await mcpMod.POST(
    new NextRequest('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer mcp_test_token' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'gitcontextgen_get_context', arguments: { repo_key: 'acme/mcp-oversize' } },
      }),
    })
  );
  assert.strictEqual(mcpResFail.status, 200);
  const failJson = await mcpResFail.json();
  assert.strictEqual(failJson.result?.isError, true);
  assert.ok(String(failJson.result?.content?.[0]?.text).includes('could not be safely sanitized'));
  assert.strictEqual(mockEnv.upserts.length, 0, 'Sanitization failure must perform zero L2 write');

  // Auth guard still enforced
  resetMockEnv('acme', 'mcp-unauth');
  mockEnv.mcpUser = null;
  mockEnv.authUser = null;
  const mcpUnauth = await mcpMod.POST(
    new NextRequest('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list' }),
    })
  );
  assert.strictEqual(mcpUnauth.status, 401);
  origLog('✅ Group 4 (Mocked Contract): MCP live response clean, fail-closed, and auth-guarded.');

  // ---------------------------------------------------------------------------
  // GROUP 5 — Cache Compatibility
  // ---------------------------------------------------------------------------
  const compatInput = makeValidResult();
  const compatOut = sanitizeAnalysisResultForL2Cache(compatInput);
  assert.strictEqual(compatOut.ok, true);
  if (compatOut.ok) {
    const primer = buildUniversalLlmPrimer(compatOut.value, []);
    assert.ok(primer.includes('# Project Context Primer: acme/demo'));
    assert.ok(primer.includes('Next.js'));
    assert.deepStrictEqual(Object.keys(compatOut.value).sort(), Object.keys(compatInput).sort());
    assert.strictEqual(compatOut.value.krokiDiagramUrls?.svgUrl, compatInput.krokiDiagramUrls?.svgUrl);
  }
  origLog('✅ Group 5 (Mocked Contract): Cache shape, downstream primer, and Kroki compatibility verified.');

  // Ensure captured logs never leaked synthetic secrets
  const joinedLogs = capturedLogs.join('\n');
  for (const tok of [SECRET_GH_TREE, SECRET_GH_README, SECRET_GH_MERMAID, SECRET_GH_NESTED, SECRET_AWS_LLM]) {
    assert.ok(!joinedLogs.includes(tok), 'Logs must never leak synthetic secret values');
  }

  origLog('==============================================================================');
  origLog('🎉 PHASE 2C-1C-C.2B SUITE PASSED (ALL 5 GROUPS)');
  origLog('==============================================================================');
  } finally {
    if (prevFounderIds === undefined) delete process.env.FOUNDER_TEST_USER_IDS;
    else process.env.FOUNDER_TEST_USER_IDS = prevFounderIds;
  }
}

run().catch((err) => {
  console.warn = origWarn;
  console.error = origError;
  console.error('❌ PHASE 2C-1C-C.2B SUITE FAILED:', err);
  process.exit(1);
}).finally(() => {
  console.warn = origWarn;
  console.error = origError;
});
