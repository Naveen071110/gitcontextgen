import { Redis } from '@upstash/redis';

let redisClient: Redis | null = null;
let hasWarnedMissingRedis = false;

/**
 * Logs a single clear startup/runtime warning in production if Upstash Redis
 * is not bound, since in-memory rate limiters and idempotency maps are per-isolate.
 */
export function warnIfUpstashMissingInProduction(): void {
  if (
    hasWarnedMissingRedis ||
    process.env.NODE_ENV !== 'production' ||
    process.env.NEXT_PHASE === 'phase-production-build'
  ) {
    return;
  }

  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) {
    hasWarnedMissingRedis = true;
    console.warn(
      '[RateLimit/Idempotency WARNING] UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are not configured. Rate limiting and webhook idempotency are falling back to per-isolate memory and are not globally synchronized across Cloudflare Workers isolates.'
    );
  }
}

export function getUpstashRedis(): Redis | null {
  if (redisClient) return redisClient;

  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (url && token) {
    try {
      redisClient = new Redis({ url, token });
      return redisClient;
    } catch (err) {
      console.warn('[Upstash Redis] Failed to initialize client:', err);
      return null;
    }
  }

  warnIfUpstashMissingInProduction();
  return null;
}

warnIfUpstashMissingInProduction();
