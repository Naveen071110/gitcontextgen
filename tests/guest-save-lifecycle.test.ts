Object.assign(process.env, {
  NODE_ENV: 'test',
  ALLOW_TEST_HEADERS: 'true',
});

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import Module from 'module';
import type { Project, AnalyzedCodebaseOutputs, RepositoryAnalysisResult } from '../src/lib/types';

// ---------------------------------------------------------------------------
// Test harness state (strictly local unit/contract mocks — NOT live Supabase/OAuth)
// ---------------------------------------------------------------------------
type MockUser = { id: string; email: string } | null;

const state: {
  user: MockUser;
  authGetUserError: Error | null;
  exchangeError: { message: string } | null;
  exchangeThrows: Error | null;
  createClientThrows: Error | null;
  projects: Map<string, Project>;
  l2Cache: Map<string, unknown>;
  l2WriteThrows: Error | null;
  docAssetsWriteThrows: Error | null;
  docAssetsWrites: Array<{ projectId: string; ctx: string; arch: string }>;
  createProjectMode: 'normal' | 'spoof_minimal_fallback' | 'throw_23505_existing' | 'throw_503' | 'throw_23505_no_row';
  githubMode: 'ok' | 'fail_404' | 'fail_rate_limit';
  githubFetchCount: number;
  limitAllowed: boolean;
  limitError: string | undefined;
  deleteCalls: string[];
  createProjectCalls: number;
  lastCreatedPayload: any;
  getProjectByIdCalls: string[];
  l2ReadCalls: number;
  l2WriteCalls: number;
  concurrentWinnerRepo: { userId: string; repoUrl: string; id: string; slug: string } | null;
  nextRateUserSeed: number;
} = {
  user: null,
  authGetUserError: null,
  exchangeError: null,
  exchangeThrows: null,
  createClientThrows: null,
  projects: new Map(),
  l2Cache: new Map(),
  l2WriteThrows: null,
  docAssetsWriteThrows: null,
  docAssetsWrites: [],
  createProjectMode: 'normal',
  githubMode: 'ok',
  githubFetchCount: 0,
  limitAllowed: true,
  limitError: undefined,
  deleteCalls: [],
  createProjectCalls: 0,
  lastCreatedPayload: null,
  getProjectByIdCalls: [],
  l2ReadCalls: 0,
  l2WriteCalls: 0,
  concurrentWinnerRepo: null,
  nextRateUserSeed: 1,
};

function makeValidOutputs(framework = 'Next.js'): AnalyzedCodebaseOutputs {
  return {
    framework: framework as AnalyzedCodebaseOutputs['framework'],
    onboarding: {
      claudeMd: '# CLAUDE.md\nSample project context.',
      agentsMd: '# AGENTS.md\nSample agent instructions.',
      devCommands: ['npm run dev', 'npm test'],
      stylingStandards: 'Tailwind CSS',
      componentRules: 'Keep components pure',
    },
    cursorRules: [{ filename: 'project-rules.mdc', content: 'Rule body', framework }],
    architecture: {
      mermaidGraph: 'graph TD; A-->B;',
      flowchartNodes: [{ id: 'A', label: 'App', type: 'service' }],
    },
    clientHandoffReport: {
      title: 'Summary',
      summary: 'Completed analysis.',
      categories: { newFeatures: ['Feature A'], securityMaintenance: [], userExperience: [] },
      markdown: '# Summary\nCompleted analysis.',
    },
    defaultBranch: 'main',
    fileTreeSummary: 'src/index.ts\npackage.json',
    analysisEngine: 'local',
    deepseekEnhanced: false,
  };
}

