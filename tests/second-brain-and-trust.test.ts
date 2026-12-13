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
} from '../src/lib/db';
import { MockStore } from '../src/lib/mockStore';
import { POST as mcpPost, GET as mcpGet } from '../src/app/api/mcp/route';
import { executePrime } from '../mcp-server/src/commands/prime';
import { executeVerify } from '../mcp-server/src/commands/verify';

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

  console.log('\n' + '='.repeat(78));
  console.log('🎉 PHASE 12: SECOND BRAIN & TRUST SUITE PASSED 100% (4/4 TEST GROUPS)');
  console.log('='.repeat(78));
}

runSecondBrainAndTrustSuite().catch((err) => {
  console.error('❌ Phase 12 test suite failed:', err);
  process.exit(1);
});
