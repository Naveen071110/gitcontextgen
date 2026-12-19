Object.assign(process.env, {
  NODE_ENV: process.env.NODE_ENV || 'test',
  ALLOW_TEST_HEADERS: 'true',
});

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

import { generateChangelog } from '../mcp-server/src/changelogEngine';
import { executeLint } from '../mcp-server/src/commands/lint';
import { buildHandoffReportData, renderHtmlReport, renderMarkdownReport } from '../mcp-server/src/commands/handoff';
import {
  normalizeRepoId,
  rememberMemory,
  recallMemories,
  updateMemory,
  deleteMemory,
  getMemoryStats,
  closeAllMemoryStores,
} from '../mcp-server/src/memoryStore';
import { sanitizeMcpText } from '../mcp-server/src/sanitizer';
import { synchronizeRules, parseMdcFrontmatter } from '../mcp-server/src/rulesSync';
import { analyzeLocalDirectory } from '../mcp-server/src/localScanner';
import { generateRules } from '../mcp-server/src/rulesEngine';
import { generateArchitecture } from '../mcp-server/src/architectureEngine';
import { verifyLicenseKey } from '../mcp-server/src/utils/config';

import { POST as checkoutPost } from '../src/app/api/checkout/route';
import { POST as projectsPost, PATCH as projectsPatch, DELETE as projectsDelete } from '../src/app/api/projects/route';
import { POST as mcpPost } from '../src/app/api/mcp/route';
import { POST as verifyLicensePost } from '../src/app/api/verify-license/route';
import { createMcpTokenDb, revokeMcpTokenDb } from '../src/lib/db';
import { DODO_PRODUCTS } from '../src/lib/products';
import { checkAndRecordGitHubFetchLimit } from '../src/lib/services/deepseekService';

