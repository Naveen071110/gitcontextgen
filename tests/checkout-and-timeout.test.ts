Object.assign(process.env, {
  NODE_ENV: process.env.NODE_ENV || 'test',
  ALLOW_TEST_HEADERS: 'true',
});

import assert from 'assert';
import Module from 'module';
import { POST as checkoutPost } from '../src/app/api/checkout/route';
import { getAppUrl, getCheckoutReturnUrl, getCheckoutCancelUrl } from '../src/lib/payments/dodo';
import { DODO_PRODUCTS } from '../src/lib/products';
import { APP_ORIGIN } from '../src/lib/config';

const TEST_FOUNDER_ID = '44444444-5555-4666-8777-888888888888';
let mockSupabaseUser: { id: string } | null = null;

const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
(Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown })._load = function (
  request: string,
  parent: unknown,
  isMain: boolean
) {
  if (request === '@/lib/supabase/server' || request === './supabase/server') {
    const real = originalLoad.apply(this, [request, parent, isMain]) as typeof import('../src/lib/supabase/server');
    return {
      ...real,
      createClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: mockSupabaseUser },
            error: null,
          }),
        },
      }),
    };
  }
  return originalLoad.apply(this, [request, parent, isMain]);
};

async function runCheckoutAndTimeoutSuite() {
  console.log('='.repeat(78));
  console.log('🧪 Dedicated Verification: Checkout Gate, Origin & Analyzer Timeout Gates');
  console.log('='.repeat(78));

  // -------------------------------------------------------------------------
  // [TEST 1] Centralized App URL Enforcement (Never localhost in production)
  // -------------------------------------------------------------------------
  console.log('\n[TEST 1] Verifying App URL Resolution & Invariant Guard...');
  assert.strictEqual(getAppUrl(), APP_ORIGIN, 'getAppUrl must match centralized APP_ORIGIN');
  assert.ok(getCheckoutReturnUrl().startsWith(APP_ORIGIN), 'Return URL must derive strictly from APP_ORIGIN');
  assert.ok(getCheckoutCancelUrl().startsWith(APP_ORIGIN), 'Cancel URL must derive strictly from APP_ORIGIN');
  console.log(`✅ PASS: Return and cancel URLs strictly derive from centralized APP_ORIGIN (${APP_ORIGIN}).`);

  // -------------------------------------------------------------------------
  // [TEST 2] Checkout API Route: Fail-Closed 503 when PAYMENTS_ENABLED is unset,
  //          and Origin-Safe Routing when PAYMENTS_ENABLED === 'true'
  // -------------------------------------------------------------------------
  console.log('\n[TEST 2] Testing /api/checkout payment gate (503) & origin routing...');
  const prevPayments = process.env.PAYMENTS_ENABLED;
  try {
    delete process.env.PAYMENTS_ENABLED;
    const gatedReq = new Request('http://localhost:3000/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId: 'p_monthly_pro' }),
    });
    const gatedRes = await checkoutPost(gatedReq);
    const gatedData = await gatedRes.json();
    assert.strictEqual(gatedRes.status, 503, 'Checkout POST must return 503 when PAYMENTS_ENABLED is unset');
    assert.strictEqual(gatedData.error, 'Billing is not available yet');

    process.env.PAYMENTS_ENABLED = 'true';

    // Unauthenticated checkout must fail with 401
    const unauthReq = new Request('http://localhost:3000/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId: DODO_PRODUCTS.PRO.monthly }),
    });
    const unauthRes = await checkoutPost(unauthReq);
    assert.strictEqual(unauthRes.status, 401, 'Unauthenticated checkout POST must return 401');

    // Unknown product ID must fail with 400
    const badProdReq = new Request('http://localhost:3000/api/checkout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user-id': 'usr_checkout_qa',
      },
      body: JSON.stringify({ productId: 'p_unlisted_evil' }),
    });
    const badProdRes = await checkoutPost(badProdReq);
    assert.strictEqual(badProdRes.status, 400, 'Unlisted productId must return 400');

    const checkoutReq = new Request('http://localhost:3000/api/checkout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil-attacker.example',
        'x-test-user-id': 'usr_checkout_qa',
      },
      body: JSON.stringify({
        productId: DODO_PRODUCTS.PRO.monthly,
        userEmail: 'qa-tester@example.com',
        requestOrigin: 'https://evil-attacker.example',
      }),
    });

    const checkoutRes = await checkoutPost(checkoutReq);
    const checkoutData = await checkoutRes.json();

    assert.strictEqual(checkoutRes.status, 200, 'Checkout POST must return 200 OK when PAYMENTS_ENABLED=true');
    assert.ok(checkoutData.url, 'Response must include checkout URL');
    assert.ok(checkoutData.requestId, 'Response must include correlation requestId');
    assert.ok(checkoutData.requestId.startsWith('chk_'), 'RequestId must be prefixed with chk_');

    const parsedUrl = new URL(checkoutData.url);
    assert.notStrictEqual(parsedUrl.origin, 'https://evil-attacker.example', 'Must ignore client Origin and requestOrigin');
    assert.ok(
      parsedUrl.origin === 'https://checkout.dodopayments.com' ||
      parsedUrl.origin === 'https://test.dodopayments.com' ||
      parsedUrl.origin === APP_ORIGIN,
      `Checkout URL origin must be trusted. Got: ${parsedUrl.origin}`
    );
    console.log(`✅ PASS: Checkout gates 503 when disabled & ignores spoofed origins when enabled (${checkoutData.requestId}).`);
  } finally {
    if (prevPayments !== undefined) {
      process.env.PAYMENTS_ENABLED = prevPayments;
    } else {
      delete process.env.PAYMENTS_ENABLED;
    }
  }

  // -------------------------------------------------------------------------
  // [TEST 3] Analyzer API Route: Unauthenticated rejected (401), authorized missing target returns 400
  // -------------------------------------------------------------------------
  const { POST: analyzePost } = await import('../src/app/api/analyze/route');
  const prevFounderIds = process.env.FOUNDER_TEST_USER_IDS;
  try {
    delete process.env.FOUNDER_TEST_USER_IDS;
    mockSupabaseUser = null;

    console.log('\n[TEST 3] Testing /api/analyze auth boundary (401) & validation error handling (400)...');
    const unauthAnalyzeRes = await analyzePost(
      new Request('http://localhost:3000/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://github.com/facebook/react' }),
      })
    );
    assert.strictEqual(unauthAnalyzeRes.status, 401, 'Unauthenticated analyze POST must return 401');

    process.env.FOUNDER_TEST_USER_IDS = TEST_FOUNDER_ID;
    mockSupabaseUser = { id: TEST_FOUNDER_ID };

    const invalidAnalyzeReq = new Request('http://localhost:3000/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    const invalidAnalyzeRes = await analyzePost(invalidAnalyzeReq);
    const invalidAnalyzeData = await invalidAnalyzeRes.json();

    assert.strictEqual(invalidAnalyzeRes.status, 400, 'Empty analyze POST must return 400 Bad Request');
    assert.ok(invalidAnalyzeData.error, 'Response must contain error message');
    assert.ok(invalidAnalyzeData.requestId, 'Response must include correlation requestId');
    assert.ok(invalidAnalyzeData.requestId.startsWith('req_'), 'RequestId must be prefixed with req_');
    console.log(`✅ PASS: Analyzer denies unauthenticated (401) & validates empty body (400, ${invalidAnalyzeData.requestId}).`);

    // -------------------------------------------------------------------------
    // [TEST 4] Analyzer API Route: Non-existent / slow repo handling (authorized founder)
    // -------------------------------------------------------------------------
    console.log('\n[TEST 4] Testing /api/analyze failure handling & non-2xx status code...');
    const nonExistentReq = new Request('http://localhost:3000/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://github.com/invalid-org-name-0000000/non-existent-repo-9999999' }),
    });

    const nonExistentRes = await analyzePost(nonExistentReq);
    const nonExistentData = await nonExistentRes.json();

    assert.ok(
      nonExistentRes.status === 422 || nonExistentRes.status === 500 || nonExistentRes.status === 504,
      `Status should be non-2xx failure code. Got: ${nonExistentRes.status}`
    );
    assert.ok(nonExistentData.requestId, 'Failure response must contain correlation requestId');
    assert.strictEqual(nonExistentData.progress, 'failed', 'Failure response must mark progress as failed');
    console.log(`✅ PASS: Handled failure state gracefully with correlation ID (${nonExistentData.requestId}).`);
  } finally {
    mockSupabaseUser = null;
    if (prevFounderIds === undefined) delete process.env.FOUNDER_TEST_USER_IDS;
    else process.env.FOUNDER_TEST_USER_IDS = prevFounderIds;
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = originalLoad;
  }

  console.log('\n' + '='.repeat(78));
  console.log('🎉 ALL CHECKOUT & TIMEOUT TESTS PASSED (4/4 ASSERTIONS)');
  console.log('='.repeat(78));
}

runCheckoutAndTimeoutSuite().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
