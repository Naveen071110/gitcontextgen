export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import { CheckoutValidationError, createDodoCheckoutSession } from '@/lib/payments/dodo';
import { createClient } from '@/lib/supabase/server';
import { getUpstashRedis } from '@/lib/redis';
import { isTestHarnessEnabled, paymentsEnabled } from '@/lib/env';
import { APP_ORIGIN } from '@/lib/config';

const checkoutRateBuckets = new Map<string, { count: number; resetAt: number }>();

async function checkCheckoutRateLimit(userId: string): Promise<boolean> {
  const redis = getUpstashRedis();
  if (redis) {
    try {
      const key = `rl:checkout:${userId}`;
      const count = await redis.incr(key);
      if (count === 1) await redis.expire(key, 60);
      return count <= 10;
    } catch {
      // Fall back to isolate limiter
    }
  }
  const now = Date.now();
  if (checkoutRateBuckets.size > 2000) {
    for (const [k, v] of checkoutRateBuckets.entries()) {
      if (now >= v.resetAt) checkoutRateBuckets.delete(k);
    }
  }
  const bucket = checkoutRateBuckets.get(userId);
  if (!bucket || now >= bucket.resetAt) {
    checkoutRateBuckets.set(userId, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= 10) return false;
  bucket.count += 1;
  return true;
}

export async function POST(req: Request) {
  if (!paymentsEnabled()) {
    return NextResponse.json({ error: 'Billing is not available yet' }, { status: 503 });
  }

  const requestId = 'chk_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
  try {
    let userId: string | null = null;
    let userEmail: string | undefined;
    let userName: string | undefined;

    if (isTestHarnessEnabled()) {
      const testUserId = req.headers.get('x-test-user-id') || req.headers.get('x-mock-user-id');
      if (testUserId) {
        userId = testUserId;
        userEmail = `${testUserId}@example.com`;
        userName = testUserId;
      }
    }

    if (!userId) {
      try {
        const supabase = await createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (user?.id) {
          userId = user.id;
          userEmail = user.email || undefined;
          userName = (user.user_metadata?.full_name || user.user_metadata?.user_name || undefined) as string | undefined;
        }
      } catch {
        userId = null;
      }
    }

    if (!userId) {
      return NextResponse.json(
        { error: 'Unauthorized: Authentication required to start checkout.', requestId },
        { status: 401 }
      );
    }

    if (!await checkCheckoutRateLimit(userId)) {
      return NextResponse.json(
        { error: 'Too many checkout requests. Please wait a minute and try again.', requestId },
        { status: 429 }
      );
    }

    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Invalid JSON request body.', requestId }, { status: 400 });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.', requestId }, { status: 400 });
    }

    // Never trust caller-supplied userId, userEmail, or requestOrigin
    const session = await createDodoCheckoutSession({
      productId: typeof body.productId === 'string' ? body.productId : undefined,
      productCart: Array.isArray(body.productCart) ? (body.productCart as Array<{ product_id: string; quantity: number }>) : undefined,
      userId,
      userEmail,
      userName,
    });

    const checkoutUrlString = session.checkout_url;
    const url = new URL(checkoutUrlString);

    const appUrlOrigin = APP_ORIGIN;
    const isMock = session.mode === 'mock' && isTestHarnessEnabled();

    const isTrustedOrigin =
      url.origin === 'https://checkout.dodopayments.com' ||
      url.origin === 'https://test.dodopayments.com' ||
      (isMock && url.origin === appUrlOrigin);

    if (!isTrustedOrigin) {
      console.error(`[Checkout] Untrusted origin: ${url.origin} (Expected checkout.dodopayments.com)`);
      throw new Error('Dodo returned an unexpected checkout origin');
    }

    return NextResponse.json({ url: url.toString(), requestId, mode: session.mode });
  } catch (error: unknown) {
    if (error instanceof CheckoutValidationError) {
      return NextResponse.json({ error: error.message, requestId }, { status: error.status });
    }
    console.error(`[Dodo Checkout] [${requestId}] Session error:`, error);
    return NextResponse.json({ error: 'Internal Checkout Error', requestId }, { status: 500 });
  }
}
