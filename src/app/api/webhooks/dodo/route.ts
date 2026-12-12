export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import crypto from 'crypto';
import DodoPayments from 'dodopayments';
import { DODO_PRODUCTS } from '@/lib/products';
import { SubscriptionTier } from '@/lib/types';
import { upsertUserSubscriptionDb, addDfyOnboardingDb } from '@/lib/db';
import { isTestHarnessEnabled, paymentsEnabled } from '@/lib/env';
import { getUpstashRedis } from '@/lib/redis';

// In-memory idempotency registry preventing replay attacks
const processedTransactions = new Map<string, number>();

function sweepIdempotencyCache() {
  const now = Date.now();
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  for (const [id, time] of processedTransactions.entries()) {
    if (now - time > ONE_DAY_MS) processedTransactions.delete(id);
  }
}

export function resetIdempotencyCacheForTesting() {
  processedTransactions.clear();
}

export async function idempotently<T>(
  key: string,
  fn: () => Promise<T>
): Promise<{ result?: T; duplicate: boolean }> {
  const redis = getUpstashRedis();
  if (redis) {
    try {
      const acquired = await redis.set(`idemp:dodo:${key}`, '1', { nx: true, ex: 86400 });
      if (!acquired) {
        return { duplicate: true };
      }
      const result = await fn();
      return { result, duplicate: false };
    } catch {
      // Fall back to in-memory deduplication
    }
  }

  if (processedTransactions.has(key)) {
    return { duplicate: true };
  }
  processedTransactions.set(key, Date.now());
  sweepIdempotencyCache();
  const result = await fn();
  return { result, duplicate: false };
}

export function verifyDodoSignature(rawBody: string, signature: string | null, webhookKey: string): boolean {
  if (!signature || !signature.trim()) return false;

  // 1. Try DodoPayments SDK unwrap
  try {
    const dodo = new DodoPayments({
      bearerToken: process.env.DODO_PAYMENTS_API_KEY || 'test',
      environment: (process.env.DODO_PAYMENTS_ENVIRONMENT as 'test_mode' | 'live_mode') || 'test_mode',
    });
    dodo.webhooks.unwrap(rawBody, {
      headers: { 'x-dodo-signature': signature },
      key: webhookKey,
    });
    return true;
  } catch {
    // 2. Fallback to constant-time HMAC-SHA256 signature verification
    try {
      const computedHex = crypto.createHmac('sha256', webhookKey).update(rawBody).digest('hex');
      const computedB64 = crypto.createHmac('sha256', webhookKey).update(rawBody).digest('base64');
      const sigClean = signature.replace(/^v\d+=/, '').trim();

      const sigBuf = Buffer.from(sigClean, 'utf8');
      const hexBuf = Buffer.from(computedHex, 'utf8');
      const b64Buf = Buffer.from(computedB64, 'utf8');

      const hexMatch = sigBuf.length === hexBuf.length && crypto.timingSafeEqual(sigBuf, hexBuf);
      const b64Match = sigBuf.length === b64Buf.length && crypto.timingSafeEqual(sigBuf, b64Buf);

      return hexMatch || b64Match;
    } catch {
      return false;
    }
  }
}

function resolveTierFromProductId(productId?: string): SubscriptionTier {
  if (!productId) return 'STARTER';
  const pid = productId.toLowerCase();
  if (
    pid.includes('agency') ||
    productId === DODO_PRODUCTS.AGENCY.monthly ||
    productId === DODO_PRODUCTS.AGENCY.annual
  ) {
    return 'AGENCY';
  }
  if (
    pid.includes('pro') ||
    productId === DODO_PRODUCTS.PRO.monthly ||
    productId === DODO_PRODUCTS.PRO.annual
  ) {
    return 'PRO';
  }
  return 'STARTER';
}