function makeValidL2Result(owner: string, repo: string): RepositoryAnalysisResult {
  const outputs = makeValidOutputs('Next.js');
  return {
    repoUrl: `https://github.com/${owner}/${repo}`,
    owner,
    repo,
    defaultBranch: 'main',
    fileTreeSummary: 'src/app/page.tsx\npackage.json',
    contextMarkdown: outputs.onboarding.claudeMd,
    mermaidArchitecture: outputs.architecture.mermaidGraph,
    analyzedAt: new Date().toISOString(),
    commitSha: 'abc1234',
    totalFiles: 12,
    skippedFilesCount: 2,
    sanitizedSecretsCount: 0,
    sanitizedSecretTypes: [],
    licenseSpdx: 'MIT',
    vulnerabilityCount: 0,
    criticalVulnerabilityCount: 0,
    monetizableOutputs: outputs,
    analysisEngine: 'local',
    deepseekEnhanced: false,
  };
}

function freshUser(label: string): string {
  const id = `usr_${label}_${state.nextRateUserSeed++}`;
  state.user = { id, email: `${id}@example.test` };
  return id;
}

function resetState() {
  state.user = null;
  state.authGetUserError = null;
  state.exchangeError = null;
  state.exchangeThrows = null;
  state.createClientThrows = null;
  state.projects.clear();
  state.l2Cache.clear();
  state.l2WriteThrows = null;
  state.docAssetsWriteThrows = null;
  state.docAssetsWrites = [];
  state.createProjectMode = 'normal';
  state.githubMode = 'ok';
  state.githubFetchCount = 0;
  state.limitAllowed = true;
  state.limitError = undefined;
  state.deleteCalls = [];
  state.createProjectCalls = 0;
  state.lastCreatedPayload = null;
  state.getProjectByIdCalls = [];
  state.l2ReadCalls = 0;
  state.l2WriteCalls = 0;
  state.concurrentWinnerRepo = null;
}

// Intercept internal modules via Node Module._load BEFORE requiring route/actions under test.
const origLoad = (Module as unknown as { _load: (...args: any[]) => any })._load;
const repoRoot = path.resolve(__dirname, '..');
const supabaseServerPath = path.resolve(repoRoot, 'src/lib/supabase/server.ts').toLowerCase();
const dbPath = path.resolve(repoRoot, 'src/lib/db.ts').toLowerCase();
const entitlementsPath = path.resolve(repoRoot, 'src/lib/entitlements.ts').toLowerCase();
const githubPath = path.resolve(repoRoot, 'src/lib/github.ts').toLowerCase();
const osvPath = path.resolve(repoRoot, 'src/lib/integrations/osv.ts').toLowerCase();
const krokiPath = path.resolve(repoRoot, 'src/lib/integrations/kroki.ts').toLowerCase();
const quickchartPath = path.resolve(repoRoot, 'src/lib/integrations/quickchart.ts').toLowerCase();
const headersPath = 'next/headers';

function resolveTarget(request: string, parent: any): string {
  if (request.startsWith('@/')) {
    return path.resolve(repoRoot, 'src', request.slice(2)).toLowerCase();
  }
  if (request.startsWith('.') && parent?.filename) {
    return path.resolve(path.dirname(parent.filename), request).toLowerCase();
  }
  return request.toLowerCase();
}

const stripExt = (p: string) => p.replace(/\.(?:ts|tsx|js|mjs)$/, '');

const mockSupabaseServer = {
  createClient: async () => {
    if (state.createClientThrows) throw state.createClientThrows;
    return {
      auth: {
        exchangeCodeForSession: async () => {
          if (state.exchangeThrows) throw state.exchangeThrows;
          return { error: state.exchangeError };
        },
        getUser: async () => ({
          data: { user: state.user },
          error: state.authGetUserError,
        }),
      },
    };
  },
  createAdminClient: () => {
    throw new Error('SECURITY: createAdminClient() must NOT be called by thin callback or mocked test path');
  },
  isSupabaseConfigured: () => true,
};

