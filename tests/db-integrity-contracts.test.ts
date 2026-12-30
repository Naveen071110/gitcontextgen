Object.assign(process.env, {
  NODE_ENV: 'test',
  ALLOW_TEST_HEADERS: 'true',
});

import assert from 'assert';
import Module from 'module';
import path from 'path';
import type { Project, AnalyzedCodebaseOutputs, RepositoryAnalysisResult } from '../src/lib/types';

// ---------------------------------------------------------------------------
// Phase 2C-1C-B: Database Integrity & Persistence Contract Suite
// NOTE: All Supabase/PostgREST tests below are MOCKED CONTRACT TESTS using an
// accurate chained query-builder simulator — NOT live PostgreSQL integration tests.
// ---------------------------------------------------------------------------

const VALID_UUID = '11111111-2222-4333-8444-555555555555';
const OTHER_UUID = '99999999-8888-4777-8666-555555555555';
const USER_A = 'usr_alice_contract_1';
const USER_B = 'usr_bob_contract_2';
const UTF8_ENCODER = new TextEncoder();

interface QueryRecord {
  table: string;
  op: 'select' | 'insert' | 'update' | 'delete';
  filters: Array<{ kind: 'eq' | 'or'; col?: string; val?: unknown; expr?: string }>;
  selectCols?: string;
  payload?: unknown;
}

interface SbResult {
  data: any;
  error: { code?: string; message?: string; details?: string } | null;
}

const sbState: {
  user: { id: string; email: string } | null;
  queries: QueryRecord[];
  rows: Project[];
  insertError: { code?: string; message?: string; details?: string } | null;
  selectIdError: { code?: string; message?: string } | null;
  selectSlugError: { code?: string; message?: string } | null;
  updateError: { code?: string; message?: string } | null;
  deleteError: { code?: string; message?: string } | null;
  insertCount: number;
  omitFieldsOnInsert: boolean;
  insertThrows: Error | null;
  returnNullOnInsert: boolean;
} = {
  user: null,
  queries: [],
  rows: [],
  insertError: null,
  selectIdError: null,
  selectSlugError: null,
  updateError: null,
  deleteError: null,
  insertCount: 0,
  omitFieldsOnInsert: false,
  insertThrows: null,
  returnNullOnInsert: false,
};

function resetSb() {
  sbState.user = { id: USER_A, email: 'alice@example.test' };
  sbState.queries = [];
  sbState.rows = [];
  sbState.insertError = null;
  sbState.selectIdError = null;
  sbState.selectSlugError = null;
  sbState.updateError = null;
  sbState.deleteError = null;
  sbState.insertCount = 0;
  sbState.omitFieldsOnInsert = false;
  sbState.insertThrows = null;
  sbState.returnNullOnInsert = false;
}

function matchesOrIncomplete(row: Project, expr: string): boolean {
  if (!expr.includes('status.in.(analyzing,failed)')) return false;
  return (
    row.status === 'analyzing' ||
    row.status === 'failed' ||
    row.status == null ||
    row.analysis_results == null
  );
}

