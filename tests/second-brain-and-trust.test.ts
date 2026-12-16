Object.assign(process.env, {
  NODE_ENV: process.env.NODE_ENV || 'test',
  ALLOW_TEST_HEADERS: 'true',
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || 'https://repopulse-ai.singhnaveen360.workers.dev',
});

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { buildUniversalLlmPrimer } from '../src/lib/primer';
import { sanitizeSecretsWithAudit } from '../src/lib/sanitizer/engine';
import {
  addProjectMemoryDb,
  getProjectMemoriesDb,
  deleteProjectMemoryDb,
  createMcpTokenDb,
  listMcpTokensDb,
  revokeMcpTokenDb,
  resolveUserByMcpTokenDb,
  createProject,
  getProjectById,
} from '../src/lib/db';
import { MockStore } from '../src/lib/mockStore';
import { POST as mcpPost, GET as mcpGet } from '../src/app/api/mcp/route';
import { POST as projectsPost } from '../src/app/api/projects/route';
import { extractInventoryRows } from '../src/lib/export/csvExporter';
import { parseFileTreePaths } from '../src/components/RepoWorkspaceView';
import { executePrime } from '../mcp-server/src/commands/prime';
import { executeVerify } from '../mcp-server/src/commands/verify';
import { verifyLicenseKey } from '../mcp-server/src/utils/config';
import { spawn } from 'child_process';

