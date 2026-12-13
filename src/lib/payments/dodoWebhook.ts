import crypto from 'crypto';
import DodoPayments from 'dodopayments';
import { getUpstashRedis } from '@/lib/redis';

// In-memory idempotency registry preventing replay attacks
export const processedTransactions = new Map<string, number>();

export function sweepIdempotencyCache() {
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