function createFakeQueryBuilder(table: string) {
  const rec: QueryRecord = { table, op: 'select', filters: [] };

  const execute = async (mode: 'single' | 'maybeSingle' | 'list'): Promise<SbResult> => {
    sbState.queries.push(rec);
    if (table !== 'projects') return { data: mode === 'list' ? [] : null, error: null };

    if (rec.op === 'insert') {
      sbState.insertCount++;
      if (sbState.insertThrows) throw sbState.insertThrows;
      if (sbState.insertError) return { data: null, error: sbState.insertError };
      if (sbState.returnNullOnInsert) return { data: null, error: null };
      const p = rec.payload as Record<string, any>;
      const stored: Project = {
        id: VALID_UUID,
        user_id: p.user_id,
        repo_name: sbState.omitFieldsOnInsert ? undefined : p.repo_name,
        repo_url: p.repo_url,
        slug: p.slug,
        status: sbState.omitFieldsOnInsert ? undefined : p.status,
        analysis_results: sbState.omitFieldsOnInsert ? undefined : p.analysis_results ?? undefined,
        branding_color: p.branding_color,
        audience_tone: p.audience_tone,
        webhook_secret: p.webhook_secret,
        created_at: new Date().toISOString(),
      };
      sbState.rows.push(stored);
      return { data: { ...stored }, error: null };
    }

    const eqId = rec.filters.find((f) => f.kind === 'eq' && f.col === 'id')?.val;
    const eqSlug = rec.filters.find((f) => f.kind === 'eq' && f.col === 'slug')?.val;
    const eqUser = rec.filters.find((f) => f.kind === 'eq' && f.col === 'user_id')?.val;
    const orFilter = rec.filters.find((f) => f.kind === 'or')?.expr;

    if (rec.op === 'select') {
      if (eqId !== undefined && sbState.selectIdError) return { data: null, error: sbState.selectIdError };
      if (eqSlug !== undefined && sbState.selectSlugError) return { data: null, error: sbState.selectSlugError };
      const matches = sbState.rows.filter((r) => {
        if (eqId !== undefined && r.id !== eqId) return false;
        if (eqSlug !== undefined && r.slug !== eqSlug) return false;
        if (eqUser !== undefined && r.user_id !== eqUser) return false;
        return true;
      });
      if (mode === 'list') return { data: matches.map((m) => ({ ...m })), error: null };
      return { data: matches[0] ? { ...matches[0] } : null, error: null };
    }

    if (rec.op === 'update') {
      if (sbState.updateError) return { data: null, error: sbState.updateError };
      const matches = sbState.rows.filter((r) => {
        if (eqId !== undefined && r.id !== eqId) return false;
        if (eqUser !== undefined && r.user_id !== eqUser) return false;
        if (orFilter && !matchesOrIncomplete(r, orFilter)) return false;
        return true;
      });
      if (!matches[0]) return { data: null, error: null };
      Object.assign(matches[0], rec.payload as Record<string, any>);
      return { data: { ...matches[0] }, error: null };
    }

    if (rec.op === 'delete') {
      if (sbState.deleteError) return { data: null, error: sbState.deleteError };
      const before = sbState.rows.length;
      const deleted: Array<{ id: string }> = [];
      sbState.rows = sbState.rows.filter((r) => {
        const hit =
          (eqId === undefined || r.id === eqId) &&
          (eqUser === undefined || r.user_id === eqUser);
        if (hit) deleted.push({ id: r.id });
        return !hit;
      });
      assert.strictEqual(before - sbState.rows.length, deleted.length);
      return { data: rec.selectCols ? deleted : null, error: null };
    }

    return { data: null, error: null };
  };

  const builder: any = {
    select(cols = '*') {
      if (rec.op === 'select') rec.selectCols = cols;
      else rec.selectCols = cols;
      return builder;
    },
    insert(payload: unknown) {
      rec.op = 'insert';
      rec.payload = payload;
      return builder;
    },
    update(payload: unknown) {
      rec.op = 'update';
      rec.payload = payload;
      return builder;
    },
    delete() {
      rec.op = 'delete';
      return builder;
    },
    eq(col: string, val: unknown) {
      rec.filters.push({ kind: 'eq', col, val });
      return builder;
    },
    or(expr: string) {
      rec.filters.push({ kind: 'or', expr });
      return builder;
    },
    order() {
      return builder;
    },
    single() {
      return execute('single');
    },
    maybeSingle() {
      return execute('maybeSingle');
    },
    then(onFulfilled: any, onRejected: any) {
      return execute('list').then(onFulfilled, onRejected);
    },
  };
  return builder;
}

function makeOutputs(override?: Partial<AnalyzedCodebaseOutputs>): AnalyzedCodebaseOutputs {
  return {
    framework: 'Next.js',
    onboarding: {
      claudeMd: '# CLAUDE.md\nContext body.',
      agentsMd: '# AGENTS.md\nAgent body.',
      devCommands: ['npm test'],
      stylingStandards: 'Tailwind',
      componentRules: 'Pure components',
    },
    cursorRules: [{ filename: 'project.mdc', content: 'Rule body', framework: 'Next.js' }],
    architecture: { mermaidGraph: 'graph TD; A-->B;', flowchartNodes: [] },
    clientHandoffReport: {
      title: 'Handoff',
      summary: 'Summary',
      categories: { newFeatures: [], securityMaintenance: [], userExperience: [] },
      markdown: '# Handoff',
    },
    defaultBranch: 'main',
    analysisEngine: 'local',
    deepseekEnhanced: false,
    ...override,
  };
}