const realGithub = origLoad.call(Module, path.resolve(repoRoot, 'src/lib/github.ts'), module, false);
const mockGithub = {
  ...realGithub,
  fetchGitHubRepoDetails: async (owner: string, repo: string) => {
    state.githubFetchCount++;
    if (state.githubMode === 'fail_404') {
      throw new Error(`Private repositories aren't supported yet, or "${owner}/${repo}" was not found.`);
    }
    if (state.githubMode === 'fail_rate_limit') {
      throw new Error('GitHub API rate limit exceeded (429). Please retry in a few minutes.');
    }
    return {
      owner,
      repo,
      defaultBranch: 'main',
      fileTreeSummary: 'src/index.ts\npackage.json',
      readmeContent: `# ${repo}\nExample readme`,
      manifestContent: JSON.stringify({ name: repo, dependencies: { next: '16.5.3' } }),
      parsedDependencies: ['next'],
      ecosystem: 'npm',
      recentCommits: [{ sha: 'deadbeef1234', message: 'init' }],
      totalFiles: 2,
      skippedFilesCount: 0,
      sanitizedSecretsCount: 0,
      sanitizedSecretTypes: [],
      licenseSpdx: 'MIT',
    };
  },
};

const mockDb = {
  getUserProjects: async (userId: string) =>
    Array.from(state.projects.values()).filter((p) => p.user_id === userId),
  getProjectById: async (projectId: string, userId: string) => {
    state.getProjectByIdCalls.push(projectId);
    const p = state.projects.get(projectId);
    return p && p.user_id === userId ? { ...p } : null;
  },
  getUserSubscriptionDb: async () => null,
  getL2CachedAnalysis: async (owner: string, repo: string) => {
    state.l2ReadCalls++;
    return state.l2Cache.get(`${owner}/${repo}`.toLowerCase()) ?? null;
  },
  saveL2CachedAnalysis: async (owner: string, repo: string, data: unknown) => {
    state.l2WriteCalls++;
    if (state.l2WriteThrows) throw state.l2WriteThrows;
    state.l2Cache.set(`${owner}/${repo}`.toLowerCase(), data);
  },
  createProject: async (payload: any) => {
    state.createProjectCalls++;
    state.lastCreatedPayload = payload;
    if (state.createProjectMode === 'throw_503') {
      const err = new Error('Database service unavailable.') as Error & { status?: number };
      err.status = 503;
      throw err;
    }
    if (state.createProjectMode === 'throw_23505_existing' && state.concurrentWinnerRepo) {
      const w = state.concurrentWinnerRepo;
      state.projects.set(w.id, {
        id: w.id,
        user_id: w.userId,
        repo_name: w.repoUrl.replace('https://github.com/', ''),
        repo_url: w.repoUrl,
        slug: w.slug,
        status: 'completed',
        analysis_results: makeValidOutputs(),
        branding_color: '#6366f1',
        audience_tone: 'technical',
      });
      const err = new Error('duplicate key value violates unique constraint') as Error & { code?: string };
      err.code = '23505';
      throw err;
    }
    if (state.createProjectMode === 'throw_23505_no_row') {
      const err = new Error('duplicate key value violates unique constraint') as Error & { code?: string };
      err.code = '23505';
      throw err;
    }
    const id = `proj_${state.createProjectCalls}_${Date.now()}`;
    if (state.createProjectMode === 'spoof_minimal_fallback') {
      // Simulate real db.ts:187-211: stores minimal row WITHOUT analysis_results, returns spoofed completed object
      state.projects.set(id, {
        id,
        user_id: payload.user_id,
        repo_url: payload.repo_url,
        slug: payload.slug,
        status: 'completed',
        analysis_results: undefined,
        branding_color: payload.branding_color || '#6366f1',
        audience_tone: 'technical',
      });
      return {
        id,
        user_id: payload.user_id,
        repo_name: payload.repo_name,
        repo_url: payload.repo_url,
        slug: payload.slug,
        status: payload.status,
        analysis_results: payload.analysis_results, // spoofed!
        branding_color: payload.branding_color || '#6366f1',
        audience_tone: 'technical',
      };
    }
    const stored: Project = {
      id,
      user_id: payload.user_id,
      repo_name: payload.repo_name,
      repo_url: payload.repo_url,
      slug: payload.slug,
      status: payload.status,
      analysis_results: payload.analysis_results,
      branding_color: payload.branding_color || '#6366f1',
      audience_tone: payload.audience_tone || 'technical',
      created_at: new Date().toISOString(),
    };
    state.projects.set(id, stored);
    return { ...stored };
  },
  deleteProjectDb: async (projectId: string, userId: string) => {
    state.deleteCalls.push(projectId);
    const p = state.projects.get(projectId);
    if (p && p.user_id === userId) {
      state.projects.delete(projectId);
      return true;
    }
    return false;
  },
  saveDocAssets: async (projectId: string, ctx: string, arch: string) => {
    if (state.docAssetsWriteThrows) throw state.docAssetsWriteThrows;
    state.docAssetsWrites.push({ projectId, ctx, arch });
  },
  getDocAssets: async () => [],
  getReleases: async () => [],
  addReleaseDb: async () => null,
  getSubscribers: async () => [],
  addSubscriberDb: async () => null,
  getProjectMemoriesDb: async () => [],
  addProjectMemoryDb: async () => null,
  deleteProjectMemoryDb: async () => true,
  listMcpTokensDb: async () => [],
  createMcpTokenDb: async () => { throw new Error('unused'); },
  revokeMcpTokenDb: async () => true,
};

