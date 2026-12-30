/**
 * Phase 2C-1C-C.1: L2 Cache Secret-Scrubbing Completeness Suite
 *
 * Test classification (honest labels):
 * - Tests [1]-[8]: MOCKED CONTRACT TESTS (real src/lib/actions.ts handlers with
 *   Module._load stubs for Supabase, db.ts, github.ts, osv.ts, entitlements.ts,
 *   redis.ts, and deepseekService.ts). NOT live cache_store / Supabase integration tests.
 */

import assert from 'node:assert/strict';
import Module from 'node:module';
import zlib from 'node:zlib';
import type { Project, RepositoryAnalysisResult } from '../src/lib/types';

const USER_A = '11111111-1111-4111-8111-111111111111';
const PROJ_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

// Synthetic secrets assembled at runtime so static scanners never confuse test fixtures with real keys
const SECRET_GH_TREE = ['ghp', '_', 'TREETESTTOKEN0123456789ABCDEFGHIJKLM'].join('');
const SECRET_GH_README = ['ghp', '_', 'READMETESTTOKEN0123456789ABCDEFGHIJK'].join('');
const SECRET_AWS_DEEPSEEK = ['AKIA', '0123456789ABCDEF'].join('');
const SECRET_GH_MERMAID = ['ghp', '_', 'MERMAIDTESTTOKEN0123456789ABCDEFGHIJ'].join('');

interface L2Call {
  owner: string;
  repo: string;
  data: RepositoryAnalysisResult;
}

interface MockState {
  authUser: { id: string } | null;
  projects: Map<string, Project>;
  l2Calls: L2Call[];
  repoFixture: {
    owner: string;
    repo: string;
    defaultBranch: string;
    fileTreeSummary: string;
    readmeContent: string;
    manifestContent: string;
    parsedDependencies: Record<string, string>;
    recentCommits: Array<{ sha: string; message: string }>;
    totalFiles: number;
    skippedFilesCount: number;
    sanitizedSecretsCount: number;
    sanitizedSecretTypes: string[];
    licenseSpdx: string;
    ecosystem: 'npm';
  };
  deepSeekEngine: 'local' | 'deepseek';
  deepSeekContent: string;
}

const defaultFixture = (owner: string, repo: string) => ({
  owner,
  repo,
  defaultBranch: 'main',
  fileTreeSummary: 'package.json\nsrc/index.ts',
  readmeContent: `# ${repo}\n\nClean repository README.`,
  manifestContent: JSON.stringify({ name: repo, scripts: { test: 'node test.js' } }),
  parsedDependencies: {},
  recentCommits: [{ sha: 'abc1234', message: 'feat: clean init' }],
  totalFiles: 2,
  skippedFilesCount: 0,
  sanitizedSecretsCount: 0,
  sanitizedSecretTypes: [] as string[],
  licenseSpdx: 'MIT',
  ecosystem: 'npm' as const,
});

const state: MockState = {
  authUser: { id: USER_A },
  projects: new Map(),
  l2Calls: [],
  repoFixture: defaultFixture('acme', 'clean-app'),
  deepSeekEngine: 'local',
  deepSeekContent: '',
};