// --- Load real db.ts with mocked supabase/server ONLY ---
const origLoad = (Module as unknown as { _load: (...args: any[]) => any })._load;
const repoRoot = path.resolve(__dirname, '..');
const stripExt = (p: string) => p.replace(/\.(?:ts|tsx|js|mjs)$/, '');
const resolveTarget = (request: string, parent: any): string => {
  if (request.startsWith('@/')) return path.resolve(repoRoot, 'src', request.slice(2)).toLowerCase();
  if (request.startsWith('.') && parent?.filename) return path.resolve(path.dirname(parent.filename), request).toLowerCase();
  return request.toLowerCase();
};

const supabaseServerPath = stripExt(path.resolve(repoRoot, 'src/lib/supabase/server.ts').toLowerCase());
const dbPath = stripExt(path.resolve(repoRoot, 'src/lib/db.ts').toLowerCase());
const entitlementsPath = stripExt(path.resolve(repoRoot, 'src/lib/entitlements.ts').toLowerCase());
const githubPath = stripExt(path.resolve(repoRoot, 'src/lib/github.ts').toLowerCase());
const analyzerPath = stripExt(path.resolve(repoRoot, 'src/lib/analyzer/engine.ts').toLowerCase());
const osvPath = stripExt(path.resolve(repoRoot, 'src/lib/integrations/osv.ts').toLowerCase());
const krokiPath = stripExt(path.resolve(repoRoot, 'src/lib/integrations/kroki.ts').toLowerCase());
const quickchartPath = stripExt(path.resolve(repoRoot, 'src/lib/integrations/quickchart.ts').toLowerCase());

let useActionsMocks = false;
const actState: {
  user: { id: string; email: string } | null;
  projects: Project[];
  createMode: 'ok' | 'throw_409_winner' | 'throw_409_missing' | 'throw_503' | 'return_mismatch' | 'return_ok';
  getByIdMode: 'normal' | 'throw_503' | 'return_null' | 'return_mismatch' | 'return_incomplete';
  deleteMode: 'ok' | 'false' | 'throw_503';
  deleteCalls: string[];
  listCalls: number;
  l2Saved: RepositoryAnalysisResult | null;
  l2CacheRead: unknown;
  dummySecretInAnalyzer: string;
} = {
  user: { id: USER_A, email: 'a@example.test' },
  projects: [],
  createMode: 'ok',
  getByIdMode: 'normal',
  deleteMode: 'ok',
  deleteCalls: [],
  listCalls: 0,
  l2Saved: null,
  l2CacheRead: null,
  dummySecretInAnalyzer: '',
};

const realGithub = origLoad.call(Module, path.resolve(repoRoot, 'src/lib/github.ts'), module, false);
const realAnalyzer = origLoad.call(Module, path.resolve(repoRoot, 'src/lib/analyzer/engine.ts'), module, false);