function mkTmp(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function runPhase10Suite() {
  console.log('='.repeat(78));
  console.log('🧪 Phase 13: Quality Programme Security, Fixture & Lifecycle Regressions');
  console.log('='.repeat(78));

  const tempDirs: string[] = [];
  const registerDir = (dir: string) => {
    tempDirs.push(dir);
    return dir;
  };

  try {
    // 1. CLI security: git option injection + fake commits removed + lint shell-safety + --strict
    console.log('\n[TEST 1] Verifying changelogEngine, lint --strict, and filename shell safety...');
    const emptyDir = registerDir(mkTmp('gcg-q-empty-'));
    const emptyChangelog = generateChangelog(emptyDir, undefined, 'developer');
    assert.strictEqual(emptyChangelog.commitsCount, 0, 'Empty dir must report 0 commits (never fabricate)');
    assert.strictEqual((emptyChangelog.rawCommits || []).length, 0);

    let optionInjectionBlocked = false;
    try {
      generateChangelog(emptyDir, '--output=evil.txt', 'developer');
    } catch (err) {
      optionInjectionBlocked = err instanceof Error && err.message.includes('Input validation failed');
    }
    assert.strictEqual(optionInjectionBlocked, true, 'Leading-dash git flag must be rejected');

    // Lint --strict fails on warnings and emits clean JSON without banner pollution
    const lintDir = registerDir(mkTmp('gcg-q-lint-'));
    fs.mkdirSync(path.join(lintDir, '.cursor', 'rules'), { recursive: true });
    fs.writeFileSync(
      path.join(lintDir, '.cursor', 'rules', 'project-rules.mdc'),
      '---\ndescription: test\nalwaysApply: true\n---\n# Rules\n',
      'utf-8'
    );
    // Missing CLAUDE.md + missing link to CLAUDE.md triggers WARNING
    const lintReportStrict = await executeLint(lintDir, { strict: true, json: true });
    assert.ok(lintReportStrict.warningsCount >= 1, 'Expected warning without CLAUDE.md');
    assert.strictEqual(lintReportStrict.passed, false, '--strict must fail when warnings exist');
    console.log('✅ PASS: Zero fake commits, git option injection blocked, lint --strict honored.');

    // 2. Offline license bypass blocked outside test harness
    console.log('\n[TEST 2] Verifying offline license bypass is blocked when test harness is disabled...');
    const prevAllow = process.env.ALLOW_TEST_HEADERS;
    try {
      delete process.env.ALLOW_TEST_HEADERS;
      const res = await verifyLicenseKey('gcg_test_forged_key', 'http://127.0.0.1:1');
      assert.strictEqual(res.valid, false, 'Forged gcg_test_ key must NOT pass offline outside test harness');
      assert.strictEqual(res.transientError, true, 'Network failure should be marked transientError');
    } finally {
      if (prevAllow !== undefined) process.env.ALLOW_TEST_HEADERS = prevAllow;
    }
    console.log('✅ PASS: Offline test-key bypass closed outside test harness.');

    // 3. normalizeRepoId path handling + full memory lifecycle + >50 stats + DB URI redaction
    console.log('\n[TEST 3] Verifying normalizeRepoId, memory CRUD, >50 stats, and DB URI redaction...');
    assert.strictEqual(normalizeRepoId('/Users/alice/my-app'), 'my-app');
    assert.strictEqual(normalizeRepoId('C:/projects/demo-repo'), 'demo-repo');
    assert.strictEqual(normalizeRepoId('./nested/workspace'), 'workspace');
    assert.strictEqual(normalizeRepoId('https://github.com/vercel/next.js.git'), 'vercel/next.js');
    assert.strictEqual(normalizeRepoId('owner/repo'), 'owner/repo');

    const redactedUri = sanitizeMcpText('DATABASE_URL=postgres://admin:supersecretpass@db.example.com:5432/prod');
    assert.ok(!redactedUri.includes('supersecretpass'), 'Postgres password must be scrubbed');

    const memDir = registerDir(mkTmp('gcg-q-mem-'));
    const mem1 = await rememberMemory(
      {
        repo_id: 'acme/alpha',
        topic: 'Use postgres://bob:hunter2secret@db.internal/app',
        category: 'architecture',
        content: 'Do not leak ghp_123456789012345678901234567890123456',
      },
      memDir
    );
    assert.ok(!mem1.topic.includes('hunter2secret'), 'Stored topic must be scrubbed');
    assert.ok(!mem1.content.includes('ghp_1234567890'), 'Stored content must be scrubbed');

    await updateMemory(mem1.id, { content: 'Updated architecture note' }, 'acme/alpha', memDir);
    const updatedList = await recallMemories({ repo_id: 'acme/alpha', limit: 10 }, memDir);
    assert.strictEqual(updatedList[0]?.content, 'Updated architecture note');

    // Insert 55 records to verify getMemoryStats is NOT capped at 50
    for (let i = 0; i < 54; i++) {
      await rememberMemory(
        {
          repo_id: 'acme/alpha',
          topic: `Decision ${i}`,
          category: i % 2 === 0 ? 'convention' : 'bug_fix',
          content: `Note ${i}`,
        },
        memDir
      );
    }
    const stats = await getMemoryStats('acme/alpha', memDir);
    assert.strictEqual(stats.totalMemories, 55, `Expected 55 total memories, got ${stats.totalMemories}`);

    // Cross-repo isolation check
    const betaList = await recallMemories({ repo_id: 'acme/beta', limit: 10 }, memDir);
    assert.strictEqual(betaList.length, 0, 'Repo beta must not see repo alpha memories');

    await deleteMemory(mem1.id, 'acme/alpha', memDir);
    const statsAfterDelete = await getMemoryStats('acme/alpha', memDir);
    assert.strictEqual(statsAfterDelete.totalMemories, 54);
    closeAllMemoryStores();
    console.log('✅ PASS: Memory normalization, sanitization, CRUD, >50 stats, isolation, and handle close verified.');

    // 4. Handoff HTML XSS escaping & truthful NOT RUN status
    console.log('\n[TEST 4] Verifying handoff HTML escaping and removal of fake certification claims...');
    const gitDir = registerDir(mkTmp('gcg-q-git-'));
    execFileSync('git', ['init'], { cwd: gitDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: gitDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test <img src=x onerror=alert(1)>'], { cwd: gitDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(gitDir, 'index.js'), 'console.log(1);\n', 'utf-8');
    execFileSync('git', ['add', '.'], { cwd: gitDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat: add <script>alert(1)</script> endpoint'], { cwd: gitDir, stdio: 'ignore' });

    const handoffData = buildHandoffReportData(gitDir, { client: '<b>EvilClient</b>', since: '30d' });
    const html = renderHtmlReport(handoffData);
    assert.ok(!html.includes('<script>alert(1)</script>'), 'Raw <script> tag must be escaped in HTML report');
    assert.ok(!html.includes('<b>EvilClient</b>'), 'Client name must be escaped in HTML report');
    assert.ok(!html.includes('0 Known Vulnerabilities'), 'Must not claim fabricated 0 vulnerabilities');
    assert.ok(html.includes('NOT RUN'), 'Must disclose unexecuted checks honestly');
    const md = renderMarkdownReport(handoffData);
    assert.ok(md.includes('NOT RUN') && !md.includes('✅ PASS'), 'Markdown must not claim fake PASS');
    console.log('✅ PASS: Handoff escaping and truthful check reporting verified.');

    // 5. rulesSync frontmatter & round-trip deduplication
    console.log('\n[TEST 5] Verifying rulesSync alwaysApply replacement and banner deduplication...');
    const fm = parseMdcFrontmatter('---\ndescription: Demo\nalwaysApply: false\n---\n# Body\n');
    const occurrences = (fm.frontmatter.match(/alwaysApply:/g) || []).length;
    assert.strictEqual(occurrences, 1, 'alwaysApply must not be duplicated');
    assert.ok(fm.frontmatter.includes('alwaysApply: true'));

    const syncDir = registerDir(mkTmp('gcg-q-sync-'));
    fs.writeFileSync(path.join(syncDir, 'CLAUDE.md'), '# Project\n\nKeep types strict.\n', 'utf-8');
    synchronizeRules(syncDir);
    const mdcAfter = fs.readFileSync(path.join(syncDir, '.cursor', 'rules', 'project-rules.mdc'), 'utf-8');
    const bannerCount = (mdcAfter.match(/Single Source of Truth/g) || []).length;
    assert.strictEqual(bannerCount, 1, 'Sync banner must appear exactly once');
    console.log('✅ PASS: rulesSync frontmatter and banner idempotency verified.');

    // 6. Multi-ecosystem repository fixtures (Python, Rust, Go, malformed JSON, >150 files truncation)
    console.log('\n[TEST 6] Verifying multi-shape fixture repositories (Python, Rust, Go, malformed, >150 files)...');
    const pyDir = registerDir(mkTmp('gcg-q-py-'));
    fs.writeFileSync(path.join(pyDir, 'pyproject.toml'), '[project]\nname="demo"\ndependencies=["fastapi>=0.110","pydantic"]\n', 'utf-8');
    fs.writeFileSync(path.join(pyDir, 'main.py'), 'print("ok")\n', 'utf-8');
    fs.writeFileSync(path.join(pyDir, '.npmrc'), '//registry.npmjs.org/:_authToken=secret\n', 'utf-8');
    fs.writeFileSync(path.join(pyDir, 'secrets.json'), '{"k":"v"}\n', 'utf-8');
    fs.mkdirSync(path.join(pyDir, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(pyDir, '.github', 'workflows', 'ci.yml'), 'name: CI\n', 'utf-8');
    const pyAnalysis = await analyzeLocalDirectory(pyDir);
    assert.strictEqual(pyAnalysis.manifest.ecosystem, 'PyPI');
    assert.ok(pyAnalysis.manifest.dependencies.includes('fastapi'), 'Should parse pyproject.toml deps');
    assert.ok(!pyAnalysis.fileTreeSummary.includes('.npmrc'), '.npmrc must be excluded');
    assert.ok(!pyAnalysis.fileTreeSummary.includes('secrets.json'), 'secrets.json must be excluded');
    assert.ok(pyAnalysis.fileTreeSummary.includes('.github/workflows/ci.yml'), '.github workflows must be included');
    const pyArch = generateArchitecture(pyAnalysis);
    assert.ok(pyArch.diagram.includes('Python'), 'Python repo diagram must not claim Next.js');

    const rustDir = registerDir(mkTmp('gcg-q-rs-'));
    fs.writeFileSync(path.join(rustDir, 'Cargo.toml'), '[package]\nname="demo"\n[dependencies]\nserde = "1.0"\ntokio = "1.0"\n', 'utf-8');
    const rsAnalysis = await analyzeLocalDirectory(rustDir);
    assert.strictEqual(rsAnalysis.manifest.ecosystem, 'crates.io');
    assert.ok(rsAnalysis.manifest.dependencies.includes('tokio'), 'Should parse Cargo.toml deps');

    const goDir = registerDir(mkTmp('gcg-q-go-'));
    fs.writeFileSync(path.join(goDir, 'go.mod'), 'module example.com/demo\ngo 1.22\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n)\n', 'utf-8');
    const goAnalysis = await analyzeLocalDirectory(goDir);
    assert.strictEqual(goAnalysis.manifest.ecosystem, 'Go');
    assert.ok(goAnalysis.manifest.dependencies.includes('github.com/gin-gonic/gin'), 'Should parse go.mod deps');

    const badPkgDir = registerDir(mkTmp('gcg-q-badpkg-'));
    fs.writeFileSync(path.join(badPkgDir, 'package.json'), '{ malformed json', 'utf-8');
    const badAnalysis = await analyzeLocalDirectory(badPkgDir);
    const badRules = generateRules(badAnalysis, 'claude');
    assert.ok(badRules.content.includes('# No build script found'), 'Must not invent npm run build when absent');

    const bigDir = registerDir(mkTmp('gcg-q-big-'));
    fs.mkdirSync(path.join(bigDir, 'src'), { recursive: true });
    for (let i = 0; i < 165; i++) {
      fs.writeFileSync(path.join(bigDir, 'src', `file_${i}.ts`), `export const x${i} = ${i};\n`, 'utf-8');
    }
    const bigAnalysis = await analyzeLocalDirectory(bigDir);
    assert.ok(bigAnalysis.fileTreeSummary.includes('... and 15 more files'), 'Must disclose truncation when >150 files');
    console.log('✅ PASS: Python/Rust/Go parsing, secret exclusions, honest scripts, and truncation disclosure verified.');

    // 7. Web API security regressions
    console.log('\n[TEST 7] Verifying /api/projects validation/PATCH/strip, /api/mcp filter/URL guards, and billing fail-closed...');
    const projUser = 'usr_phase10_proj';
    const createdRes = await projectsPost(new Request('http://localhost:3000/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user-id': projUser },
      body: JSON.stringify({
        repo_url: 'https://github.com/facebook/react/',
        branding_color: '#123456',
        analysis_results: { note: 'ok' },
      }),
    }));
    const createdJson = await createdRes.json();
    assert.strictEqual(createdRes.status, 201);
    assert.strictEqual(createdJson.project?.webhook_secret, undefined, 'webhook_secret must be stripped');

    // Canonical duplicate check (.git variant)
    const dupRes = await projectsPost(new Request('http://localhost:3000/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user-id': projUser },
      body: JSON.stringify({ repo_url: 'https://github.com/facebook/react.git' }),
    }));
    assert.strictEqual(dupRes.status, 400, 'Canonical duplicate .git URL must be rejected');

    // Invalid hex color rejected
    const badColorRes = await projectsPost(new Request('http://localhost:3000/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user-id': projUser },
      body: JSON.stringify({ repo_url: 'https://github.com/vercel/swr', branding_color: 'red;position:fixed' }),
    }));
    assert.strictEqual(badColorRes.status, 400);

    // Owner PATCH returns 501 (never fake 200 no-op)
    const patchRes = await projectsPatch(new Request('http://localhost:3000/api/projects', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-test-user-id': projUser },
      body: JSON.stringify({ id: createdJson.project.id, branding_color: '#654321' }),
    }));
    assert.strictEqual(patchRes.status, 501, 'Owner PATCH must honestly return 501 until implemented');

    await projectsDelete(new Request(`http://localhost:3000/api/projects?id=${createdJson.project.id}`, {
      method: 'DELETE',
      headers: { 'x-test-user-id': projUser },
    }));

    // /api/mcp invalid repo_key filter must return isError instead of widening
    const mcpUser = 'usr_phase10_mcp';
    const { token, rawToken } = await createMcpTokenDb(mcpUser, 'Phase10 Test');
    const badFilterRes = await mcpPost(new Request('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rawToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'gitcontextgen_recall',
          arguments: { repo_key: 'https://evil.example.com/owner/repo' },
        },
      }),
    }) as any);
    const badFilterJson = await badFilterRes.json();
    assert.strictEqual(badFilterJson.result?.isError, true, 'Invalid non-github repo_key must error, not widen recall');
    await revokeMcpTokenDb(mcpUser, token.id);

    // Billing fail-closed with placeholder key when test harness OFF
    const prevPay = process.env.PAYMENTS_ENABLED;
    const prevAllow2 = process.env.ALLOW_TEST_HEADERS;
    const prevDodoKey = process.env.DODO_PAYMENTS_API_KEY;
    try {
      process.env.PAYMENTS_ENABLED = 'true';
      delete process.env.ALLOW_TEST_HEADERS;
      process.env.DODO_PAYMENTS_API_KEY = 'your_dodo_placeholder_key';
      const licRes = await verifyLicensePost(new Request('http://localhost:3000/api/verify-license', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey: 'some_real_looking_key' }),
      }));
      assert.strictEqual(licRes.status, 503, 'verify-license must fail closed (503) on placeholder key');
      const chkRes = await checkoutPost(new Request('http://localhost:3000/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: DODO_PRODUCTS.PRO.monthly }),
      }));
      assert.strictEqual(chkRes.status, 401, 'checkout must reject unauthenticated caller even with placeholder key');
    } finally {
      if (prevPay !== undefined) process.env.PAYMENTS_ENABLED = prevPay; else delete process.env.PAYMENTS_ENABLED;
      if (prevAllow2 !== undefined) process.env.ALLOW_TEST_HEADERS = prevAllow2;
      if (prevDodoKey !== undefined) process.env.DODO_PAYMENTS_API_KEY = prevDodoKey; else delete process.env.DODO_PAYMENTS_API_KEY;
    }

    // Signed-in GitHub fetch rate limiter is enforced (not unconditionally bypassed)
    let hitLimit = false;
    for (let i = 0; i < 45; i++) {
      const check = await checkAndRecordGitHubFetchLimit('127.0.0.1', 'usr_phase10_quota', false);
      if (!check.allowed) {
        hitLimit = true;
        break;
      }
    }
    assert.strictEqual(hitLimit, true, 'Signed-in users must have an hourly server-token fetch limit');
    console.log('✅ PASS: Projects validation/PATCH/strip, MCP filter guard, billing fail-closed, and user quota verified.');

    console.log('\n' + '='.repeat(78));
    console.log('🎉 PHASE 13: QUALITY PROGRAMME SUITE PASSED 100% (7/7 TEST GROUPS)');
    console.log('='.repeat(78));
  } finally {
    closeAllMemoryStores();
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  }
}

runPhase10Suite().catch((err) => {
  console.error('❌ Phase 13 Suite Failed:', err);
  process.exit(1);
});