function resetState(owner = 'acme', repo = 'clean-app'): void {
  state.authUser = { id: USER_A };
  state.projects = new Map();
  state.l2Calls = [];
  state.repoFixture = defaultFixture(owner, repo);
  state.deepSeekEngine = 'local';
  state.deepSeekContent = '';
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

const origLoad = (Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown })._load;
(Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown })._load = function patchedLoad(
  request: string,
  parent: unknown,
  isMain: boolean
) {
  if (request === './supabase/server') {
    return {
      isSupabaseConfigured: () => true,
      createClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: state.authUser },
            error: null,
          }),
        },
      }),
      createAdminClient: () => {
        throw new Error('Unused in mocked L2 test');
      },
    };
  }
  if (request === './redis') {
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
    return {
      auditPackageVulnerabilities: async () => ({ totalVulnerabilities: 0, criticalCount: 0 }),
    };
  }
  if (request === './ai-engine') {
    const real = origLoad.call(this, request, parent, isMain) as typeof import('../src/lib/ai-engine');
    return {
      ...real,
      generateClaudeContext: async () => '# CLAUDE.md\n\nMocked context',
    };
  }
  if (request === './services/deepseekService') {
    return {
      buildCondensedAstContext: () => '',
      generateDeepSeekContext: async () => ({
        engine: state.deepSeekEngine,
        content: state.deepSeekContent,
      }),
      checkAndRecordGitHubFetchLimit: async () => ({ allowed: true }),
      verifyTurnstileToken: async () => ({ valid: true }),
    };
  }
  if (request === './github') {
    const real = origLoad.call(this, request, parent, isMain) as typeof import('../src/lib/github');
    return {
      ...real,
      fetchGitHubRepoDetails: async () => ({ ...state.repoFixture }),
    };
  }
  if (request === './db') {
    return {
      getUserProjects: async (uid: string) =>
        Array.from(state.projects.values()).filter((p) => p.user_id === uid),
      getUserSubscriptionDb: async () => null,
      getL2CachedAnalysis: async () => null,
      saveL2CachedAnalysis: async (owner: string, repo: string, data: RepositoryAnalysisResult) => {
        state.l2Calls.push({ owner, repo, data });
      },
      getProjectById: async (id: string, uid?: string) => {
        const found = state.projects.get(id);
        if (!found) return null;
        if (uid && found.user_id !== uid) return null;
        return { ...found };
      },
      createProject: async (payload: Partial<Project>) => {
        const row: Project = {
          id: PROJ_ID,
          user_id: payload.user_id || USER_A,
          repo_name: payload.repo_name || 'acme/repo',
          repo_url: payload.repo_url || 'https://github.com/acme/repo',
          slug: payload.slug || 'repo-001',
          status: payload.status || 'completed',
          analysis_results: payload.analysis_results,
          branding_color: payload.branding_color || '#6366f1',
          audience_tone: 'technical',
          created_at: '2026-12-29T00:00:00.000Z',
        };
        state.projects.set(row.id, row);
        return { ...row };
      },
      updateProjectStatus: async (
        id: string,
        status: Project['status'],
        analysisResults?: Project['analysis_results'],
        uid?: string
      ) => {
        const current = state.projects.get(id);
        if (!current || (uid && current.user_id !== uid)) return null;
        const next: Project = {
          ...current,
          status,
          ...(analysisResults !== undefined ? { analysis_results: analysisResults } : {}),
        };
        state.projects.set(id, next);
        return { ...next };
      },
      deleteProjectDb: async () => true,
      saveDocAssets: async () => {},
      getDocAssets: async () => [],
      getReleases: async () => [],
      addReleaseDb: async () => { throw new Error('unused'); },
      getSubscribers: async () => [],
      addSubscriberDb: async () => false,
      getProjectMemoriesDb: async () => [],
      addProjectMemoryDb: async () => { throw new Error('unused'); },
      deleteProjectMemoryDb: async () => false,
      listMcpTokensDb: async () => [],
      createMcpTokenDb: async () => { throw new Error('unused'); },
      revokeMcpTokenDb: async () => false,
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

function decodeKrokiPayload(url: string | undefined): string {
  if (!url) return '';
  const match = url.match(/\/mermaid\/svg\/([A-Za-z0-9_-]+)/);
  if (!match) return '';
  const b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
  return zlib.inflateSync(Buffer.from(b64, 'base64')).toString('utf8');
}

async function run(): Promise<void> {
  const prevFounderIds = process.env.FOUNDER_TEST_USER_IDS;
  process.env.FOUNDER_TEST_USER_IDS = USER_A;
  try {
  const {
    analyzeRepositoryAction,
    createAndAnalyzeProjectAction,
    reSyncProjectAction,
    // eslint-disable-next-line @typescript-eslint/no-require-imports
  } = require('../src/lib/actions') as typeof import('../src/lib/actions');

  origLog('==============================================================================');
  origLog('🧪 Phase 2C-1C-C.1: L2 Cache Secret-Scrubbing Completeness Suite (8 Cases)');
  origLog('   All tests are MOCKED CONTRACT TESTS (not live cache_store integration).');
  origLog('==============================================================================');

  // [1] analyzeRepositoryAction scrubs fileTreeSummary before L2 cache save
  resetState('acme', 'tree-leak-repo');
  state.repoFixture.fileTreeSummary = `package.json\nnotes/${SECRET_GH_TREE}.txt`;
  const r1 = await analyzeRepositoryAction('https://github.com/acme/tree-leak-repo', undefined, { bypassCache: true });
  assert.strictEqual(r1.success, true);
  assert.strictEqual(state.l2Calls.length, 1);
  assert.ok(!state.l2Calls[0].data.fileTreeSummary.includes(SECRET_GH_TREE), 'L2 fileTreeSummary must scrub secret');
  assert.ok(!JSON.stringify(state.l2Calls[0].data).includes(SECRET_GH_TREE), 'Entire L2 object must omit tree secret');
  origLog('✅ [1] Mocked contract: analyzeRepositoryAction scrubs secret in fileTreeSummary before L2 save.');

  // [2] analyzeRepositoryAction scrubs readmeContent before L2 cache save
  resetState('acme', 'readme-leak-repo');
  state.repoFixture.readmeContent = `# Demo\n\nLeaked token: ${SECRET_GH_README}`;
  const r2 = await analyzeRepositoryAction('https://github.com/acme/readme-leak-repo', undefined, { bypassCache: true });
  assert.strictEqual(r2.success, true);
  assert.strictEqual(state.l2Calls.length, 1);
  assert.ok(!(state.l2Calls[0].data.readmeContent || '').includes(SECRET_GH_README), 'L2 readmeContent must scrub secret');
  assert.ok(!JSON.stringify(state.l2Calls[0].data).includes(SECRET_GH_README), 'Entire L2 object must omit README secret');
  origLog('✅ [2] Mocked contract: analyzeRepositoryAction scrubs secret in readmeContent before L2 save.');

  // [3] Nested secret-bearing strings (DeepSeek synthesis, monetizableOutputs, mermaid, Kroki URL) are scrubbed
  resetState('acme', 'nested-leak-repo');
  state.deepSeekEngine = 'deepseek';
  state.deepSeekContent = `Synthesized key=${SECRET_AWS_DEEPSEEK} and graph ref ${SECRET_GH_MERMAID}`;
  state.repoFixture.fileTreeSummary = `package.json\nsrc/${SECRET_GH_MERMAID}/index.ts`;
  const r3 = await analyzeRepositoryAction('https://github.com/acme/nested-leak-repo', undefined, { bypassCache: true });
  assert.strictEqual(r3.success, true);
  assert.strictEqual(state.l2Calls.length, 1);
  const cached3 = state.l2Calls[0].data;
  const serialized3 = JSON.stringify(cached3);
  assert.ok(!serialized3.includes(SECRET_AWS_DEEPSEEK), 'Nested DeepSeek AWS key must be scrubbed from L2 cache');
  assert.ok(!serialized3.includes(SECRET_GH_MERMAID), 'Nested Mermaid/tree GitHub token must be scrubbed from L2 cache');
  assert.ok(!decodeKrokiPayload(cached3.krokiDiagramUrls?.svgUrl).includes(SECRET_GH_MERMAID), 'Deflated Kroki SVG URL must not contain raw secret');
  origLog('✅ [3] Mocked contract: nested strings, DeepSeek synthesis, and Kroki URL scrubbed before L2 save.');

  // [4] Original analysis result returned to caller is NOT mutated by L2 cache scrubbing
  resetState('acme', 'immutability-repo');
  state.repoFixture.fileTreeSummary = `package.json\nsecret_${SECRET_GH_TREE}.txt`;
  state.repoFixture.readmeContent = `# Immutability\n${SECRET_GH_README}`;
  state.deepSeekEngine = 'deepseek';
  state.deepSeekContent = `Notes: ${SECRET_AWS_DEEPSEEK}`;
  const r4 = await analyzeRepositoryAction('https://github.com/acme/immutability-repo', undefined, { bypassCache: true });
  assert.strictEqual(r4.success, true);
  assert.ok(r4.data, 'Caller result must be returned');
  const cached4 = state.l2Calls[0].data;
  assert.notStrictEqual(cached4, r4.data, 'Cache payload must be a separate copy');
  assert.notStrictEqual(cached4.monetizableOutputs, r4.data.monetizableOutputs, 'monetizableOutputs must not share mutated reference');
  assert.notStrictEqual(cached4.krokiDiagramUrls, r4.data.krokiDiagramUrls, 'krokiDiagramUrls must not share mutable object reference');
  assert.ok(r4.data.fileTreeSummary.includes(SECRET_GH_TREE), 'Original caller fileTreeSummary must remain unmutated');
  assert.ok((r4.data.readmeContent || '').includes(SECRET_GH_README), 'Original caller readmeContent must remain unmutated');
  assert.ok(r4.data.contextMarkdown.includes(SECRET_AWS_DEEPSEEK), 'Original caller contextMarkdown must remain unmutated');
  assert.ok(!JSON.stringify(cached4).includes(SECRET_GH_TREE));
  assert.ok(!JSON.stringify(cached4).includes(SECRET_GH_README));
  assert.ok(!JSON.stringify(cached4).includes(SECRET_AWS_DEEPSEEK));
  origLog('✅ [4] Mocked contract: original analysis result object is unmutated; separate cache copy sanitized.');

  // [5] Normal non-secret repository content remains usable and structurally identical
  resetState('acme', 'normal-repo');
  const r5 = await analyzeRepositoryAction('https://github.com/acme/normal-repo', undefined, { bypassCache: true });
  assert.strictEqual(r5.success, true);
  const cached5 = state.l2Calls[0].data;
  assert.strictEqual(cached5.fileTreeSummary, r5.data!.fileTreeSummary);
  assert.strictEqual(cached5.readmeContent, r5.data!.readmeContent);
  assert.strictEqual(cached5.contextMarkdown, r5.data!.contextMarkdown);
  assert.strictEqual(cached5.mermaidArchitecture, r5.data!.mermaidArchitecture);
  assert.strictEqual(cached5.krokiDiagramUrls?.svgUrl, r5.data!.krokiDiagramUrls?.svgUrl);
  assert.strictEqual(cached5.licenseSpdx, 'MIT');
  assert.strictEqual(cached5.totalFiles, 2);
  origLog('✅ [5] Mocked contract: non-secret content preserved identically in L2 cache.');

  // [6] Existing createAndAnalyzeProjectAction cache sanitization remains intact
  resetState('acme', 'cap-repo');
  state.repoFixture.fileTreeSummary = `package.json\n${SECRET_GH_TREE}`;
  state.repoFixture.readmeContent = `# CAP\n${SECRET_GH_README}`;
  const r6 = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/acme/cap-repo' });
  assert.strictEqual(r6.success, true);
  assert.strictEqual(state.l2Calls.length, 1);
  const ser6 = JSON.stringify(state.l2Calls[0].data);
  assert.ok(!ser6.includes(SECRET_GH_TREE) && !ser6.includes(SECRET_GH_README), 'createAndAnalyzeProjectAction L2 save must remain scrubbed');
  origLog('✅ [6] Mocked contract: createAndAnalyzeProjectAction L2 cache sanitization remains intact.');

  // [7] Existing reSyncProjectAction cache sanitization remains intact
  resetState('acme', 'resync-repo');
  state.projects.set(PROJ_ID, {
    id: PROJ_ID,
    user_id: USER_A,
    repo_name: 'acme/resync-repo',
    repo_url: 'https://github.com/acme/resync-repo',
    slug: 'resync-repo-01',
    status: 'failed',
    branding_color: '#6366f1',
    audience_tone: 'technical',
    created_at: '2026-12-20T00:00:00.000Z',
  });
  state.repoFixture.fileTreeSummary = `package.json\n${SECRET_GH_TREE}`;
  state.repoFixture.readmeContent = `# ReSync\n${SECRET_GH_README}`;
  const r7 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r7.success, true);
  assert.strictEqual(state.l2Calls.length, 1);
  const ser7 = JSON.stringify(state.l2Calls[0].data);
  assert.ok(!ser7.includes(SECRET_GH_TREE) && !ser7.includes(SECRET_GH_README), 'reSyncProjectAction L2 save must remain scrubbed');
  origLog('✅ [7] Mocked contract: reSyncProjectAction L2 cache sanitization remains intact.');

  // [8] Cache call arguments, repository identity, and output structure remain intact
  resetState('acme', 'identity-repo');
  const r8 = await analyzeRepositoryAction('https://github.com/acme/identity-repo', undefined, { bypassCache: true });
  assert.strictEqual(r8.success, true);
  const call8 = state.l2Calls[0];
  assert.strictEqual(call8.owner, 'acme');
  assert.strictEqual(call8.repo, 'identity-repo');
  assert.strictEqual(call8.data.owner, 'acme');
  assert.strictEqual(call8.data.repo, 'identity-repo');
  assert.strictEqual(call8.data.repoUrl, 'https://github.com/acme/identity-repo');
  assert.strictEqual(call8.data.defaultBranch, 'main');
  assert.strictEqual(call8.data.commitSha, 'abc1234');
  assert.ok(call8.data.monetizableOutputs && typeof call8.data.monetizableOutputs.onboarding.claudeMd === 'string');
  assert.deepStrictEqual(Object.keys(call8.data).sort(), Object.keys(r8.data!).sort());
  origLog('✅ [8] Mocked contract: cache key args, repo identity, and output structure preserved.');

  // Verify captured logs contain zero synthetic secrets
  const joinedLogs = capturedLogs.join('\n');
  for (const tok of [SECRET_GH_TREE, SECRET_GH_README, SECRET_AWS_DEEPSEEK, SECRET_GH_MERMAID]) {
    assert.ok(!joinedLogs.includes(tok), 'Logs must never contain synthetic secret tokens');
  }

  origLog('==============================================================================');
  origLog('🎉 PHASE 2C-1C-C.1 SUITE PASSED (8/8 MOCKED CONTRACT CASES)');
  origLog('==============================================================================');
  } finally {
    if (prevFounderIds === undefined) delete process.env.FOUNDER_TEST_USER_IDS;
    else process.env.FOUNDER_TEST_USER_IDS = prevFounderIds;
  }
}

run().catch((err) => {
  console.warn = origWarn;
  console.error = origError;
  console.error('❌ PHASE 2C-1C-C.1 SUITE FAILED:', err);
  process.exit(1);
}).finally(() => {
  console.warn = origWarn;
  console.error = origError;
});