const mockEntitlements = {
  validateRepoCreationLimit: async () => ({
    allowed: state.limitAllowed,
    currentCount: state.projects.size,
    limit: state.limitAllowed ? 5 : 1,
    tier: 'FREE',
    error: state.limitError,
  }),
  getUserEntitlements: async () => ({
    tier: 'FREE',
    isActive: true,
    maxRepos: 1,
    currentRepoCount: state.projects.size,
    canCreateRepo: state.limitAllowed,
  }),
};

(Module as unknown as { _load: (...args: any[]) => any })._load = function (
  request: string,
  parent: any,
  isMain: boolean
) {
  if (request === headersPath) {
    return { headers: async () => new Map<string, string>() };
  }
  const resolved = stripExt(resolveTarget(request, parent));
  if (resolved === stripExt(supabaseServerPath)) return mockSupabaseServer;
  if (resolved === stripExt(dbPath)) return mockDb;
  if (resolved === stripExt(entitlementsPath)) return mockEntitlements;
  if (resolved === stripExt(githubPath)) return mockGithub;
  if (resolved === stripExt(osvPath)) {
    return { auditPackageVulnerabilities: async () => ({ totalVulnerabilities: 0, criticalCount: 0 }) };
  }
  if (resolved === stripExt(krokiPath)) {
    return { generateKrokiDiagramUrls: () => ({ svgUrl: '', pngUrl: '', embedMarkdown: '' }) };
  }
  if (resolved === stripExt(quickchartPath)) {
    return { generateReadinessRadarChartUrl: () => '' };
  }
  return origLoad.call(this, request, parent, isMain);
};

// Require modules AFTER stubs are registered
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { GET: callbackGet } = require('../src/app/auth/callback/route') as typeof import('../src/app/auth/callback/route');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { saveProjectAction, createAndAnalyzeProjectAction } = require('../src/lib/actions') as typeof import('../src/lib/actions');

