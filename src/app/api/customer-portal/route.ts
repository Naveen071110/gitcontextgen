import { NextResponse } from 'next/server';
import DodoPayments from 'dodopayments';

import { isDodoApiKeyPlaceholder, getAppUrl } from '@/lib/payments/dodo';
import { createClient } from '@/lib/supabase/server';
import { getUserSubscriptionDb } from '@/lib/db';

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const isDevOrTest = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test' || !process.env.NODE_ENV;

    let customerId: string;

    if (!isDevOrTest) {
      // Production: authenticate strictly via Supabase (P1-5 Anti-IDOR Guard)
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        return NextResponse.json({ error: 'Unauthorized: Authentication required to access billing portal.' }, { status: 401 });
      }

      const subscription = await getUserSubscriptionDb(user.id);
      const userCustomerId = subscription?.customer_id;

      if (!userCustomerId) {
        return NextResponse.json({ error: 'No active billing subscription found for this account.' }, { status: 404 });
      }

      // Strict ownership check: prevent IDOR access to arbitrary customer portal sessions
      if (body.customerId && body.customerId !== userCustomerId) {
        return NextResponse.json({ error: 'Forbidden: Access to requested customer ID is denied.' }, { status: 403 });
      }

      customerId = userCustomerId;
    } else {
      // In dev / test: allow body.customerId or fallback to demo customer
      customerId = body.customerId || 'cus_agency_demo_id';
    }

    const origin = req.headers.get('origin') || req.headers.get('referer');
    let dynamicOrigin: string | undefined;
    if (origin) {
      try {
        dynamicOrigin = new URL(origin).origin;
      } catch {}
    }

    const apiKey = process.env.DODO_PAYMENTS_API_KEY?.trim();
    const defaultBaseUrl = getAppUrl(dynamicOrigin);
    const returnUrl =
      process.env.DODO_PAYMENTS_RETURN_URL || `${defaultBaseUrl}/dashboard/agency`;
    const isPlaceholder = isDodoApiKeyPlaceholder(apiKey);

    // Development / Sandbox Mock Mode
    if (isPlaceholder) {
      console.warn(
        '[Dodo Customer Portal] DODO_PAYMENTS_API_KEY is currently set to placeholder. Returning sandbox mock portal session.'
      );
      const mockPortalUrl = `${returnUrl}?portal_session=mock_portal_active&customer_id=${encodeURIComponent(
        customerId
      )}`;
      return NextResponse.json({
        url: mockPortalUrl,
        mode: 'mock',
        message: 'Dodo Payments sandbox mock portal active.',
      });
    }

    const dodo = new DodoPayments({
      bearerToken: apiKey,
      environment: (process.env.DODO_PAYMENTS_ENVIRONMENT as 'test_mode' | 'live_mode') || 'test_mode',
    });

    const session = await dodo.customers.customerPortal.create(customerId, {
      return_url: returnUrl,
    });

    const portalUrl = session.link || (session as any).url;

    return NextResponse.json({ url: portalUrl });
  } catch (error: any) {
    console.error('Dodo Customer Portal Session Error:', error);
    return NextResponse.json(
      { error: error.message || 'Unable to create customer portal session' },
      { status: 500 }
    );
  }
}
