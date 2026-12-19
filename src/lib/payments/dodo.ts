import DodoPayments from 'dodopayments';
import { APP_ORIGIN } from '@/lib/config';
import { isTestHarnessEnabled } from '@/lib/env';
import { DODO_PRODUCTS } from '@/lib/products';

const ALLOWED_PRODUCT_IDS = new Set<string>([
  DODO_PRODUCTS.STARTER.monthly,
  DODO_PRODUCTS.STARTER.annual,
  DODO_PRODUCTS.PRO.monthly,
  DODO_PRODUCTS.PRO.annual,
  DODO_PRODUCTS.AGENCY.monthly,
  DODO_PRODUCTS.AGENCY.annual,
  DODO_PRODUCTS.DFY_SETUP.oneTime,
]);

export function isAllowedDodoProductId(productId: string): boolean {
  return ALLOWED_PRODUCT_IDS.has(productId);
}

export function resolveDodoEnvironment(): 'test_mode' | 'live_mode' {
  const raw = (process.env.DODO_PAYMENTS_ENVIRONMENT || '').trim();
  if (raw === 'live_mode' || raw === 'test_mode') {
    return raw;
  }
  if (isTestHarnessEnabled()) {
    return 'test_mode';
  }
  throw new Error('DODO_PAYMENTS_ENVIRONMENT must be explicitly set to "test_mode" or "live_mode".');
}

export function getAppUrl(): string {
  return APP_ORIGIN;
}

export function getCheckoutReturnUrl(): string {
  return new URL('/dashboard?checkout=success', APP_ORIGIN).toString();
}

export function getCheckoutCancelUrl(): string {
  return new URL('/pricing?checkout=cancelled', APP_ORIGIN).toString();
}

export interface DodoCheckoutPayload {
  productId?: string;
  productCart?: Array<{ product_id: string; quantity: number }>;
  userEmail?: string;
  userName?: string;
  userId?: string;
  requestOrigin?: string;
}

export function isDodoApiKeyPlaceholder(key?: string): boolean {
  if (!key) return true;
  const k = key.trim().toLowerCase();
  return (
    !k ||
    k === 'i will add these later' ||
    k.includes('your_dodo') ||
    k.includes('changeme') ||
    k.includes('example') ||
    k.includes('dummy') ||
    k.includes('placeholder') ||
    k.includes('mock') ||
    k.includes('test_key')
  );
}

export class CheckoutValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'CheckoutValidationError';
    this.status = status;
  }
}

export async function createDodoCheckoutSession(payload: DodoCheckoutPayload) {
  const apiKey = (process.env.DODO_PAYMENTS_API_KEY || '').trim();
  const returnUrl = getCheckoutReturnUrl();

  let cart: Array<{ product_id: string; quantity: number }> = [];
  if (Array.isArray(payload.productCart) && payload.productCart.length > 0) {
    if (payload.productCart.length > 10) {
      throw new CheckoutValidationError('Too many items in productCart (max 10).', 400);
    }
    cart = payload.productCart.map((item: unknown) => {
      const entry = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const productId = typeof entry.product_id === 'string'
        ? entry.product_id.trim()
        : typeof entry.productId === 'string'
          ? entry.productId.trim()
          : '';
      const qty = entry.quantity === undefined ? 1 : Number(entry.quantity);
      if (!productId || !isAllowedDodoProductId(productId)) {
        throw new CheckoutValidationError('Invalid or unsupported product ID.', 400);
      }
      if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
        throw new CheckoutValidationError('Quantity must be an integer between 1 and 100.', 400);
      }
      return { product_id: productId, quantity: qty };
    });
  } else if (typeof payload.productId === 'string' && payload.productId.trim()) {
    const productId = payload.productId.trim();
    if (!isAllowedDodoProductId(productId)) {
      throw new CheckoutValidationError('Invalid or unsupported product ID.', 400);
    }
    cart = [{ product_id: productId, quantity: 1 }];
  } else {
    throw new CheckoutValidationError('Missing required field: productId or productCart', 400);
  }

  if (!payload.userId || !payload.userId.trim()) {
    throw new CheckoutValidationError('Authenticated user ID is required.', 401);
  }

  const isPlaceholder = isDodoApiKeyPlaceholder(apiKey);

  if (isPlaceholder) {
    if (!isTestHarnessEnabled()) {
      throw new CheckoutValidationError('Payment provider is not configured.', 503);
    }
    // Strictly test-harness-only sandbox redirect deriving from APP_ORIGIN
    const productIdsParam = cart.map((i) => i.product_id).join(',');
    const mockCheckoutUrl = `${returnUrl}&dodo_session=mock_checkout_success&product_ids=${encodeURIComponent(productIdsParam)}`;
    return {
      checkout_url: mockCheckoutUrl,
      mode: 'mock' as const,
    };
  }

  const environment = resolveDodoEnvironment();
  const dodo = new DodoPayments({
    bearerToken: apiKey,
    environment,
  });

  const session = await dodo.checkoutSessions.create({
    product_cart: cart,
    return_url: returnUrl,
    customer: {
      email: payload.userEmail || '',
      name: payload.userName || 'Developer',
    },
    metadata: {
      userId: payload.userId,
    },
  });

  const checkoutUrl = (session as any).checkout_url || (session as any).url;
  if (!checkoutUrl) {
    throw new Error('Dodo Payments did not return a checkout URL');
  }

  return {
    checkout_url: checkoutUrl,
    session_id: (session as any).session_id || (session as any).id,
    mode: environment,
  };
}