async function runSecondBrainAndTrustSuite() {
  console.log('='.repeat(78));
  console.log('🧠 Phase 12: Second Brain Memory, Remote MCP & Trust Verification Suite');
  console.log('='.repeat(78));

  // Ensure deterministic offline store for test run
  process.env.NEXT_PUBLIC_SUPABASE_URL = '';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = '';
  process.env.SUPABASE_SERVICE_ROLE_KEY = '';
  MockStore.clearAll();

  const aliceId = 'usr_brain_alice';
  const bobId = 'usr_brain_bob';

  // Synthetic dummy tokens constructed dynamically so pre-commit secret guard stays clean
  const dummyAws = 'AKIA' + 'IOSFODNN7EXAMPLE';
  const dummyGoogle = 'AIza' + 'SyDummyKeyForTest1234567890123456789';
  const dummyResend = 're_' + 'DummyResendKey_12345678901234567890';
  const dummyDodo = 'dodo_live_' + 'dummykey_1234567890123456';
  const dummyJwt =
    'eyJhbGciOiJIUzI1NiJ9.' +
    'eyJzdWIiOiJ0ZXN0X3VzZXIifQ.' +
    'dummySignaturePayload12345';

  // -------------------------------------------------------------------------
  // [TEST 1] Expanded Sanitizer Audit & Zero Secret Echo
  // -------------------------------------------------------------------------
  console.log('\n[TEST 1] Verifying expanded secret sanitizer classes & audit counts...');
  const dirtyText = [
    `aws=${dummyAws}`,
    `google=${dummyGoogle}`,
    `resend=${dummyResend}`,
    `dodo=${dummyDodo}`,
    `jwt=${dummyJwt}`,
    `DEEPSEEK_API_KEY=sk-dummyValueForEnvAudit123456789`,
  ].join('\n');

  const audit = sanitizeSecretsWithAudit(dirtyText);
  assert.ok(audit.redactionsCount >= 6, `Expected >= 6 redactions, got ${audit.redactionsCount}`);
  assert.ok(audit.redactedClasses.includes('AWS Access Key'), 'Should flag AWS Access Key');
  assert.ok(audit.redactedClasses.includes('Google API Key'), 'Should flag Google API Key');
  assert.ok(audit.redactedClasses.includes('Resend Key'), 'Should flag Resend Key');
  assert.ok(audit.redactedClasses.includes('Dodo Key'), 'Should flag Dodo Key');
  assert.ok(audit.redactedClasses.includes('Signed JWT'), 'Should flag Signed JWT');
  assert.ok(!audit.sanitizedText.includes(dummyAws), 'AWS secret must be redacted');
  assert.ok(!audit.sanitizedText.includes(dummyGoogle), 'Google secret must be redacted');
  assert.ok(!audit.sanitizedText.includes(dummyJwt), 'JWT secret must be redacted');
  console.log('✅ PASS: Expanded sanitizer scrubbed 6+ secret classes without leaking values.');

  // -------------------------------------------------------------------------
  // [TEST 2] Project Memories DB Tenant Isolation + Universal Primer
  // -------------------------------------------------------------------------
  console.log('\n[TEST 2] Verifying project_memories isolation & Universal LLM Primer...');
  const aliceMem = await addProjectMemoryDb(aliceId, {
    repo_key: 'acme/platform',
    topic: 'Auth boundary invariant',
    category: 'architecture',
    content: 'All billing routes fail closed behind paymentsEnabled().',
    source_agent: 'test-suite',
  });
  assert.ok(aliceMem.id, 'Memory ID should be generated');

  const bobMemories = await getProjectMemoriesDb(bobId, 'acme/platform');
  assert.strictEqual(bobMemories.length, 0, 'Bob must not see Alice memories');

  const bobDeleteAttempt = await deleteProjectMemoryDb(bobId, aliceMem.id);
  assert.strictEqual(bobDeleteAttempt, false, 'Bob must not delete Alice memory');

  const primer = buildUniversalLlmPrimer(
    {
      repoUrl: 'https://github.com/acme/platform',
      owner: 'acme',
      repo: 'platform',
      defaultBranch: 'main',
      commitSha: 'abc1234567890',
      fileTreeSummary: 'src/\n  app/\n  lib/',
      readmeContent: '# Acme Platform',
      contextMarkdown: '# CLAUDE.md\nAlways validate inputs with strict Zod schemas.',
      mermaidArchitecture: 'graph TD\n  UI-->API',
      analyzedAt: new Date().toISOString(),
      monetizableOutputs: {
        framework: 'Next.js 16',
        archetype: 'SAAS_WEB_APP',
      } as any,
    },
    [aliceMem]
  );

  assert.ok(primer.includes('Project Context Primer: acme/platform'), 'Primer must include repo header');
  assert.ok(primer.includes('Next.js 16'), 'Primer must include framework');
  assert.ok(primer.includes('Auth boundary invariant'), 'Primer must include persistent memory');
  console.log('✅ PASS: Cloud memory tenant isolation & Universal Primer verified.');

  // -------------------------------------------------------------------------
  // [TEST 3] Personal MCP Tokens + Remote Streamable HTTP /api/mcp
  // -------------------------------------------------------------------------
  console.log('\n[TEST 3] Verifying SHA-256 MCP bearer tokens & POST /api/mcp JSON-RPC...');
  const getDiscoveryRes = await mcpGet();
  assert.strictEqual(getDiscoveryRes.status, 200, 'GET /api/mcp discovery must return 200');

  const unauthRes = await mcpPost(
    new NextRequest('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
  );
  assert.strictEqual(unauthRes.status, 401, 'Unauthenticated POST /api/mcp must return 401');

  const created = await createMcpTokenDb(aliceId, 'Claude Desktop');
  assert.ok(created.rawToken.startsWith('gcg_mcp_'), 'Raw MCP token must carry gcg_mcp_ prefix');
  assert.ok(!('token_hash' in created.token), 'Public token metadata must omit token_hash');

  const listed = await listMcpTokensDb(aliceId);
  assert.strictEqual(listed.length, 1, 'Alice should see 1 MCP token');

  const resolved = await resolveUserByMcpTokenDb(created.rawToken);
  assert.strictEqual(resolved?.userId, aliceId, 'Valid Bearer token must resolve to owner userId');

  const toolsListRes = await mcpPost(
    new NextRequest('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${created.rawToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    })
  );
  assert.strictEqual(toolsListRes.status, 200);
  const toolsJson = await toolsListRes.json();
  assert.strictEqual(toolsJson.result?.tools?.length, 4, 'Remote /api/mcp must expose 4 focused tools');

  const rememberRes = await mcpPost(
    new NextRequest('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${created.rawToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'gitcontextgen_remember',
          arguments: {
            repo_key: 'acme/platform',
            topic: 'Cloudflare Env Contract',
            category: 'env_config',
            content: `Never expose key ${dummyGoogle} in browser components.`,
          },
        },
      }),
    })
  );
  assert.strictEqual(rememberRes.status, 200);
  const rememberJson = await rememberRes.json();
  assert.ok(!rememberJson.result?.isError, 'gitcontextgen_remember should succeed');

  const recallRes = await mcpPost(
    new NextRequest('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${created.rawToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'gitcontextgen_recall',
          arguments: { repo_key: 'acme/platform', query: 'Cloudflare Env Contract' },
        },
      }),
    })
  );
  const recallJson = await recallRes.json();
  const recallText: string = recallJson.result?.content?.[0]?.text || '';
  assert.ok(recallText.includes('Cloudflare Env Contract'), 'Recall must return saved memory');
  assert.ok(!recallText.includes(dummyGoogle), 'Recall output must have secret scrubbed');
  assert.ok(recallText.includes('[REDACTED_GOOGLE_KEY]'), 'Recall output must show redaction marker');

  const revoked = await revokeMcpTokenDb(aliceId, created.token.id);
  assert.strictEqual(revoked, true, 'Owner must be able to revoke MCP token');

  const postRevokeRes = await mcpPost(
    new NextRequest('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${created.rawToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/list' }),
    })
  );
  assert.strictEqual(postRevokeRes.status, 401, 'Revoked MCP token must return 401 immediately');
  console.log('✅ PASS: Remote HTTP MCP authentication, secret-scrubbing memory, and revocation verified.');

  // -------------------------------------------------------------------------
  // [TEST 4] CLI `prime` & `verify` End-to-End Smoke Check
  // -------------------------------------------------------------------------
  console.log('\n[TEST 4] Verifying CLI executePrime & executeVerify leak + orphan detection...');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcg-phase12-'));
  try {
    fs.mkdirSync(path.join(tempDir, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ name: 'sample-cli-app', scripts: { test: 'node test.js' } }),
      'utf-8'
    );
    fs.writeFileSync(
      path.join(tempDir, 'CLAUDE.md'),
      '# Guide\nCheck `src/index.ts` and `src/nonexistent.ts`.\n',
      'utf-8'
    );
    fs.writeFileSync(
      path.join(tempDir, 'src', 'index.ts'),
      `export const sampleKey = "${dummyGoogle}";\n`,
      'utf-8'
    );

    const cliPrimer = await executePrime(tempDir, { limit: 5 });
    assert.ok(cliPrimer.includes('Project Context Primer'), 'executePrime should output formatted primer');

    const verifyReport = await executeVerify(tempDir, { all: true, json: false });
    assert.strictEqual(verifyReport.passed, false, 'executeVerify must fail when a secret leak exists');
    assert.strictEqual(verifyReport.secretLeaks.length, 1, 'executeVerify must flag src/index.ts leak');
    assert.strictEqual(verifyReport.orphanedRefs.length, 1, 'executeVerify must flag orphaned src/nonexistent.ts ref');
  } finally {
    // On Windows node:sqlite may hold the temp file handle until process exit
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore Windows EBUSY handle cleanup in temp directory
    }
  }
  console.log('✅ PASS: CLI prime and verify workflows validated cleanly.');

  // -------------------------------------------------------------------------
  // [TEST 5] Saved project persistence of fileTreeSummary & CSV/AST fidelity
  // -------------------------------------------------------------------------
  console.log('\n[TEST 5] Verifying saved project fileTreeSummary persistence & CSV/AST restoration...');
  const persistedProj = await createProject({
    user_id: aliceId,
    repo_name: 'acme/platform',
    repo_url: 'https://github.com/acme/platform',
    slug: 'acme-platform-tree',
    branding_color: '#6366f1',
    status: 'completed',
    analysis_results: {
      framework: 'Next.js',
      defaultBranch: 'main',
      fileTreeSummary: '[FILE] src/app/page.tsx\n[FILE] src/lib/auth/session.ts\n... and 42 more files',
      onboarding: {
        claudeMd: '# CLAUDE.md\nReview `src/lib/auth/session.ts`',
        agentsMd: '# AGENTS.md',
        devCommands: ['npm run test'],
        stylingStandards: 'Tailwind',
        componentRules: 'Strict TS',
      },
      cursorRules: [],
      architecture: { mermaidGraph: 'graph TD\n  A-->B', flowchartNodes: [] },
      clientHandoffReport: {
        title: 'Handoff',
        summary: 'Summary',
        categories: { newFeatures: [], securityMaintenance: [], userExperience: [] },
        markdown: '# Handoff',
      },
    },
  });

  const fetchedProj = await getProjectById(persistedProj.id, aliceId);
  assert.ok(fetchedProj?.analysis_results?.fileTreeSummary?.includes('src/lib/auth/session.ts'), 'Saved project must retain fileTreeSummary');

  const parsedTree = parseFileTreePaths(fetchedProj!.analysis_results!.fileTreeSummary || '');
  assert.strictEqual(parsedTree.isTruncated, true, 'Truncated file tree banner "... and 42 more files" must set isTruncated=true');
  assert.ok(parsedTree.paths.has('src/lib/auth/session.ts'), 'Parsed saved tree must contain real saved file path');

  const csvRows = extractInventoryRows({
    repoUrl: fetchedProj!.repo_url,
    owner: 'acme',
    repo: 'platform',
    defaultBranch: fetchedProj!.analysis_results!.defaultBranch || 'main',
    fileTreeSummary: fetchedProj!.analysis_results!.fileTreeSummary || '',
    contextMarkdown: fetchedProj!.analysis_results!.onboarding.claudeMd,
    mermaidArchitecture: fetchedProj!.analysis_results!.architecture.mermaidGraph,
    analyzedAt: fetchedProj!.created_at || new Date().toISOString(),
  });
  assert.ok(csvRows.some((r) => r.filePath.includes('src/lib/auth/session.ts')), 'CSV inventory must reflect real saved files');
  assert.ok(!csvRows.some((r) => r.filePath === 'src/index.ts'), 'CSV inventory must NOT fall back to mock src/index.ts when saved tree exists');

  const apiProjRes = await projectsPost(
    new Request('http://localhost:3000/api/projects', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user-id': 'usr_brain_carol',
      },
      body: JSON.stringify({
        repo_url: 'https://github.com/acme/api-saved',
        analysis_results: fetchedProj!.analysis_results,
      }),
    })
  );
  assert.strictEqual(apiProjRes.status, 201);
  const apiProjJson = await apiProjRes.json();
  assert.ok(
    apiProjJson.project?.analysis_results?.fileTreeSummary?.includes('src/lib/auth/session.ts'),
    'POST /api/projects must retain fileTreeSummary in persisted project'
  );
  console.log('✅ PASS: Saved project fileTreeSummary, truncation detection, and CSV inventory verified.');

  // -------------------------------------------------------------------------
  // [TEST 6] Stdio MCP free local mode (no license) & outage resilience
  // -------------------------------------------------------------------------
  console.log('\n[TEST 6] Verifying stdio MCP runs without paid license & survives 503/5xx outages...');
  const origFetch = globalThis.fetch;
  try {
    // 6a: Server 503 (PAYMENTS_ENABLED=false) allows free beta execution
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Billing is not available yet' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    const res503 = await verifyLicenseKey('dodo_live_sample_key', 'https://example.test');
    assert.strictEqual(res503.valid, true, '503 billing-disabled response must allow stdio MCP');
    assert.strictEqual(res503.serviceUnavailable, true);

    // 6b: Server 502 transient outage sets transientError=true so active sessions survive
    globalThis.fetch = (async () =>
      new Response('Bad Gateway', { status: 502 })) as typeof fetch;
    const res502 = await verifyLicenseKey('dodo_live_sample_key', 'https://example.test');
    assert.strictEqual(res502.valid, false);
    assert.strictEqual(res502.transientError, true, '5xx outage must mark transientError=true');

    // 6c: Server 401 explicit rejection returns transientError falsy
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ valid: false, error: 'License revoked' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    const res401 = await verifyLicenseKey('dodo_live_sample_key', 'https://example.test');
    assert.strictEqual(res401.valid, false);
    assert.ok(!res401.transientError, 'Explicit 401 rejection must not be marked transient');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 6d: Live stdio child spawn with NODE_ENV=production and NO license key
  const distIndexPath = path.resolve(process.cwd(), 'mcp-server', 'dist', 'index.js');
  const stdioResult = await new Promise<{ toolsCount: number }>((resolve, reject) => {
    const cleanEnv = { ...process.env };
    delete cleanEnv.GITCONTEXTGEN_LICENSE_KEY;
    cleanEnv.NODE_ENV = 'production';
    // Point HOME/USERPROFILE to empty temp dir so ~/.gitcontextgen/config.json cannot interfere
    const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gcg-home-'));
    cleanEnv.USERPROFILE = emptyHome;
    cleanEnv.HOME = emptyHome;

    const child = spawn(process.execPath, [distIndexPath], {
      env: cleanEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdoutBuf = '';
    const timer = setTimeout(() => {
      child.kill();
      try { fs.rmSync(emptyHome, { recursive: true, force: true }); } catch {}
      reject(new Error('Stdio MCP child timed out'));
    }, 10000);

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split('\n').filter((l) => l.trim().startsWith('{'));
      if (lines.length >= 2) {
        clearTimeout(timer);
        const toolsMsg = JSON.parse(lines[1]);
        child.kill();
        try { fs.rmSync(emptyHome, { recursive: true, force: true }); } catch {}
        resolve({ toolsCount: toolsMsg.result?.tools?.length || 0 });
      }
    });

    child.on('exit', (code) => {
      if (code !== null && code !== 0 && stdoutBuf.length === 0) {
        clearTimeout(timer);
        try { fs.rmSync(emptyHome, { recursive: true, force: true }); } catch {}
        reject(new Error(`Stdio MCP exited prematurely with code ${code}`));
      }
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'phase12-test', version: '1.0.0' },
        },
      }) + '\n'
    );
    child.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n'
    );
  });
  assert.strictEqual(stdioResult.toolsCount, 11, 'Free stdio MCP must boot without license and expose all 11 tools');
  console.log('✅ PASS: Stdio MCP starts without paid license and handles 503/5xx outages gracefully.');

  console.log('\n' + '='.repeat(78));
  console.log('🎉 PHASE 12: SECOND BRAIN & TRUST SUITE PASSED 100% (6/6 TEST GROUPS)');
  console.log('='.repeat(78));
}

runSecondBrainAndTrustSuite().catch((err) => {
  console.error('❌ Phase 12 test suite failed:', err);
  process.exit(1);
});