export async function POST(req: Request) {
  if (!paymentsEnabled()) {
    return NextResponse.json({ error: 'Billing is not available yet' }, { status: 503 });
  }

  try {
    const rawBody = await req.text();
    const signature = req.headers.get('webhook-signature') || req.headers.get('x-dodo-signature');
    const webhookKey = (
      process.env.DODO_WEBHOOK_SECRET ||
      process.env.DODO_PAYMENTS_WEBHOOK_SECRET ||
      process.env.DODO_PAYMENTS_WEBHOOK_KEY
    )?.trim();

    const isPlaceholderKey =
      !webhookKey ||
      webhookKey === 'i will add these later' ||
      webhookKey === 'your_dodo_webhook_secret_here';

    // 0. Fail-Closed unless test harness is explicitly enabled
    if (!isTestHarnessEnabled() && isPlaceholderKey) {
      console.error('FATAL: Dodo Payments webhook verification key is not configured on server.');
      return NextResponse.json(
        { error: 'Webhook verification unavailable' },
        { status: 500 }
      );
    }

    // Enforce cryptographic signature verification when webhook key is configured
    if (!isPlaceholderKey) {
      const isValid = verifyDodoSignature(rawBody, signature, webhookKey);
      if (!isValid) {
        console.warn('[Dodo Webhook] Cryptographic signature verification failed.');
        return NextResponse.json({ error: 'invalid signature' }, { status: 401 });
      }
    }

    let event: any;
    try {
      event = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON webhook payload' }, { status: 400 });
    }

    const eventType = event.event_type || event.type;
    console.log(`[Dodo Webhook] Received verified event: ${eventType}`);

    // Idempotency check: Defend against replay attacks using unique transaction / event IDs
    const transactionId = event.data?.id || event.id || event.data?.payment_id || event.data?.subscription_id;
    if (transactionId) {
      if (processedTransactions.has(transactionId)) {
        console.log(`[Dodo Webhook] Duplicate transaction ignored (Replay Attack Defense): ${transactionId}`);
        return NextResponse.json({ received: true, duplicate: true, message: 'Event already processed' });
      }
      processedTransactions.set(transactionId, Date.now());
      sweepIdempotencyCache();
    }

    switch (eventType) {
      case 'subscription.created':
      case 'subscription.active': {
        const data = event.data || {};
        const userId = data.metadata?.userId;
        const customerId = data.customer_id;
        const status = data.status || 'active';
        const productId = data.product_id || data.items?.[0]?.product_id;
        const tier = resolveTierFromProductId(productId);

        console.log(`[Dodo Webhook] Subscription confirmed for user ${userId} (Customer: ${customerId}, Tier: ${tier}, Status: ${status})`);

        if (userId) {
          try {
            await upsertUserSubscriptionDb({
              user_id: userId,
              tier,
              status: 'active',
              customer_id: customerId,
              subscription_id: data.subscription_id || data.id,
              current_period_end: data.current_period_end ? new Date(data.current_period_end).toISOString() : undefined,
            });
          } catch (dbErr) {
            console.warn('[Dodo Webhook] Non-fatal DB update warning:', dbErr);
          }
        }
        break;
      }

      case 'payment.succeeded': {
        const data = event.data || {};
        console.log(`[Dodo Webhook] Payment succeeded: ${data.id} (${data.currency} ${data.total_amount})`);

        const isDfy =
          data.product_id === DODO_PRODUCTS.DFY_SETUP.oneTime ||
          data.metadata?.bundleDfy === 'true' ||
          data.metadata?.bundleDfy === true ||
          (Array.isArray(data.items) &&
            data.items.some((i: any) => i.product_id === DODO_PRODUCTS.DFY_SETUP.oneTime));

        if (isDfy) {
          console.log(`[Dodo Webhook] DFY Onboarding detected for payment ${data.id}. Queuing onboarding call.`);
          try {
            await addDfyOnboardingDb({
              user_id: data.metadata?.userId || undefined,
              payment_id: data.id || `dfy_${Date.now()}`,
              customer_email: data.customer?.email || data.customer_email,
              customer_name: data.customer?.name || data.customer_name,
            });
          } catch (dfyErr) {
            console.warn('[Dodo Webhook] Non-fatal DFY DB recording warning:', dfyErr);
          }
        }
        break;
      }

      case 'subscription.cancelled':
      case 'subscription.canceled': {
        const data = event.data || {};
        const userId = data.metadata?.userId;
        console.log(`[Dodo Webhook] Subscription inactive for user ${userId}`);

        if (userId) {
          try {
            await upsertUserSubscriptionDb({
              user_id: userId,
              tier: 'FREE',
              status: 'cancelled',
              subscription_id: data.subscription_id || data.id,
            });
          } catch (dbErr) {
            console.warn('[Dodo Webhook] DB subscription cancellation error:', dbErr);
          }
        }
        break;
      }

      case 'payment.failed': {
        const data = event.data || {};
        const userId = data.metadata?.userId;
        console.log(`[Dodo Webhook] Payment failed or subscription on hold for user ${userId}`);

        if (userId) {
          try {
            await upsertUserSubscriptionDb({
              user_id: userId,
              tier: 'STARTER',
              status: 'on_hold',
              subscription_id: data.subscription_id || data.id,
            });
          } catch (dbErr) {
            console.warn('[Dodo Webhook] DB payment failure logging error:', dbErr);
          }
        }
        break;
      }

      default:
        console.log(`[Dodo Webhook] Unhandled event type: ${eventType}`);
    }

    return NextResponse.json({ received: true, event: eventType });
  } catch (error: any) {
    const requestId = 'wh_dodo_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
    console.error(`[Dodo Webhook] [${requestId}] Error processing event:`, error);
    return NextResponse.json({ error: 'Internal Webhook Error', requestId }, { status: 500 });
  }
}