async function runSuite() {
  console.log('='.repeat(74));
  console.log('🧪 Phase 2C-1B: Zero-Write Guest-Save Lifecycle Suite (Mocked Contracts)');
  console.log('='.repeat(74));

  const callbackSrc = fs.readFileSync(path.join(repoRoot, 'src/app/auth/callback/route.ts'), 'utf8');
  const dashboardSrc = fs.readFileSync(path.join(repoRoot, 'src/app/dashboard/DashboardClient.tsx'), 'utf8');
  const actionsSrc = fs.readFileSync(path.join(repoRoot, 'src/lib/actions.ts'), 'utf8');

  // [1] Zero-write callback static (code-only, comments stripped) & runtime invariants
  const callbackCodeOnly = callbackSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const forbidden of [
    'createAdminClient',
    'createProject',
    'getUserProjects',
    'validateRepoCreationLimit',
    'saveDocAssets',
    'fetchGitHubRepoDetails',
    'analyzeCodebase',
    'analyzeRepositoryAction',
    'error_description',
    "status: 'analyzing'",
  ]) {
    assert.ok(!callbackCodeOnly.includes(forbidden), `callback/route.ts executable code must NOT contain ${forbidden}`);
  }
  console.log('✅ PASS [1]: Zero-write callback executable invariants verified.');

  // [2] Successful OAuth callback without save params
  resetState();
  {
    const res = await callbackGet(new Request('https://internal.local/auth/callback?code=ok_code&next=%2Fdashboard%3Ftab%3Drepos'));
    const loc = new URL(res.headers.get('location') || '');
    assert.strictEqual(loc.pathname, '/dashboard');
    assert.strictEqual(loc.searchParams.get('tab'), 'repos');
    assert.strictEqual(state.createProjectCalls, 0);
  }
  console.log('✅ PASS [2]: Successful OAuth callback redirects cleanly with zero DB writes.');

  // [3] OAuth access_denied & untrusted error_description suppressed
  resetState();
  {
    const res = await callbackGet(
      new Request('https://internal.local/auth/callback?error=access_denied&error_description=%3Cscript%3Ealert(1)%3C/script%3E&save_owner=facebook&save_repo=react&next=%2Ffacebook%2Freact')
    );
    const loc = new URL(res.headers.get('location') || '');
    assert.strictEqual(loc.pathname, '/auth/login');
    assert.strictEqual(loc.searchParams.get('error'), 'access_denied');
    assert.ok(!loc.toString().includes('script'), 'Must not reflect error_description');
    assert.strictEqual(loc.searchParams.get('save_owner'), 'facebook');
    assert.strictEqual(loc.searchParams.get('save_repo'), 'react');
    assert.strictEqual(loc.searchParams.get('next'), '/facebook/react');
    assert.strictEqual(state.createProjectCalls, 0);
  }
  console.log('✅ PASS [3]: OAuth access_denied mapped safely with params preserved and error_description dropped.');

  // [4] Missing code preserves valid save params and rejects evil next
  resetState();
  {
    const res = await callbackGet(
      new Request('https://internal.local/auth/callback?save_owner=vercel&save_repo=next.js&next=//evil.com')
    );
    const loc = new URL(res.headers.get('location') || '');
    assert.strictEqual(loc.pathname, '/auth/login');
    assert.strictEqual(loc.searchParams.get('error'), 'Could not authenticate with GitHub');
    assert.strictEqual(loc.searchParams.get('next'), null);
    assert.strictEqual(loc.searchParams.get('save_owner'), 'vercel');
    assert.strictEqual(loc.searchParams.get('save_repo'), 'next.js');
    assert.strictEqual(state.createProjectCalls, 0);
  }
  console.log('✅ PASS [4]: Missing code redirects safely and strips open-redirect next.');

  // [5] Failed code exchange (returned error AND thrown exception)
  resetState();
  state.exchangeError = { message: 'secret_internal_provider_error' };
  {
    const res = await callbackGet(
      new Request('https://internal.local/auth/callback?code=bad&save_owner=facebook&save_repo=react')
    );
    const loc = new URL(res.headers.get('location') || '');
    assert.strictEqual(loc.pathname, '/auth/login');
    assert.strictEqual(loc.searchParams.get('error'), 'Could not authenticate with GitHub');
    assert.ok(!loc.toString().includes('secret_internal_provider_error'));
    assert.strictEqual(loc.searchParams.get('save_owner'), 'facebook');
  }
  resetState();
  state.exchangeThrows = new Error('network_stack_trace');
  {
    const res = await callbackGet(
      new Request('https://internal.local/auth/callback?code=boom&save_owner=facebook&save_repo=react')
    );
    const loc = new URL(res.headers.get('location') || '');
    assert.strictEqual(loc.pathname, '/auth/login');
    assert.strictEqual(loc.searchParams.get('error'), 'server_error');
    assert.ok(!loc.toString().includes('network_stack_trace'));
    assert.strictEqual(loc.searchParams.get('save_repo'), 'react');
  }
  console.log('✅ PASS [5]: Failed & thrown code exchange handled without unhandled 500 or raw leak.');

  // [6] Valid save params survive OAuth into explicit confirm_save state (zero writes)
  resetState();
  {
    const res = await callbackGet(
      new Request('https://internal.local/auth/callback?code=ok&save_owner=facebook&save_repo=react&next=%2Fdashboard')
    );
    const loc = new URL(res.headers.get('location') || '');
    assert.strictEqual(loc.pathname, '/dashboard');
    assert.strictEqual(loc.searchParams.get('save_status'), 'confirm_save');
    assert.strictEqual(loc.searchParams.get('save_owner'), 'facebook');
    assert.strictEqual(loc.searchParams.get('save_repo'), 'react');
    assert.strictEqual(state.createProjectCalls, 0);
  }
  console.log('✅ PASS [6]: Valid save params redirect to confirm_save with zero DB writes.');

  // [7] Malformed and partial save params produce explicit invalid_repo state
  resetState();
  for (const qs of [
    'code=ok&save_owner=only-owner',
    'code=ok&save_repo=only-repo',
    'code=ok&save_owner=%20%20',
    'code=ok&save_owner=bad/owner&save_repo=react',
    'code=ok&save_owner=facebook&save_repo=..',
  ]) {
    const res = await callbackGet(new Request(`https://internal.local/auth/callback?${qs}`));
    const loc = new URL(res.headers.get('location') || '');
    assert.strictEqual(loc.pathname, '/dashboard');
    assert.strictEqual(loc.searchParams.get('save_status'), 'invalid_repo', `Expected invalid_repo for ${qs}`);
    assert.strictEqual(loc.searchParams.get('save_owner'), null);
    assert.strictEqual(loc.searchParams.get('save_repo'), null);
  }
  console.log('✅ PASS [7]: Malformed and partial save params emit save_status=invalid_repo.');

  // [8, 9, 10] Dashboard explicit confirmation, no auto-save on mount, double-click lock, honest status badges
  assert.ok(dashboardSrc.includes('ALLOWED_SAVE_STATUS_SET'), 'Dashboard must allowlist save_status');
  assert.ok(dashboardSrc.includes("status === 'confirm_save'"), 'Dashboard must explicitly handle confirm_save');
  assert.ok(dashboardSrc.includes('confirmSaveInFlightRef.current'), 'Dashboard must enforce ref double-click lock');
  assert.ok(dashboardSrc.includes('createInFlightRef.current'), 'Dashboard New form must enforce ref double-click lock');
  assert.ok(dashboardSrc.includes('onClick={handleConfirmPendingSave}'), 'Save must be click-triggered');
  const useEffectMatch = dashboardSrc.match(/useEffect\(\(\) => \{[\s\S]*?\}, \[router, loadProjects\]\);/);
  assert.ok(useEffectMatch && !useEffectMatch[0].includes('createAndAnalyzeProjectAction'), 'useEffect must NOT auto-save on mount');
  assert.ok(dashboardSrc.includes("project.status === 'completed' && hasUsableSnapshot(project)"), 'Ready badge must require completed + snapshot');
  assert.ok(!dashboardSrc.includes('<Loader2 className="w-2.5 h-2.5 animate-spin" /> Analyzing'), 'Dashboard must not show infinite Analyzing spinner');
  assert.ok(dashboardSrc.includes('setProjects([]);') && dashboardSrc.includes('setProjectsLoadFailed(true);'), 'Server failure must hide stale localStorage rows');
  assert.ok(!dashboardSrc.includes('reSyncProjectAction'), 'reSyncProjectAction must stay deferred out of DashboardClient');
  assert.ok(actionsSrc.includes('export async function reSyncProjectAction'), 'Phase 2C-1C-C authorized reSyncProjectAction in actions.ts');
  console.log('✅ PASS [8-10]: Dashboard explicit confirm, no mount auto-save, double-click locks & honest badges verified.');

  // [11] Existing project deduplication (canonical owner/repo casing & .git suffix)
  resetState();
  {
    const uid = freshUser('dedup');
    state.limitAllowed = false; // Even at tier limit, re-saving an already-owned repo succeeds via dedup!
    state.projects.set('existing_1', {
      id: 'existing_1',
      user_id: uid,
      repo_name: 'facebook/react',
      repo_url: 'https://github.com/facebook/react',
      slug: 'react-orig',
      status: 'completed',
      analysis_results: makeValidOutputs(),
      branding_color: '#6366f1',
    });
    const res = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/Facebook/React.git' });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.deduplicated, true);
    assert.strictEqual(res.project?.id, 'existing_1');
    assert.strictEqual(state.createProjectCalls, 0);
    assert.strictEqual(state.githubFetchCount, 0);
  }
  console.log('✅ PASS [11]: Canonical duplicate repo returned without creating duplicate or hitting GitHub/limit.');

  // [12] Concurrent duplicate / Postgres 23505 recovery
  resetState();
  {
    const uid = freshUser('race');
    state.l2Cache.set('facebook/react', makeValidL2Result('facebook', 'react'));
    state.createProjectMode = 'throw_23505_existing';
    state.concurrentWinnerRepo = {
      userId: uid,
      repoUrl: 'https://github.com/facebook/react',
      id: 'race_winner_1',
      slug: 'react-win',
    };
    const res = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.deduplicated, true);
    assert.strictEqual(res.project?.id, 'race_winner_1');

    // Also test 23505 when no readable row appears -> must NOT fake success
    state.projects.clear();
    state.createProjectMode = 'throw_23505_no_row';
    const res2 = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(res2.success, false);
  }
  console.log('✅ PASS [12]: Concurrent 23505 recovers to existing row and refuses false success when row absent.');

  // [13] Valid L2 cache reuse (zero GitHub fetch, flattened shape persisted & verified)
  resetState();
  {
    const uid = freshUser('l2hit');
    state.l2Cache.set('facebook/react', makeValidL2Result('facebook', 'react'));
    const res = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.cached, true);
    assert.strictEqual(res.deduplicated, false);
    assert.strictEqual(state.githubFetchCount, 0, 'L2 cache hit must bypass GitHub fetch');
    assert.strictEqual(state.getProjectByIdCalls.length, 1, 'Persistence must be verified via getProjectById');
    assert.strictEqual(res.project?.user_id, uid);
    assert.strictEqual(res.project?.status, 'completed');
    assert.strictEqual(res.project?.analysis_results?.fileTreeSummary, 'src/app/page.tsx\npackage.json');
  }
  console.log('✅ PASS [13]: Valid L2 cache reused cleanly with zero GitHub fetch and verified persistence.');

  // [14] Invalid / wrong-repo / oversized L2 cache falls back safely to supported analysis path
  resetState();
  {
    freshUser('l2bad');
    state.l2Cache.set('facebook/react', { owner: 'other', repo: 'poison', monetizableOutputs: makeValidOutputs() });
    const res = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.cached, false);
    assert.strictEqual(state.githubFetchCount, 1, 'Cross-repo poisoned cache must fall back to fresh analysis');
  }
  resetState();
  {
    freshUser('l2malformed');
    state.l2Cache.set('facebook/react', { owner: 'facebook', repo: 'react', monetizableOutputs: { framework: 'Next.js' } });
    const res = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.cached, false);
    assert.strictEqual(state.githubFetchCount, 1, 'Malformed cache must fall back to fresh analysis');
  }
  console.log('✅ PASS [14]: Poisoned & malformed L2 cache entries safely fell back to fresh analysis.');

  // [15] L2 cache write failure & doc_assets write failure do NOT invalidate verified saved project
  resetState();
  {
    freshUser('cachewritefail');
    state.l2WriteThrows = new Error('cache_store down');
    state.docAssetsWriteThrows = new Error('doc_assets down');
    const res = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/vercel/next.js' });
    assert.strictEqual(res.success, true);
    assert.strictEqual(state.l2WriteCalls, 1);
    assert.strictEqual(res.project?.status, 'completed');
  }
  console.log('✅ PASS [15]: Cache write and doc_assets failures did not invalidate verified saved project.');

  // [16] Analysis failure does not create a project row
  resetState();
  {
    freshUser('ghfail');
    state.githubMode = 'fail_404';
    const res = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/missing/repo' });
    assert.strictEqual(res.success, false);
    assert.strictEqual(state.createProjectCalls, 0);
    assert.strictEqual(state.projects.size, 0);
  }
  console.log('✅ PASS [16]: Analysis failure created zero project rows.');

  // [17] DB insert failure & spoofed minimal-column fallback cannot produce false success
  resetState();
  {
    freshUser('dbfail');
    state.l2Cache.set('facebook/react', makeValidL2Result('facebook', 'react'));
    state.createProjectMode = 'throw_503';
    const res = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(res.success, false);
  }
  resetState();
  {
    freshUser('spoofcatch');
    state.l2Cache.set('facebook/react', makeValidL2Result('facebook', 'react'));
    state.createProjectMode = 'spoof_minimal_fallback';
    const res = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(res.success, false, 'Spoofed minimal-column fallback MUST be rejected');
    assert.strictEqual(state.deleteCalls.length, 1, 'Incomplete fallback row must be cleaned up');
    assert.strictEqual(state.projects.size, 0, 'No orphaned minimal fallback row may remain');
  }
  console.log('✅ PASS [17]: DB 503 and spoofed minimal-column fallback caught by getProjectById() and cleaned up.');

  // [18] Empty completed snapshot rejected by saveProjectAction
  resetState();
  {
    freshUser('emptysnap');
    const res = await saveProjectAction({
      repoUrl: 'https://github.com/facebook/react',
      contextMarkdown: '',
      mermaidArchitecture: '',
      status: 'completed',
    });
    assert.strictEqual(res.success, false);
    assert.strictEqual(state.createProjectCalls, 0);

    const res2 = await saveProjectAction({
      repoUrl: 'https://github.com/facebook/react',
      contextMarkdown: '# ctx',
      mermaidArchitecture: 'graph TD; A-->B;',
      analysis_results: {} as AnalyzedCodebaseOutputs,
    });
    assert.strictEqual(res2.success, false);
    assert.strictEqual(state.createProjectCalls, 0);
  }
  console.log('✅ PASS [18]: Empty/missing completed snapshot rejected by saveProjectAction.');

  // [19] Client-supplied 'analyzing' status rejected by saveProjectAction
  resetState();
  {
    freshUser('noanalyzing');
    const res = await saveProjectAction({
      repoUrl: 'https://github.com/facebook/react',
      contextMarkdown: '# ctx',
      mermaidArchitecture: 'graph TD; A-->B;',
      status: 'analyzing',
      analysis_results: makeValidOutputs(),
    });
    assert.strictEqual(res.success, false);
    assert.strictEqual(state.createProjectCalls, 0);
  }
  console.log('✅ PASS [19]: Client-supplied status="analyzing" rejected by saveProjectAction.');

  // [20] Unauthorized saves rejected across both actions
  resetState();
  {
    state.user = null;
    const r1 = await createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    const r2 = await saveProjectAction({
      repoUrl: 'https://github.com/facebook/react',
      contextMarkdown: '# ctx',
      mermaidArchitecture: 'graph TD; A-->B;',
      analysis_results: makeValidOutputs(),
    });
    assert.strictEqual(r1.success, false);
    assert.ok(r1.error?.toLowerCase().includes('unauthorized'));
    assert.strictEqual(r2.success, false);
    assert.ok(r2.error?.toLowerCase().includes('unauthorized'));
    assert.strictEqual(state.createProjectCalls, 0);
  }
  console.log('✅ PASS [20]: Unauthorized saves rejected cleanly.');

  console.log('\n' + '='.repeat(74));
  console.log('🎉 PHASE 2C-1B SUITE PASSED (20/20 MOCKED/CONTRACT SCENARIOS)');
  console.log('='.repeat(74));
}

runSuite().catch((err) => {
  console.error('❌ Guest-Save Lifecycle Suite Failed:', err);
  process.exit(1);
});