const dbMockForActions = {
  getUserProjects: async (uid: string) => {
    actState.listCalls++;
    return actState.projects.filter((p) => p.user_id === uid).map((p) => ({ ...p }));
  },
  getProjectById: async (id: string, uid?: string, opts?: { allowSlugFallback?: boolean }) => {
    assert.strictEqual(opts?.allowSlugFallback, false, 'Persistence verification must pass allowSlugFallback: false');
    if (actState.getByIdMode === 'throw_503') {
      const err = new Error('Database service unavailable.') as Error & { status?: number };
      err.status = 503;
      throw err;
    }
    if (actState.getByIdMode === 'return_null') return null;
    const hit = actState.projects.find((p) => p.id === id && p.user_id === uid);
    if (!hit) return null;
    if (actState.getByIdMode === 'return_mismatch') return { ...hit, slug: 'wrong-slug-mismatch' };
    if (actState.getByIdMode === 'return_incomplete') return { ...hit, analysis_results: undefined };
    return { ...hit };
  },
  getUserSubscriptionDb: async () => null,
  getL2CachedAnalysis: async () => actState.l2CacheRead,
  saveL2CachedAnalysis: async (_o: string, _r: string, data: RepositoryAnalysisResult) => {
    actState.l2Saved = data;
  },
  createProject: async (payload: any) => {
    if (actState.createMode === 'throw_409_winner') {
      actState.projects.push({
        id: OTHER_UUID,
        user_id: USER_A,
        repo_name: 'facebook/react',
        repo_url: payload.repo_url,
        slug: 'winner-slug',
        status: 'completed',
        analysis_results: makeOutputs(),
        branding_color: '#6366f1',
      });
      const err = new Error('Duplicate project workspace.') as Error & { status?: number; code?: string };
      err.status = 409;
      err.code = '23505';
      throw err;
    }
    if (actState.createMode === 'throw_409_missing') {
      const err = new Error('Duplicate project workspace.') as Error & { status?: number; code?: string };
      err.status = 409;
      err.code = '23505';
      throw err;
    }
    if (actState.createMode === 'throw_503') {
      const err = new Error('Database service unavailable.') as Error & { status?: number };
      err.status = 503;
      throw err;
    }
    const created: Project = {
      id: VALID_UUID,
      user_id: payload.user_id,
      repo_name: payload.repo_name,
      repo_url: payload.repo_url,
      slug: payload.slug,
      status: payload.status,
      analysis_results: payload.analysis_results,
      branding_color: payload.branding_color || '#6366f1',
      audience_tone: 'technical',
    };
    actState.projects.push(created);
    return { ...created };
  },
  deleteProjectDb: async (id: string) => {
    actState.deleteCalls.push(id);
    if (actState.deleteMode === 'throw_503') {
      const err = new Error('Database service unavailable.') as Error & { status?: number };
      err.status = 503;
      throw err;
    }
    if (actState.deleteMode === 'false') return false;
    actState.projects = actState.projects.filter((p) => p.id !== id);
    return true;
  },
  saveDocAssets: async () => {},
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

(Module as unknown as { _load: (...args: any[]) => any })._load = function (
  request: string,
  parent: any,
  isMain: boolean
) {
  if (request === 'next/headers') return { headers: async () => new Map<string, string>() };
  const resolved = stripExt(resolveTarget(request, parent));
  if (resolved === supabaseServerPath) {
    return {
      isSupabaseConfigured: () => true,
      createAdminClient: () => { throw new Error('Unexpected createAdminClient'); },
      createClient: async () => ({
        auth: {
          getUser: async () => ({ data: { user: useActionsMocks ? actState.user : sbState.user }, error: null }),
        },
        from: (table: string) => createFakeQueryBuilder(table),
      }),
    };
  }
  if (useActionsMocks) {
    if (resolved === dbPath) return dbMockForActions;
    if (resolved === entitlementsPath) {
      return {
        validateRepoCreationLimit: async () => ({ allowed: true, currentCount: 0, limit: 5, tier: 'FREE' }),
        getUserEntitlements: async () => ({ tier: 'FREE', isActive: true, maxRepos: 5, currentRepoCount: 0, canCreateRepo: true }),
      };
    }
    if (resolved === githubPath) {
      return {
        ...realGithub,
        fetchGitHubRepoDetails: async (owner: string, repo: string) => ({
          owner,
          repo,
          defaultBranch: 'main',
          fileTreeSummary: 'src/index.ts\npackage.json',
          readmeContent: `# ${repo}`,
          manifestContent: '{"name":"demo"}',
          parsedDependencies: ['next'],
          ecosystem: 'npm',
          recentCommits: [{ sha: 'abc123' }],
          totalFiles: 2,
          skippedFilesCount: 0,
          sanitizedSecretsCount: 0,
          sanitizedSecretTypes: [],
          licenseSpdx: 'MIT',
        }),
      };
    }
    if (resolved === analyzerPath) {
      return {
        ...realAnalyzer,
        analyzeCodebase: () =>
          makeOutputs({
            onboarding: {
              claudeMd: `# CLAUDE.md\nDummy leak: ${actState.dummySecretInAnalyzer || 'none'}`,
              agentsMd: '# AGENTS.md\nClean.',
              devCommands: ['npm test'],
              stylingStandards: 'Tailwind',
              componentRules: 'Pure',
            },
          }),
      };
    }
    if (resolved === osvPath) return { auditPackageVulnerabilities: async () => ({ totalVulnerabilities: 0, criticalCount: 0 }) };
    if (resolved === krokiPath) return { generateKrokiDiagramUrls: () => ({ svgUrl: '', pngUrl: '', embedMarkdown: '' }) };
    if (resolved === quickchartPath) return { generateReadinessRadarChartUrl: () => '' };
  }
  return origLoad.call(this, request, parent, isMain);
};

// Load real db.ts FIRST (uses fake Supabase query builder)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const dbMod = require('../src/lib/db') as typeof import('../src/lib/db');

// Load real actions.ts with db/github/analyzer mocks
useActionsMocks = true;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const actionsMod = require('../src/lib/actions') as typeof import('../src/lib/actions');

let userCounter = 1;
function resetAct(mode?: Partial<typeof actState>) {
  actState.user = { id: `usr_act_${userCounter++}`, email: 'u@example.test' };
  actState.projects = [];
  actState.createMode = 'ok';
  actState.getByIdMode = 'normal';
  actState.deleteMode = 'ok';
  actState.deleteCalls = [];
  actState.listCalls = 0;
  actState.l2Saved = null;
  actState.l2CacheRead = null;
  actState.dummySecretInAnalyzer = '';
  Object.assign(actState, mode);
}

function makeByteExactOutputs(targetUtf8Bytes: number): AnalyzedCodebaseOutputs {
  // Use 3-byte UTF-8 character '€' (1 UTF-16 code unit!) to expose UTF-16 vs UTF-8 bugs
  const base = makeOutputs({ onboarding: { claudeMd: '', agentsMd: 'ok', devCommands: [], stylingStandards: 's', componentRules: 'r' } });
  const baseBytes = UTF8_ENCODER.encode(JSON.stringify(base)).length;
  const remaining = targetUtf8Bytes - baseBytes;
  assert.ok(remaining > 0, 'Target byte length must exceed base payload');
  const euroCount = Math.floor(remaining / 3);
  const pad = remaining % 3;
  base.onboarding.claudeMd = '€'.repeat(euroCount) + 'a'.repeat(pad);
  assert.strictEqual(UTF8_ENCODER.encode(JSON.stringify(base)).length, targetUtf8Bytes);
  assert.ok(JSON.stringify(base).length < 1_000_000, 'UTF-16 string length must stay well below 2M to prove UTF-8 check');
  return base;
}

async function runSuite() {
  console.log('='.repeat(78));
  console.log('🧪 Phase 2C-1C-B: Database Integrity & Persistence Contract Suite (28 Cases)');
  console.log('   All DB tests are MOCKED CONTRACT TESTS (not live PostgreSQL integration).');
  console.log('='.repeat(78));

  // Suppress expected console noise during negative-path assertions while capturing cleanup logs
  const capturedLogs: string[] = [];
  const origWarn = console.warn;
  const origErr = console.error;
  console.warn = (...args: unknown[]) => capturedLogs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  console.error = (...args: unknown[]) => capturedLogs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));

  try {
    // -----------------------------------------------------------------------
    // PART A — DATABASE CONTRACTS (Mocked Contract Tests against real db.ts)
    // -----------------------------------------------------------------------
    resetSb();
    sbState.rows.push({ id: VALID_UUID, user_id: USER_A, repo_url: 'https://github.com/facebook/react', slug: 'react-a', status: 'completed', branding_color: '#6366f1' });

    // [1] Mocked contract test (incl. whitespace-trimmed UUID)
    const r1 = await dbMod.getProjectById(`  ${VALID_UUID}  `, USER_A);
    assert.strictEqual(r1?.id, VALID_UUID);
    assert.strictEqual(await dbMod.getProjectById('   ', USER_A), null);
    origWarn('✅ [1] Mocked contract: getProjectById valid/trimmed UUID returns row; blank returns null.');

    // [2] Mocked contract test
    const r2 = await dbMod.getProjectById(OTHER_UUID, USER_A);
    assert.strictEqual(r2, null);
    origWarn('✅ [2] Mocked contract: getProjectById genuine not-found returns null.');

    // [3] Mocked contract test
    sbState.queries = [];
    const r3 = await dbMod.getProjectById('react-a', USER_A, { allowSlugFallback: false });
    assert.strictEqual(r3, null);
    assert.strictEqual(sbState.queries.length, 0, 'Non-UUID with fallback disabled must not issue UUID or slug query');
    origWarn('✅ [3] Mocked contract: getProjectById non-UUID + allowSlugFallback:false skips query & returns null.');

    // [4] Mocked contract test
    sbState.queries = [];
    const r4 = await dbMod.getProjectById('react-a', USER_A, { allowSlugFallback: true });
    assert.strictEqual(r4?.id, VALID_UUID);
    assert.ok(sbState.queries.every((q) => !q.filters.some((f) => f.col === 'id')), 'Non-UUID slug must NEVER query UUID id column');
    origWarn('✅ [4] Mocked contract: getProjectById non-UUID + allowSlugFallback:true queries slug directly (no 22P02).');

    // [5] Mocked contract test
    sbState.selectIdError = { code: '08006', message: 'connection failure secret_dsn' };
    await assert.rejects(
      () => dbMod.getProjectById(VALID_UUID, USER_A),
      (err: any) => err?.status === 503 && !String(err.message).includes('secret_dsn')
    );
    origWarn('✅ [5] Mocked contract: getProjectById PostgREST error throws safe 503 (never null, no raw DB leak).');

    // [6] Mocked contract test
    resetSb();
    const out6 = makeOutputs();
    const c6 = await dbMod.createProject({ user_id: USER_A, repo_url: 'https://github.com/facebook/react', slug: 'react-new', repo_name: 'facebook/react', status: 'completed', analysis_results: out6 });
    assert.strictEqual(c6.id, VALID_UUID);
    assert.strictEqual(c6.status, 'completed');
    assert.strictEqual(c6.repo_name, 'facebook/react');
    assert.ok(c6.analysis_results?.onboarding?.claudeMd);
    origWarn('✅ [6] Mocked contract: createProject returns actual persisted row.');

    // [7] Mocked contract test
    resetSb();
    sbState.insertError = { code: '23505', message: 'duplicate key secret_constraint_detail', details: 'Key (user_id, ...)' };
    await assert.rejects(
      () => dbMod.createProject({ user_id: USER_A, repo_url: 'https://github.com/facebook/react', slug: 'dup' }),
      (err: any) => err?.status === 409 && err?.code === '23505' && !String(err.message).includes('secret_constraint_detail')
    );
    assert.strictEqual(sbState.insertCount, 1, '23505 must NOT trigger retry');
    origWarn('✅ [7] Mocked contract: createProject 23505 throws typed 409 with zero raw SQL details.');

    // [8] Mocked contract test
    resetSb();
    sbState.insertError = { code: '42703', message: 'column missing secret_schema' };
    await assert.rejects(
      () => dbMod.createProject({ user_id: USER_A, repo_url: 'https://github.com/facebook/react', slug: 'err' }),
      (err: any) => err?.status === 503 && !String(err.message).includes('secret_schema')
    );
    origWarn('✅ [8] Mocked contract: createProject unrelated error throws safe 503.');

    // [9] Mocked contract test (no minimal-column retry AND no fabricated return)
    assert.strictEqual(sbState.insertCount, 1, 'createProject MUST NOT retry with minimal columns on error');
    resetSb();
    sbState.omitFieldsOnInsert = true;
    const c9 = await dbMod.createProject({ user_id: USER_A, repo_url: 'https://github.com/facebook/react', slug: 'raw-db', repo_name: 'spoofed-name', status: 'completed', analysis_results: makeOutputs() });
    assert.strictEqual(c9.repo_name, undefined, 'createProject must NOT fabricate unpersisted repo_name');
    assert.strictEqual(c9.status, undefined, 'createProject must NOT fabricate unpersisted status');
    assert.strictEqual(c9.analysis_results, undefined, 'createProject must NOT fabricate unpersisted analysis_results');
    origWarn('✅ [9] Mocked contract: createProject performs 1 insert only and never fabricates unpersisted fields.');

    // [10] Mocked contract test
    resetSb();
    sbState.rows.push({ id: VALID_UUID, user_id: USER_A, repo_url: 'https://github.com/facebook/react', slug: 's1', status: 'analyzing', branding_color: '#6366f1' });
    const u10 = await dbMod.updateProjectStatus(VALID_UUID, 'completed', makeOutputs(), USER_A, { onlyIfIncomplete: true });
    assert.strictEqual(u10?.status, 'completed');
    assert.ok(u10?.analysis_results);
    origWarn('✅ [10] Mocked contract: updateProjectStatus succeeds on incomplete row.');

    // [11] Mocked contract test
    const u11 = await dbMod.updateProjectStatus(OTHER_UUID, 'completed', makeOutputs(), USER_A);
    assert.strictEqual(u11, null);
    origWarn('✅ [11] Mocked contract: updateProjectStatus zero affected rows returns null.');

    // [12] Mocked contract test
    sbState.updateError = { code: '57014', message: 'statement timeout secret' };
    await assert.rejects(
      () => dbMod.updateProjectStatus(VALID_UUID, 'failed', undefined, USER_A),
      (err: any) => err?.status === 503 && !String(err.message).includes('secret')
    );
    origWarn('✅ [12] Mocked contract: updateProjectStatus DB error throws safe 503.');

    // [13] Mocked contract test (onlyIfIncomplete enforced at DB query level)
    resetSb();
    sbState.rows.push({ id: VALID_UUID, user_id: USER_A, repo_url: 'https://github.com/facebook/react', slug: 's1', status: 'completed', analysis_results: makeOutputs(), branding_color: '#6366f1' });
    sbState.queries = [];
    const u13 = await dbMod.updateProjectStatus(VALID_UUID, 'failed', undefined, USER_A, { onlyIfIncomplete: true });
    assert.strictEqual(u13, null, 'onlyIfIncomplete must NOT overwrite healthy completed row');
    assert.strictEqual(sbState.rows[0].status, 'completed');
    assert.ok(
      sbState.queries[0].filters.some((f) => f.kind === 'or' && f.expr === 'status.in.(analyzing,failed),status.is.null,analysis_results.is.null'),
      'onlyIfIncomplete predicate must be sent in DB update query itself'
    );
    assert.ok(
      sbState.queries[0].filters.some((f) => f.kind === 'eq' && f.col === 'user_id' && f.val === USER_A),
      'Ownership eq(user_id) filter must remain AND-ed'
    );
    origWarn('✅ [13] Mocked contract: updateProjectStatus onlyIfIncomplete enforced atomically in query.');

    // [14] Mocked contract test
    resetSb();
    sbState.rows.push({ id: VALID_UUID, user_id: USER_A, repo_url: 'https://github.com/facebook/react', slug: 's1', status: 'completed', branding_color: '#6366f1' });
    const d14 = await dbMod.deleteProjectDb(VALID_UUID, USER_A);
    assert.strictEqual(d14, true);
    assert.strictEqual(sbState.rows.length, 0);
    origWarn('✅ [14] Mocked contract: deleteProjectDb returns true when row deleted.');

    // [15] Mocked contract test
    const d15 = await dbMod.deleteProjectDb(VALID_UUID, USER_A);
    assert.strictEqual(d15, false);
    origWarn('✅ [15] Mocked contract: deleteProjectDb returns false when zero rows deleted.');

    // [16] Mocked contract test
    sbState.deleteError = { code: '53300', message: 'too many connections secret' };
    await assert.rejects(
      () => dbMod.deleteProjectDb(VALID_UUID, USER_A),
      (err: any) => err?.status === 503 && !String(err.message).includes('secret')
    );
    origWarn('✅ [16] Mocked contract: deleteProjectDb DB error throws safe 503.');

    // -----------------------------------------------------------------------
    // PART B — ACTION / PERSISTENCE CONTRACTS (Mocked Contract + Pure Unit)
    // -----------------------------------------------------------------------

    // [17] Mocked contract test: typed 409 re-queries strictly with caller scope
    resetAct({ user: { id: USER_A, email: 'a@example.test' }, createMode: 'throw_409_winner' });
    const a17 = await actionsMod.createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(a17.success, true);
    assert.strictEqual(a17.deduplicated, true);
    assert.strictEqual(a17.project?.id, OTHER_UUID);
    assert.strictEqual(a17.project?.user_id, USER_A);
    origWarn('✅ [17] Mocked contract: typed 409 re-queries and returns verified owned winning project.');

    // [18] Mocked contract test: 409 with no verified owned row (e.g. owned by USER_B) -> failure
    resetAct({ user: { id: USER_B, email: 'b@example.test' }, createMode: 'throw_409_missing' });
    const a18 = await actionsMod.createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(a18.success, false);
    origWarn('✅ [18] Mocked contract: typed 409 without verified owned row returns failure.');

    // [19] Mocked contract test: arbitrary 503 MUST NOT become duplicate success even if matching row exists later
    resetAct({ user: { id: USER_A, email: 'a@example.test' }, createMode: 'throw_503' });
    const listBefore19 = actState.listCalls;
    const a19 = await actionsMod.createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(a19.success, false);
    assert.strictEqual(actState.listCalls - listBefore19, 1, 'Arbitrary 503 must NOT re-query as duplicate recovery');
    origWarn('✅ [19] Mocked contract: arbitrary 503 does not trigger duplicate recovery or return success.');

    // [20] Mocked contract test: mismatched persisted project rejected (no delete on mismatch!)
    resetAct({ getByIdMode: 'return_mismatch' });
    const a20 = await actionsMod.createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(a20.success, false);
    assert.strictEqual(actState.deleteCalls.length, 0, 'Mismatched row must NEVER be deleted');
    origWarn('✅ [20] Mocked contract: persistence verification rejects mismatched project without deleting it.');

    // [21] Mocked contract test: 503 verification read error distinguished from not-found
    resetAct({ getByIdMode: 'throw_503' });
    const a21 = await actionsMod.createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(a21.success, false);
    assert.ok(a21.error?.toLowerCase().includes('temporary database error'));
    // [22] Mocked contract test: NO destructive cleanup after indeterminate read error
    assert.strictEqual(actState.deleteCalls.length, 0, 'MUST NOT attempt cleanup after indeterminate 503 read failure');
    origWarn('✅ [21-22] Mocked contract: 503 read failure distinguished from missing row & zero cleanup attempted.');

    // [23] Mocked contract test: cleanup failure safely logged without false success or sensitive leak
    capturedLogs.length = 0;
    resetAct({ getByIdMode: 'return_incomplete', deleteMode: 'throw_503' });
    const a23 = await actionsMod.createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(a23.success, false);
    assert.strictEqual(actState.deleteCalls.length, 1);
    assert.ok(capturedLogs.some((l) => l.includes('Incomplete project cleanup failed')), 'Cleanup error must be safely logged');
    assert.ok(!capturedLogs.some((l) => l.includes('sk-') || l.includes('SELECT ')), 'Cleanup log must contain no secrets/SQL');
    origWarn('✅ [23] Mocked contract: cleanup failure safely logged with success=false.');

    // [24, 25, 26] Pure unit / mocked contract tests: UTF-8 multibyte byte count, exact 2MB, over-limit
    resetAct();
    const exact2Mb = makeByteExactOutputs(2_000_000);
    const a25 = await actionsMod.saveProjectAction({
      repoUrl: 'https://github.com/facebook/react',
      contextMarkdown: '# ctx',
      mermaidArchitecture: 'graph TD; A-->B;',
      status: 'completed',
      analysis_results: exact2Mb,
    });
    assert.strictEqual(a25.success, true, 'Exactly 2,000,000 UTF-8 bytes must succeed');
    origWarn('✅ [25] Mocked contract: exactly 2,000,000 UTF-8 bytes accepted.');

    resetAct();
    const over2Mb = makeByteExactOutputs(2_000_001);
    assert.ok(JSON.stringify(over2Mb).length < 1_000_000, 'UTF-16 length is <1M while UTF-8 is 2,000,001 bytes');
    const a26 = await actionsMod.saveProjectAction({
      repoUrl: 'https://github.com/facebook/react',
      contextMarkdown: '# ctx',
      mermaidArchitecture: 'graph TD; A-->B;',
      status: 'completed',
      analysis_results: over2Mb,
    });
    assert.strictEqual(a26.success, false, '2,000,001 UTF-8 bytes MUST be rejected despite UTF-16 < 1M');
    origWarn('✅ [24 & 26] Pure UTF-8 boundary contract: multibyte payload over 2,000,000 bytes rejected.');

    // [27] Mocked contract test: monetizableOutputs scrubbed BEFORE saveL2CachedAnalysis
    // Construct a synthetic fake GitHub-shaped test token at runtime (never a real credential)
    const fakeToken = ['ghp', '_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
    resetAct({ dummySecretInAnalyzer: fakeToken });
    const a27 = await actionsMod.createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/vercel/next.js' });
    assert.strictEqual(a27.success, true);
    assert.ok(actState.l2Saved, 'saveL2CachedAnalysis must have been called');
    const cachedClaude = actState.l2Saved?.monetizableOutputs?.onboarding?.claudeMd || '';
    assert.ok(!cachedClaude.includes(fakeToken), 'monetizableOutputs written to L2 cache must be scrubbed');
    origWarn('✅ [27] Mocked contract: monetizableOutputs scrubbed before saveL2CachedAnalysis.');

    // [28] Mocked contract test: cross-repo cache identity guard & fallback remain intact
    resetAct({
      l2CacheRead: { owner: 'other', repo: 'poisoned', monetizableOutputs: makeOutputs() },
    });
    const a28 = await actionsMod.createAndAnalyzeProjectAction({ repoUrl: 'https://github.com/facebook/react' });
    assert.strictEqual(a28.success, true);
    assert.strictEqual(a28.cached, false, 'Cross-repo poisoned cache must be rejected and fall back');
    origWarn('✅ [28] Mocked contract: L2 cache identity check and malformed fallback remain intact.');
  } finally {
    console.warn = origWarn;
    console.error = origErr;
  }

  console.log('\n' + '='.repeat(78));
  console.log('🎉 PHASE 2C-1C-B SUITE PASSED (28/28 MOCKED CONTRACT / UNIT CASES)');
  console.log('='.repeat(78));
}

runSuite().catch((err) => {
  console.error('❌ Phase 2C-1C-B Suite Failed:', err);
  process.exit(1);
});
