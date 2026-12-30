/**
 * Phase 2C-1C-C: Legacy Project Recovery & Project Detail Authorization Suite
 *
 * Test classification (honest labels):
 * - Tests [1]-[23]: MOCKED CONTRACT TESTS (real src/lib/actions.ts handlers with
 *   Module._load stubs for Supabase, db.ts, github.ts, osv.ts, entitlements.ts, redis.ts,
 *   and deepseekService.ts). NOT live PostgreSQL or live GitHub integration tests.
 * - Test [24]: STATIC SOURCE CHECK on src/app/dashboard/[id]/ProjectDetailClient.tsx.
 *   NOT a jsdom/React render test and NOT a browser E2E test.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import type { AnalyzedCodebaseOutputs, Project, RepositoryAnalysisResult } from '../src/lib/types';

const USER_A = '11111111-1111-4111-8111-111111111111';
const PROJ_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_PROJ_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const SECRET_TOKEN = ['ghp', '_', 'SYNTHETICTESTTOKENVALUE0123456789ABCDEF'].join('');

function makeValidOutputs(override?: Partial<AnalyzedCodebaseOutputs>): AnalyzedCodebaseOutputs {
  return {
    framework: 'Next.js',
    onboarding: {
      claudeMd: '# CLAUDE.md — test-repo\n\nSetup: `npm install`',
      agentsMd: '# AGENTS.md — test-repo\n\nVerify: `npm test`',
      devCommands: ['npm test'],
      stylingStandards: 'Tailwind CSS',
      componentRules: 'Functional components',
    },
    cursorRules: [],
    architecture: {
      mermaidGraph: 'graph TD; A-->B;',
      flowchartNodes: [],
    },
    clientHandoffReport: {
      title: 'Summary',
      summary: 'Completed snapshot',
      categories: { newFeatures: [], securityMaintenance: [], userExperience: [] },
      markdown: '# Summary\n\nCompleted snapshot.',
    },
    ...override,
  };
}

function makeProject(overrides?: Partial<Project>): Project {
  return {
    id: PROJ_ID,
    user_id: USER_A,
    repo_name: 'facebook/react',
    repo_url: 'https://github.com/facebook/react',
    slug: 'react-legacy01',
    status: 'analyzing',
    analysis_results: undefined,
    branding_color: '#6366f1',
    audience_tone: 'technical',
    webhook_secret: 'whsec_must_never_leak',
    created_at: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function makeValidL2(owner = 'facebook', repo = 'react', extra?: Partial<RepositoryAnalysisResult>): RepositoryAnalysisResult {
  const outputs = makeValidOutputs();
  return {
    repoUrl: `https://github.com/${owner}/${repo}`,
    owner,
    repo,
    defaultBranch: 'main',
    fileTreeSummary: 'package.json\nsrc/index.ts',
    contextMarkdown: outputs.onboarding.claudeMd,
    mermaidArchitecture: outputs.architecture.mermaidGraph,
    analyzedAt: '2026-12-29T00:00:00.000Z',
    commitSha: 'abc1234',
    totalFiles: 2,
    skippedFilesCount: 0,
    monetizableOutputs: outputs,
    analysisEngine: 'local',
    deepseekEnhanced: false,
    ...extra,
  };
}

interface MockState {
  authUser: { id: string } | null;
  authError: Error | null;
  projects: Map<string, Project>;
  linkedRecords: { docAssets: number; releases: number; subscribers: number; memories: number };
  l2Cache: Map<string, unknown>;
  githubCalls: number;
  githubError: Error | null;
  githubFetchLimitAllowed: boolean;
  githubFetchLimitCalls: number;
  githubReadmeSecret: string | null;
  getProjectByIdCalls: Array<{ id: string; userId?: string; allowSlugFallback?: boolean }>;
  getProjectByIdThrows: Error | null;
  getProjectByIdThrowOnCall: number | null;
  createProjectCalls: number;
  deleteProjectCalls: number;
  updateCalls: Array<{ id: string; status: string; onlyIfIncomplete?: boolean }>;
  updateThrows: Error | null;
  updateForceNull: boolean;
  updateSkipPersist: boolean;
  saveL2Calls: unknown[];
  saveDocAssetsCalls: number;
  saveDocAssetsThrows: Error | null;
}

const state: MockState = {
  authUser: { id: USER_A },
  authError: null,
  projects: new Map(),
  linkedRecords: { docAssets: 2, releases: 1, subscribers: 3, memories: 4 },
  l2Cache: new Map(),
  githubCalls: 0,
  githubError: null,
  githubFetchLimitAllowed: true,
  githubFetchLimitCalls: 0,
  githubReadmeSecret: null,
  getProjectByIdCalls: [],
  getProjectByIdThrows: null,
  getProjectByIdThrowOnCall: null,
  createProjectCalls: 0,
  deleteProjectCalls: 0,
  updateCalls: [],
  updateThrows: null,
  updateForceNull: false,
  updateSkipPersist: false,
  saveL2Calls: [],
  saveDocAssetsCalls: 0,
  saveDocAssetsThrows: null,
};

let userSeq = 0;
function freshUser(tag: string): string {
  userSeq += 1;
  return `user-${tag}-${userSeq}-${Date.now()}`;
}

function resetState(userId: string = USER_A): void {
  state.authUser = { id: userId };
  state.authError = null;
  state.projects = new Map();
  state.linkedRecords = { docAssets: 2, releases: 1, subscribers: 3, memories: 4 };
  state.l2Cache = new Map();
  state.githubCalls = 0;
  state.githubError = null;
  state.githubFetchLimitAllowed = true;
  state.githubFetchLimitCalls = 0;
  state.githubReadmeSecret = null;
  state.getProjectByIdCalls = [];
  state.getProjectByIdThrows = null;
  state.getProjectByIdThrowOnCall = null;
  state.createProjectCalls = 0;
  state.deleteProjectCalls = 0;
  state.updateCalls = [];
  state.updateThrows = null;
  state.updateForceNull = false;
  state.updateSkipPersist = false;
  state.saveL2Calls = [];
  state.saveDocAssetsCalls = 0;
  state.saveDocAssetsThrows = null;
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
            error: state.authError,
          }),
        },
      }),
      createAdminClient: () => {
        throw new Error('createAdminClient should not be called directly by actions in this test');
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
  if (request === './services/deepseekService') {
    return {
      buildCondensedAstContext: () => '',
      generateDeepSeekContext: async () => ({ engine: 'local', content: '' }),
      checkAndRecordGitHubFetchLimit: async () => {
        state.githubFetchLimitCalls += 1;
        return state.githubFetchLimitAllowed
          ? { allowed: true }
          : { allowed: false, reason: 'Hourly repository analysis limit reached (40/hr).' };
      },
      verifyTurnstileToken: async () => ({ valid: true }),
    };
  }
  if (request === './github') {
    const real = origLoad.call(this, request, parent, isMain) as typeof import('../src/lib/github');
    return {
      ...real,
      fetchGitHubRepoDetails: async (owner: string, repo: string) => {
        state.githubCalls += 1;
        if (state.githubError) throw state.githubError;
        await Promise.resolve();
        return {
          owner,
          repo,
          defaultBranch: 'main',
          fileTreeSummary: 'package.json\nsrc/index.ts',
          readmeContent: state.githubReadmeSecret
            ? `# ${repo}\nToken: ${state.githubReadmeSecret}`
            : `# ${repo}\nSample README`,
          manifestContent: JSON.stringify({ name: repo, scripts: { test: 'node test.js' } }),
          parsedDependencies: {},
          recentCommits: [{ sha: 'deadbeef', message: 'feat: initial' }],
          totalFiles: 2,
          skippedFilesCount: 0,
          sanitizedSecretsCount: 0,
          sanitizedSecretTypes: [],
          licenseSpdx: 'MIT',
          ecosystem: 'npm',
        };
      },
    };
  }
  if (request === './db') {
    return {
      getUserProjects: async (uid: string) =>
        Array.from(state.projects.values()).filter((p) => p.user_id === uid),
      getUserSubscriptionDb: async () => null,
      getL2CachedAnalysis: async (owner: string, repo: string) =>
        state.l2Cache.get(`${owner}/${repo}`.toLowerCase()) ?? null,
      saveL2CachedAnalysis: async (_owner: string, _repo: string, data: unknown) => {
        state.saveL2Calls.push(data);
      },
      getProjectById: async (
        id: string,
        uid?: string,
        opts?: { allowSlugFallback?: boolean }
      ) => {
        state.getProjectByIdCalls.push({ id, userId: uid, allowSlugFallback: opts?.allowSlugFallback });
        if (
          state.getProjectByIdThrows &&
          (state.getProjectByIdThrowOnCall === null ||
            state.getProjectByIdCalls.length === state.getProjectByIdThrowOnCall)
        ) {
          throw state.getProjectByIdThrows;
        }
        const cleanId = id.trim();
        for (const p of state.projects.values()) {
          if (uid && p.user_id !== uid) continue;
          if (p.id === cleanId) return { ...p };
          if ((opts?.allowSlugFallback ?? true) && p.slug === cleanId) return { ...p };
        }
        return null;
      },
      createProject: async () => {
        state.createProjectCalls += 1;
        throw new Error('createProject must NOT be called during recovery');
      },
      updateProjectStatus: async (
        id: string,
        status: 'analyzing' | 'completed' | 'failed',
        analysisResults?: AnalyzedCodebaseOutputs,
        uid?: string,
        opts?: { onlyIfIncomplete?: boolean }
      ) => {
        state.updateCalls.push({ id, status, onlyIfIncomplete: opts?.onlyIfIncomplete });
        if (state.updateThrows) throw state.updateThrows;
        if (state.updateForceNull) return null;
        const current = state.projects.get(id);
        if (!current || (uid && current.user_id !== uid)) return null;
        if (opts?.onlyIfIncomplete) {
          // Mirrors PostgREST .or('status.in.(analyzing,failed),status.is.null,analysis_results.is.null')
          const matchesPostgrest =
            current.status === 'analyzing' ||
            current.status === 'failed' ||
            current.status == null ||
            current.analysis_results == null;
          if (!matchesPostgrest) return null;
        }
        if (state.updateSkipPersist) {
          return { ...current, status };
        }
        const next: Project = {
          ...current,
          status,
          ...(analysisResults !== undefined ? { analysis_results: analysisResults } : {}),
        };
        state.projects.set(id, next);
        return { ...next };
      },
      deleteProjectDb: async () => {
        state.deleteProjectCalls += 1;
        throw new Error('deleteProjectDb must NOT be called during recovery');
      },
      saveDocAssets: async () => {
        state.saveDocAssetsCalls += 1;
        if (state.saveDocAssetsThrows) throw state.saveDocAssetsThrows;
        state.linkedRecords.docAssets += 2;
      },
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

async function run(): Promise<void> {
  const {
    reSyncProjectAction,
    createAndAnalyzeProjectAction,
    saveProjectAction,
    // eslint-disable-next-line @typescript-eslint/no-require-imports
  } = require('../src/lib/actions') as typeof import('../src/lib/actions');

  origLog('==============================================================================');
  origLog('🧪 Phase 2C-1C-C: Legacy Recovery & Project Detail Auth Suite (24 Cases)');
  origLog('   [1]-[23]: MOCKED CONTRACT tests · [24]: STATIC SOURCE check');
  origLog('==============================================================================');

  // [1] Unauthenticated recovery rejected
  resetState();
  state.authUser = null;
  state.projects.set(PROJ_ID, makeProject({ user_id: USER_A }));
  const r1 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r1.success, false);
  assert.strictEqual(r1.code, 'UNAUTHORIZED');
  assert.strictEqual(state.updateCalls.length, 0);
  assert.strictEqual(state.githubCalls, 0);
  origLog('✅ [1] Mocked contract: unauthenticated recovery rejected cleanly.');

  // [2] Cross-user recovery rejected without leaking existence
  resetState(freshUser('cross-b'));
  state.projects.set(PROJ_ID, makeProject({ user_id: USER_A }));
  const r2 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r2.success, false);
  assert.strictEqual(r2.code, 'NOT_FOUND');
  assert.strictEqual(state.updateCalls.length, 0);
  assert.strictEqual(state.githubCalls, 0);
  assert.strictEqual(state.deleteProjectCalls, 0);
  origLog('✅ [2] Mocked contract: cross-user recovery blocked.');

  // [3] Client-supplied userId property cannot override session identity
  const attackerId = freshUser('attacker');
  resetState(attackerId);
  state.projects.set(PROJ_ID, makeProject({ user_id: USER_A }));
  const r3 = await (reSyncProjectAction as unknown as (id: string, opts: Record<string, unknown>) => ReturnType<typeof reSyncProjectAction>)(
    PROJ_ID,
    { userId: USER_A }
  );
  assert.strictEqual(r3.success, false);
  assert.strictEqual(r3.code, 'NOT_FOUND');
  assert.strictEqual(state.getProjectByIdCalls[0].userId, attackerId);
  assert.strictEqual(state.updateCalls.length, 0);
  origLog('✅ [3] Mocked contract: client-supplied userId ignored; session identity enforced.');

  // [4] DB read error on initial lookup returns READ_ERROR (never NOT_FOUND or delete)
  resetState(freshUser('readerr'));
  state.projects.set(PROJ_ID, makeProject({ user_id: state.authUser!.id }));
  state.getProjectByIdThrows = Object.assign(new Error('SQL syntax secrets_xyz'), { status: 503 });
  const r4 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r4.success, false);
  assert.strictEqual(r4.code, 'READ_ERROR');
  assert.strictEqual(r4.needsRecovery, true);
  assert.ok(!r4.error?.includes('SQL syntax secrets_xyz'));
  assert.strictEqual(state.deleteProjectCalls, 0);
  origLog('✅ [4] Mocked contract: initial DB 503 returns READ_ERROR with zero raw leak or delete.');

  // [5] Slug-only lookup rejected (allowSlugFallback: false)
  resetState(freshUser('noslug'));
  state.projects.set(PROJ_ID, makeProject({ user_id: state.authUser!.id, slug: 'react-legacy01' }));
  const r5 = await reSyncProjectAction('react-legacy01');
  assert.strictEqual(r5.success, false);
  assert.strictEqual(r5.code, 'NOT_FOUND');
  assert.strictEqual(state.getProjectByIdCalls[0].allowSlugFallback, false);
  origLog('✅ [5] Mocked contract: reSyncProjectAction disables slug fallback.');

  // [6] Legacy 'analyzing' project recovered in-place via valid L2 cache
  const u6 = freshUser('l2-ok');
  resetState(u6);
  state.projects.set(PROJ_ID, makeProject({ user_id: u6, status: 'analyzing', analysis_results: undefined }));
  state.l2Cache.set('facebook/react', makeValidL2());
  const r6 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r6.success, true);
  assert.strictEqual(r6.cached, true);
  assert.strictEqual(r6.needsRecovery, false);
  assert.strictEqual(r6.project?.id, PROJ_ID);
  assert.strictEqual(r6.project?.slug, 'react-legacy01');
  assert.strictEqual(r6.project?.webhook_secret, undefined);
  assert.strictEqual(state.githubCalls, 0);
  assert.strictEqual(state.githubFetchLimitCalls, 0);
  assert.strictEqual(state.createProjectCalls, 0);
  assert.strictEqual(state.deleteProjectCalls, 0);
  assert.strictEqual(state.updateCalls[0].onlyIfIncomplete, true);
  assert.strictEqual(state.linkedRecords.releases, 1);
  assert.strictEqual(state.linkedRecords.subscribers, 3);
  assert.strictEqual(state.linkedRecords.memories, 4);
  assert.strictEqual(state.saveDocAssetsCalls, 1);
  origLog('✅ [6] Mocked contract: analyzing row recovered via L2 cache preserving ID & linked records.');

  // [7] Legacy 'failed' project recovered in-place via fresh GitHub analysis on cache miss
  const u7 = freshUser('fresh-fail');
  resetState(u7);
  state.projects.set(PROJ_ID, makeProject({ user_id: u7, status: 'failed', analysis_results: undefined }));
  const r7 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r7.success, true);
  assert.strictEqual(r7.cached, false);
  assert.strictEqual(r7.project?.id, PROJ_ID);
  assert.strictEqual(r7.project?.status, 'completed');
  assert.strictEqual(state.githubCalls, 1);
  assert.strictEqual(state.githubFetchLimitCalls, 1);
  assert.strictEqual(state.createProjectCalls, 0);
  assert.strictEqual(state.deleteProjectCalls, 0);
  origLog('✅ [7] Mocked contract: failed row recovered via fresh GitHub analysis without creating a new row.');

  // [8] Healthy completed project NOT overwritten (absent or non-boolean forceFresh)
  const u8 = freshUser('healthy');
  resetState(u8);
  state.projects.set(PROJ_ID, makeProject({ user_id: u8, status: 'completed', analysis_results: makeValidOutputs() }));
  const r8a = await reSyncProjectAction(PROJ_ID);
  const r8b = await (reSyncProjectAction as unknown as (id: string, opts: Record<string, unknown>) => ReturnType<typeof reSyncProjectAction>)(
    PROJ_ID,
    { forceFresh: 'true' }
  );
  assert.strictEqual(r8a.success, false);
  assert.strictEqual(r8a.code, 'ALREADY_COMPLETED');
  assert.strictEqual(r8a.alreadyCompleted, true);
  assert.strictEqual(r8a.project?.webhook_secret, undefined);
  assert.strictEqual(r8b.code, 'ALREADY_COMPLETED');
  assert.strictEqual(state.githubCalls, 0);
  assert.strictEqual(state.updateCalls.length, 0);
  origLog('✅ [8] Mocked contract: healthy completed project protected against overwrite & non-boolean forceFresh.');

  // [9] Explicit forceFresh: true bypasses L2 cache & preserves healthy row on failure
  const u9 = freshUser('forcefresh');
  resetState(u9);
  const origOutputs = makeValidOutputs({ framework: 'Laravel' });
  state.projects.set(PROJ_ID, makeProject({ user_id: u9, status: 'completed', analysis_results: origOutputs }));
  state.l2Cache.set('facebook/react', makeValidL2());
  state.githubError = new Error('GitHub 429 rate limit exceeded');
  const r9Fail = await reSyncProjectAction(PROJ_ID, { forceFresh: true });
  assert.strictEqual(r9Fail.success, false);
  assert.strictEqual(r9Fail.code, 'ANALYSIS_FAILED');
  assert.strictEqual(state.githubCalls, 1);
  assert.strictEqual(state.updateCalls.length, 0);
  assert.strictEqual(state.projects.get(PROJ_ID)?.status, 'completed');
  assert.strictEqual(state.projects.get(PROJ_ID)?.analysis_results?.framework, 'Laravel');

  state.githubError = null;
  const r9Ok = await reSyncProjectAction(PROJ_ID, { forceFresh: true });
  assert.strictEqual(r9Ok.success, true);
  assert.strictEqual(r9Ok.cached, false);
  assert.strictEqual(state.githubCalls, 2);
  assert.strictEqual(state.updateCalls[0].onlyIfIncomplete, false);
  origLog('✅ [9] Mocked contract: forceFresh bypasses L2 cache & leaves healthy row intact on failure.');

  // [10] GitHub failure on legacy 'analyzing' row marks it 'failed' conditionally (no delete)
  const u10 = freshUser('gh-fail');
  resetState(u10);
  state.projects.set(PROJ_ID, makeProject({ user_id: u10, status: 'analyzing' }));
  state.githubError = new Error('404 Not Found');
  const r10 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r10.success, false);
  assert.strictEqual(r10.code, 'ANALYSIS_FAILED');
  assert.strictEqual(r10.needsRecovery, true);
  assert.strictEqual(state.updateCalls.length, 1);
  assert.strictEqual(state.updateCalls[0].status, 'failed');
  assert.strictEqual(state.updateCalls[0].onlyIfIncomplete, true);
  assert.strictEqual(state.projects.get(PROJ_ID)?.status, 'failed');
  assert.strictEqual(state.deleteProjectCalls, 0);
  origLog('✅ [10] Mocked contract: GitHub failure transitions stuck analyzing row to failed conditionally.');

  // [11] Dedup hits in createAndAnalyzeProjectAction & saveProjectAction emit needsRecovery accurately
  const u11 = freshUser('dedup-flag');
  resetState(u11);
  state.projects.set(PROJ_ID, makeProject({ user_id: u11, status: 'analyzing', analysis_results: undefined }));
  const d1 = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
  const d2 = await saveProjectAction({
    repoUrl: 'https://github.com/facebook/react',
    contextMarkdown: '# ctx',
    mermaidArchitecture: 'graph TD; A-->B;',
    analysis_results: makeValidOutputs(),
  });
  assert.strictEqual(d1.deduplicated, true);
  assert.strictEqual(d1.needsRecovery, true);
  assert.strictEqual(d2.deduplicated, true);
  assert.strictEqual(d2.needsRecovery, true);
  state.projects.set(PROJ_ID, makeProject({ user_id: u11, status: 'completed', analysis_results: makeValidOutputs() }));
  const d3 = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
  assert.strictEqual(d3.deduplicated, true);
  assert.strictEqual(d3.needsRecovery, false);
  origLog('✅ [11] Mocked contract: dedup hits emit needsRecovery=true for incomplete rows and false for healthy.');

  // [12] webhook_secret stripped on error / conflict / alreadyCompleted / success
  const u12 = freshUser('secret-strip');
  resetState(u12);
  state.projects.set(PROJ_ID, makeProject({ user_id: u12, status: 'completed', analysis_results: makeValidOutputs(), webhook_secret: 'whsec_super_secret' }));
  const r12 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual('webhook_secret' in (r12.project || {}), false);
  assert.ok(!JSON.stringify(r12).includes('whsec_super_secret'));
  origLog('✅ [12] Mocked contract: webhook_secret stripped from responses.');

  // [13] Cross-repo / malformed / incomplete / oversized L2 cache rejected (falls back to fresh)
  const u13 = freshUser('bad-l2');
  resetState(u13);
  state.projects.set(PROJ_ID, makeProject({ user_id: u13, status: 'failed' }));
  state.l2Cache.set('facebook/react', makeValidL2('other', 'repo'));
  const r13a = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r13a.success, true);
  assert.strictEqual(r13a.cached, false);
  assert.strictEqual(state.githubCalls, 1);

  state.projects.set(PROJ_ID, makeProject({ user_id: u13, status: 'failed' }));
  state.l2Cache.set('facebook/react', makeValidL2('facebook', 'react', {
    monetizableOutputs: {
      ...makeValidOutputs(),
      onboarding: { ...makeValidOutputs().onboarding, claudeMd: '€'.repeat(700_000), agentsMd: '' },
    },
  }));
  const r13b = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r13b.success, true);
  assert.strictEqual(r13b.cached, false);
  assert.strictEqual(state.githubCalls, 2);
  origLog('✅ [13] Mocked contract: poisoned & >2MB UTF-8 L2 cache rejected and fell back safely.');

  // [14] Post-update persistence read error (503) -> READ_ERROR, zero deleteProjectDb
  const u14 = freshUser('verify-503');
  resetState(u14);
  state.projects.set(PROJ_ID, makeProject({ user_id: u14, status: 'analyzing' }));
  state.l2Cache.set('facebook/react', makeValidL2());
  state.getProjectByIdThrows = Object.assign(new Error('DB timeout internal_detail_xyz'), { status: 503 });
  state.getProjectByIdThrowOnCall = 2; // 1st lookup succeeds; post-update verification fails
  const r14 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r14.success, false);
  assert.strictEqual(r14.code, 'READ_ERROR');
  assert.strictEqual(r14.needsRecovery, true);
  assert.ok(!r14.error?.includes('internal_detail_xyz'));
  assert.strictEqual(state.deleteProjectCalls, 0);
  origLog('✅ [14] Mocked contract: post-update DB 503 returns READ_ERROR with zero deletions.');

  // [15] Post-update verification mismatch -> PERSISTENCE_ERROR, zero deleteProjectDb
  const u15 = freshUser('verify-mismatch');
  resetState(u15);
  state.projects.set(PROJ_ID, makeProject({ user_id: u15, status: 'analyzing' }));
  state.l2Cache.set('facebook/react', makeValidL2());
  state.updateSkipPersist = true; // update pretends to return completed, DB row stays analyzing
  const r15 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r15.success, false);
  assert.strictEqual(r15.code, 'PERSISTENCE_ERROR');
  assert.strictEqual(r15.needsRecovery, true);
  assert.strictEqual(state.deleteProjectCalls, 0);
  origLog('✅ [15] Mocked contract: unverified completion fails loudly with zero deletions.');

  // [16] saveDocAssets failure after verified recovery is non-blocking
  const u16 = freshUser('doc-err');
  resetState(u16);
  state.projects.set(PROJ_ID, makeProject({ user_id: u16, status: 'failed' }));
  state.l2Cache.set('facebook/react', makeValidL2());
  state.saveDocAssetsThrows = new Error('doc_assets down');
  const r16 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r16.success, true);
  assert.strictEqual(r16.project?.status, 'completed');
  assert.strictEqual(state.saveDocAssetsCalls, 1);
  origLog('✅ [16] Mocked contract: doc_assets write failure does not invalidate verified recovery.');

  // [17] monetizableOutputs scrubbed BEFORE saveL2CachedAnalysis on fresh recovery
  const u17 = freshUser('scrub-l2');
  resetState(u17);
  state.projects.set(PROJ_ID, makeProject({ user_id: u17, status: 'failed' }));
  state.githubReadmeSecret = SECRET_TOKEN;
  const r17 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r17.success, true);
  assert.strictEqual(state.saveL2Calls.length, 1);
  assert.ok(!JSON.stringify(state.saveL2Calls[0]).includes(SECRET_TOKEN), 'Secret must be scrubbed before L2 cache save');
  origLog('✅ [17] Mocked contract: L2 cache payload scrubbed prior to saveL2CachedAnalysis.');

  // [18] updateProjectStatus 503 returns safe PERSISTENCE_ERROR without raw DB leak
  const u18 = freshUser('upd-503');
  resetState(u18);
  state.projects.set(PROJ_ID, makeProject({ user_id: u18, status: 'analyzing' }));
  state.l2Cache.set('facebook/react', makeValidL2());
  state.updateThrows = Object.assign(new Error('pg_internal_secret_err'), { status: 503 });
  const r18 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r18.success, false);
  assert.strictEqual(r18.code, 'PERSISTENCE_ERROR');
  assert.ok(!r18.error?.includes('pg_internal_secret_err'));
  origLog('✅ [18] Mocked contract: updateProjectStatus 503 returns safe PERSISTENCE_ERROR.');

  // [19] Action rate limit enforced (6/60s per user)
  const u19 = freshUser('ratelimit');
  resetState(u19);
  state.projects.set(PROJ_ID, makeProject({ user_id: u19, status: 'completed', analysis_results: makeValidOutputs() }));
  for (let i = 0; i < 6; i++) {
    const res = await reSyncProjectAction(PROJ_ID);
    assert.strictEqual(res.code, 'ALREADY_COMPLETED');
  }
  const r19 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r19.success, false);
  assert.strictEqual(r19.code, 'RATE_LIMITED');
  assert.strictEqual(r19.needsRecovery, true);
  origLog('✅ [19] Mocked contract: action rate limit (6/60s) enforced per user.');

  // [20] GitHub fetch hourly limit enforced on cache miss / forceFresh
  const u20 = freshUser('gh-limit');
  resetState(u20);
  state.projects.set(PROJ_ID, makeProject({ user_id: u20, status: 'failed' }));
  state.githubFetchLimitAllowed = false;
  const r20 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r20.success, false);
  assert.strictEqual(r20.code, 'RATE_LIMITED');
  assert.strictEqual(state.githubCalls, 0);
  origLog('✅ [20] Mocked contract: hourly GitHub fetch limit enforced on cache miss.');

  // [21] Concurrent Promise.all recovery: winner completes, loser returns CONFLICT_OR_STALE & never clobbers
  const u21 = freshUser('concurrent');
  resetState(u21);
  state.projects.set(PROJ_ID, makeProject({ user_id: u21, status: 'analyzing', analysis_results: undefined }));
  const [c1, c2] = await Promise.all([
    reSyncProjectAction(PROJ_ID),
    reSyncProjectAction(PROJ_ID),
  ]);
  const outcomes = [c1, c2];
  assert.strictEqual(outcomes.filter((o) => o.success).length, 1, 'Exactly one concurrent recovery should win');
  const loser = outcomes.find((o) => !o.success)!;
  assert.strictEqual(loser.code, 'CONFLICT_OR_STALE');
  assert.strictEqual(loser.alreadyCompleted, true);
  assert.strictEqual(loser.needsRecovery, false);
  assert.strictEqual(loser.project?.webhook_secret, undefined);
  assert.strictEqual(state.projects.get(PROJ_ID)?.status, 'completed');
  // Discloses known limitation: without single-flight lock, both may run GitHub fetch before DB update
  origLog(`✅ [21] Mocked contract: concurrent Promise.all safe at DB write (1 winner, 1 CONFLICT_OR_STALE; githubCalls=${state.githubCalls} reflects no single-flight lock).`);

  // [22] Legacy status='completed' with empty {} analysis_results hits 0-row PostgREST NULL guard cleanly
  const u22 = freshUser('empty-obj');
  resetState(u22);
  state.projects.set(PROJ_ID, makeProject({
    user_id: u22,
    status: 'completed',
    analysis_results: {} as unknown as AnalyzedCodebaseOutputs,
  }));
  const r22 = await reSyncProjectAction(PROJ_ID);
  assert.strictEqual(r22.success, false);
  assert.strictEqual(r22.code, 'PERSISTENCE_ERROR');
  assert.strictEqual(r22.needsRecovery, true);
  assert.strictEqual(state.deleteProjectCalls, 0);
  origLog('✅ [22] Mocked contract: legacy completed+{} row hits PostgREST NULL caveat cleanly without data loss.');

  // [23] Invalid inputs (blank, oversized, non-object options) rejected safely
  resetState(freshUser('invalid'));
  assert.strictEqual((await reSyncProjectAction('   ')).code, 'INVALID_INPUT');
  assert.strictEqual((await reSyncProjectAction('x'.repeat(200))).code, 'INVALID_INPUT');
  assert.strictEqual(
    (await reSyncProjectAction(OTHER_PROJ_ID, [] as unknown as { forceFresh?: boolean })).code,
    'INVALID_INPUT'
  );
  origLog('✅ [23] Mocked contract: invalid projectId and options rejected.');

  // [24] STATIC SOURCE CHECK on ProjectDetailClient.tsx (NOT a jsdom/browser render test)
  const detailPath = path.join(process.cwd(), 'src', 'app', 'dashboard', '[id]', 'ProjectDetailClient.tsx');
  const detailSrc = fs.readFileSync(detailPath, 'utf8');
  assert.ok(!detailSrc.includes('localStorage'), 'ProjectDetailClient must contain ZERO localStorage references');
  assert.ok(detailSrc.includes("type ViewState = 'loading' | 'unauthorized' | 'not_found' | 'load_error' | 'ready'"));
  assert.ok(detailSrc.includes("type RecoveryState = 'idle' | 'recovering' | 'unavailable'"));
  assert.ok(detailSrc.includes('Please sign in to view this project.'), 'Must match authUxUtils.ts trailing period');
  assert.ok(detailSrc.includes('reSyncProjectAction(project.id)'), 'Must recover using persisted project.id (not URL slug)');
  assert.ok(detailSrc.includes('recoveryInFlightRef.current'), 'Must prevent duplicate recovery clicks with ref lock');
  assert.ok(detailSrc.includes('disabled={isRecovering}'), 'Must disable recovery button while recovering');
  assert.ok(detailSrc.includes("res.code !== 'INVALID_INPUT' && res.code !== 'FORBIDDEN'"), 'Must disable retry on permanent invalidity/forbidden');
  assert.ok(detailSrc.includes('if (!isCompleted)'), 'Completed projects must bypass recovery UI and render RepoWorkspaceView cleanly');
  assert.ok(detailSrc.includes('activeProjectIdRef.current !== targetProjectId'), 'Must guard async state updates against stale projectId/unmount races');
  assert.ok(detailSrc.includes('if (authError || !user)'), 'Must fail closed on getUser authError');
  assert.ok(detailSrc.includes('safeNextPath'), 'Must validate projectId before building login next path');
  assert.ok(detailSrc.includes("lowerErr.includes('forbidden')"), 'Must map forbidden errors to non-data not_found view');
  assert.ok(detailSrc.includes('Workspace Analysis Failed') && detailSrc.includes('Workspace Incomplete'));
  assert.ok(!detailSrc.includes('webhook_secret'));
  origLog('✅ [24] Static source check: ProjectDetailClient zero localStorage, distinct states, ref lock & safe copy verified.');

  // Verify captured warnings/errors never leaked synthetic secret or raw DB error strings
  const joinedLogs = capturedLogs.join('\n');
  assert.ok(!joinedLogs.includes(SECRET_TOKEN), 'Logs must not contain synthetic token');
  assert.ok(!joinedLogs.includes('SQL syntax secrets_xyz'), 'Logs must not contain raw DB error text');
  assert.ok(!joinedLogs.includes('pg_internal_secret_err'), 'Logs must not contain raw update error text');

  origLog('==============================================================================');
  origLog('🎉 PHASE 2C-1C-C SUITE PASSED (23 MOCKED CONTRACT + 1 STATIC SOURCE CHECK)');
  origLog('==============================================================================');
}

run().catch((err) => {
  console.warn = origWarn;
  console.error = origError;
  console.error('❌ PHASE 2C-1C-C SUITE FAILED:', err);
  process.exit(1);
}).finally(() => {
  console.warn = origWarn;
  console.error = origError;
});
