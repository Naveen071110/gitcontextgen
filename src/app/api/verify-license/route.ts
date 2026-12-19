import { NextResponse } from 'next/server';
import DodoPayments from 'dodopayments';
import { isDodoApiKeyPlaceholder, resolveDodoEnvironment } from '@/lib/payments/dodo';
import { getUpstashRedis } from '@/lib/redis';
import { isTestHarnessEnabled, paymentsEnabled } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const licenseRateBuckets = new Map<string, { count: number; resetAt: number }>();

async function checkLicenseRateLimit(ip: string): Promise<boolean> {
  const redis = getUpstashRedis();
  if (redis) {
    try {
      const key = `rl:lic:${ip}`;
      const count = await redis.incr(key);
      if (count === 1) await redis.expire(key, 60);
      return count <= 20;
    } catch {
      // Fallback
    }
  }
  const now = Date.now();
  if (licenseRateBuckets.size > 2000) {
    for (const [k, v] of licenseRateBuckets.entries()) {
      if (now >= v.resetAt) licenseRateBuckets.delete(k);
    }
  }
  const bucket = licenseRateBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    licenseRateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= 20) return false;
  bucket.count += 1;
  return true;
}

export async function POST(req: Request) {
  if (!paymentsEnabled()) {
    return NextResponse.json({ error: 'Billing is not available yet' }, { status: 503 });
  }

  const clientIp =
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';
  if (!await checkLicenseRateLimit(clientIp)) {
    return NextResponse.json({ error: 'Too many verification attempts. Please wait a minute.' }, { status: 429 });
  }

  const requestId = 'lic_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);

  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const { licenseKey } = body;
    if (!licenseKey || typeof licenseKey !== 'string' || !licenseKey.trim()) {
      return NextResponse.json(
        { error: 'License key is required and cannot be empty.' },
        { status: 400 }
      );
    }

    const cleanedKey = licenseKey.trim();
    if (cleanedKey.length > 256) {
      return NextResponse.json({ error: 'License key exceeds maximum length.' }, { status: 400 });
    }

    // 1. Test / Sandbox / Development mode validation
    const isTestKey =
      cleanedKey.startsWith('test_') ||
      cleanedKey.startsWith('dodo_test_') ||
      cleanedKey === 'valid_license_key' ||
      cleanedKey.startsWith('gcg_test_');

    const apiKey = process.env.DODO_PAYMENTS_API_KEY?.trim();
    const isPlaceholderKey = isDodoApiKeyPlaceholder(apiKey);

    if (isTestHarnessEnabled() && (isTestKey || isPlaceholderKey)) {
      if (cleanedKey === 'invalid_key' || cleanedKey === 'expired_key') {
        return NextResponse.json(
          { valid: false, error: 'License key is invalid or expired.' },
          { status: 403 }
        );
      }
      return NextResponse.json({
        valid: true,
        status: 'active',
        plan: cleanedKey.toLowerCase().includes('agency') ? 'AGENCY' : 'PRO',
        mode: 'test',
        message: 'License key validated successfully (test/development mode).',
      });
    }

    if (isPlaceholderKey) {
      return NextResponse.json(
        { valid: false, error: 'Billing provider is not configured.', requestId },
        { status: 503 }
      );
    }

    // 2. Production validation via Dodo Payments API
    try {
      const dodo = new DodoPayments({
        bearerToken: apiKey,
        environment: resolveDodoEnvironment(),
      });

      const validation = await dodo.licenses.validate({
        license_key: cleanedKey,
      });

      if (!validation || !validation.valid) {
        return NextResponse.json(
          { valid: false, error: 'License key is invalid or has expired.' },
          { status: 403 }
        );
      }

      return NextResponse.json({
        valid: true,
        status: 'active',
        message: 'License key validated successfully with Dodo Payments.',
      });
    } catch (dodoErr: any) {
      console.error(`[Dodo Payments] [${requestId}] License validation exception:`, dodoErr);
      return NextResponse.json(
        { valid: false, error: 'Failed to validate license with Dodo Payments.', requestId },
        { status: 403 }
      );
    }
  } catch (err: any) {
    console.error(`[API /api/verify-license] [${requestId}] Error:`, err);
    return NextResponse.json(
      { error: 'Internal server error during license validation.', requestId },
      { status: 500 }
    );
  }
}
