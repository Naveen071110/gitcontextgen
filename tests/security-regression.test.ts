Object.assign(process.env, {
  NODE_ENV: process.env.NODE_ENV || 'test',
  ALLOW_TEST_HEADERS: 'true',
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || 'https://repopulse-ai.singhnaveen360.workers.dev',
});

import assert from 'assert';
import { GET as projectsGet, POST as projectsPost, DELETE as projectsDelete } from '../src/app/api/projects/route';
import { POST as checkoutPost } from '../src/app/api/checkout/route';
import { GET as callbackGet } from '../src/app/auth/callback/route';
import { getProjectById, getDocAssets, getUserProjects, saveDocAssets } from '../src/lib/db';
import { isValidGitHubOwner, isValidGitHubRepo, parseGitHubUrl, sanitizeRedirectPath } from '../src/lib/github';
import { isTestHarnessEnabled, paymentsEnabled } from '../src/lib/env';
import { APP_ORIGIN } from '../src/lib/config';
import { createAdminClient, isAdminSupabaseConfigured } from '../src/lib/supabase/server';

async function runSecurityRegressionSuite() {
  console.log('='.repeat(78));
  console.log('🛡️  Phase 11: Pre-Launch Security Regression & Isolation Suite');
  console.log('='.repeat(78));

  const userA = 'usr_sec_alice_a';
  const userB = 'usr_sec_bob_b';

  // -------------------------------------------------------------------------
  // [TEST 1] Tenant isolation: User B cannot read User A's project or assets
  // -------------------------------------------------------------------------
  console.log('\n[TEST 1] Verifying tenant isolation (User B cannot read User A project)...');
  process.env.ALLOW_TEST_HEADERS = 'true';
  const createRes = await projectsPost(
    new Request('http://localhost:3000/api/projects', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user-id': userA,
      },
      body: JSON.stringify({ repo_url: 'https://github.com/vercel/next.js' }),
    })
  );
  assert.strictEqual(createRes.status, 201, 'User A project creation must return 201');
  const createJson = await createRes.json();
  const projectId = createJson.project?.id as string;
  assert.ok(projectId, 'Created project must have an id');

  await saveDocAssets(projectId, '# Confidential User A Context', 'graph TD\n  A-->B', userA);

  const bobProject = await getProjectById(projectId, userB);
  assert.strictEqual(bobProject, null, 'User B must not retrieve User A project via getProjectById');

  const bobAssets = await getDocAssets(projectId, userB);
  assert.strictEqual(bobAssets.length, 0, 'User B must not retrieve User A doc_assets');

  const bobProjectsList = await getUserProjects(userB);
  assert.ok(!bobProjectsList.some((p) => p.id === projectId), 'User B project list must exclude User A project');

  const aliceListRes = await projectsGet(
    new Request('http://localhost:3000/api/projects', {
      method: 'GET',
      headers: { 'x-test-user-id': userA },
    })
  );
  const aliceListJson = await aliceListRes.json();
  assert.strictEqual(aliceListRes.status, 200);
  assert.ok(
    aliceListJson.projects.every((p: Record<string, unknown>) => p.webhook_secret === undefined),
    'Project list query must omit webhook_secret'
  );
  console.log('✅ PASS: Multi-tenant isolation & webhook_secret omission verified.');

  // -------------------------------------------------------------------------
  // [TEST 2] Test headers rejected when ALLOW_TEST_HEADERS is unset
  // -------------------------------------------------------------------------
  console.log('\n[TEST 2] Verifying x-test-user-id / x-mock-user-id rejection when ALLOW_TEST_HEADERS is unset...');
  const prevAllowTestHeaders = process.env.ALLOW_TEST_HEADERS;
  try {
    delete process.env.ALLOW_TEST_HEADERS;
    assert.strictEqual(isTestHarnessEnabled(), false, 'isTestHarnessEnabled must be false when ALLOW_TEST_HEADERS is unset');

    const unauthTestHdrRes = await projectsGet(
      new Request('http://localhost:3000/api/projects', {
        method: 'GET',
        headers: {
          'x-test-user-id': userA,
          'x-mock-user-id': userA,
        },
      })
    );
    assert.strictEqual(unauthTestHdrRes.status, 401, 'Test headers must be rejected with 401 when ALLOW_TEST_HEADERS is unset');
  } finally {
    if (prevAllowTestHeaders !== undefined) {
      process.env.ALLOW_TEST_HEADERS = prevAllowTestHeaders;
    } else {
      delete process.env.ALLOW_TEST_HEADERS;
    }
  }
  console.log('✅ PASS: Test harness headers strictly rejected when ALLOW_TEST_HEADERS is unset.');

  // Cleanup User A project
  await projectsDelete(
    new Request(`http://localhost:3000/api/projects?id=${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
      headers: { 'x-test-user-id': userA },
    })
  );

  // -------------------------------------------------------------------------
  // [TEST 3] Checkout returns 503 with PAYMENTS_ENABLED unset
  // -------------------------------------------------------------------------
  console.log('\n[TEST 3] Verifying /api/checkout returns 503 when PAYMENTS_ENABLED is unset...');
  const prevPaymentsEnabled = process.env.PAYMENTS_ENABLED;
  try {
    delete process.env.PAYMENTS_ENABLED;
    assert.strictEqual(paymentsEnabled(), false, 'paymentsEnabled must be false when PAYMENTS_ENABLED is unset');

    const checkoutRes = await checkoutPost(
      new Request('http://localhost:3000/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: 'pdt_0Nb111111111111111111' }),
      })
    );
    assert.strictEqual(checkoutRes.status, 503, 'Checkout must return 503 when PAYMENTS_ENABLED is unset');
    const checkoutJson = await checkoutRes.json();
    assert.strictEqual(checkoutJson.error, 'Billing is not available yet');
  } finally {
    if (prevPaymentsEnabled !== undefined) {
      process.env.PAYMENTS_ENABLED = prevPaymentsEnabled;
    } else {
      delete process.env.PAYMENTS_ENABLED;
    }
  }
  console.log('✅ PASS: Checkout cleanly gated with 503 when PAYMENTS_ENABLED is unset.');

  // -------------------------------------------------------------------------
  // [TEST 4] GitHub owner & repo validators reject "..", "a/b", and "%2e%2e"
  // -------------------------------------------------------------------------
  console.log('\n[TEST 4] Verifying GitHub name validators reject "..", "a/b", and "%2e%2e"...');
  for (const malicious of ['.', '..', 'a/b', '%2e%2e', '%2E%2E', '../secret', 'foo/bar']) {
    assert.strictEqual(isValidGitHubOwner(malicious), false, `Owner validator must reject "${malicious}"`);
    assert.strictEqual(isValidGitHubRepo(malicious), false, `Repo validator must reject "${malicious}"`);
    assert.strictEqual(
      parseGitHubUrl(`https://github.com/${malicious}/repo`),
      null,
      `parseGitHubUrl must reject owner "${malicious}"`
    );
    assert.strictEqual(
      parseGitHubUrl(`https://github.com/facebook/${malicious}`),
      null,
      `parseGitHubUrl must reject repo "${malicious}"`
    );
  }
  assert.strictEqual(isValidGitHubOwner('-bad'), false, 'Owner validator must reject leading hyphen');
  assert.strictEqual(isValidGitHubOwner('facebook'), true);
  assert.strictEqual(isValidGitHubRepo('next.js'), true);
  assert.strictEqual(isValidGitHubRepo('.github'), true);
  assert.deepStrictEqual(parseGitHubUrl('https://github.com/vercel/next.js'), { owner: 'vercel', repo: 'next.js' });
  console.log('✅ PASS: GitHub owner/repo path traversal vectors rejected.');

  // -------------------------------------------------------------------------
  // [TEST 5] OAuth callback rejects foreign hosts & open-redirect "next" values
  // -------------------------------------------------------------------------
  console.log('\n[TEST 5] Verifying /auth/callback rejects foreign X-Forwarded-Host and open redirects...');
  for (const evilNext of ['//evil.com', 'https://evil.com', '/\\evil.com', 'javascript:alert(1)', 'http://attacker.tld']) {
    assert.strictEqual(
      sanitizeRedirectPath(evilNext, '/dashboard'),
      '/dashboard',
      `sanitizeRedirectPath must reject "${evilNext}"`
    );
  }
  assert.strictEqual(sanitizeRedirectPath('/dashboard/proj_123?tab=rules', '/dashboard'), '/dashboard/proj_123?tab=rules');

  const callbackReq = new Request('https://internal.local/auth/callback?next=//evil.com', {
    method: 'GET',
    headers: {
      Host: 'evil-host.example',
      'x-forwarded-host': 'workers.dev.evil.com',
    },
  });
  const callbackRes = await callbackGet(callbackReq);
  assert.ok(callbackRes.status >= 300 && callbackRes.status < 400, 'Callback must return a redirect response');
  const location = callbackRes.headers.get('location') || '';
  const parsedLocation = new URL(location);
  assert.strictEqual(parsedLocation.origin, APP_ORIGIN, `Callback redirect origin must stay pinned to ${APP_ORIGIN}`);
  assert.ok(!location.includes('workers.dev.evil.com'), 'Callback must ignore X-Forwarded-Host');
  assert.ok(!location.includes('evil-host.example'), 'Callback must ignore raw Host header');
  console.log(`✅ PASS: Callback pinned redirect to ${parsedLocation.origin} and blocked open redirects.`);

  // -------------------------------------------------------------------------
  // [TEST 6] createAdminClient() fails closed without SUPABASE_SERVICE_ROLE_KEY
  // -------------------------------------------------------------------------
  console.log('\n[TEST 6] Verifying createAdminClient() fails closed when service-role key is missing...');
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example-project.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_public_key_example_123456';
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    assert.strictEqual(isAdminSupabaseConfigured(), false, 'Admin config must report false without service-role key');
    assert.throws(
      () => createAdminClient(),
      /SUPABASE_SERVICE_ROLE_KEY is missing or invalid/i,
      'createAdminClient() must throw instead of falling back to anon key'
    );

    // Same if someone mistakenly sets SUPABASE_SERVICE_ROLE_KEY = ANON_KEY
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    assert.strictEqual(isAdminSupabaseConfigured(), false, 'Admin config must reject service key equal to anon key');
    assert.throws(
      () => createAdminClient(),
      /SUPABASE_SERVICE_ROLE_KEY is missing or invalid/i,
      'createAdminClient() must refuse anon key copied into service role key'
    );
  } finally {
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevAnon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
  }
  console.log('✅ PASS: createAdminClient() strictly fails closed without silent anon-key fallback.');

  console.log('\n' + '='.repeat(78));
  console.log('🎉 PHASE 11: SECURITY REGRESSION SUITE PASSED 100% (6/6 ASSERTIONS)');
  console.log('='.repeat(78));
}

runSecurityRegressionSuite().catch((err) => {
  console.error('❌ Phase 11 Security Regression Suite Failed:', err);
  process.exit(1);
});
