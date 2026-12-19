import { NextResponse } from 'next/server';
import DodoPayments from 'dodopayments';

import { isDodoApiKeyPlaceholder, resolveDodoEnvironment } from '@/lib/payments/dodo';
import { createClient } from '@/lib/supabase/server';
import { getUserSubscriptionDb } from '@/lib/db';
import { isTestHarnessEnabled, paymentsEnabled } from '@/lib/env';
import { APP_ORIGIN } from '@/lib/config';

export async function POST(req: Request) {
  if (!paymentsEnabled()) {
    return NextResponse.json({ error: 'Billing is not available yet' }, { status: 503 });
  }

  const requestId = 'portal_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);

  try {
    const body = await req.json().catch(() => ({}));

    let customerId: string;

    if (!isTestHarnessEnabled()) {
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

    const apiKey = process.env.DODO_PAYMENTS_API_KEY?.trim();
    const returnUrl =
      process.env.DODO_PAYMENTS_RETURN_URL || `${APP_ORIGIN}/dashboard/agency`;
    const isPlaceholder = isDodoApiKeyPlaceholder(apiKey);

    // Development / Sandbox Mock Mode (strictly gated behind test harness)
    if (isPlaceholder) {
      if (!isTestHarnessEnabled()) {
        return NextResponse.json(
          { error: 'Billing provider is not configured.', requestId },
          { status: 503 }
        );
      }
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
      environment: resolveDodoEnvironment(),
    });

    const session = await dodo.customers.customerPortal.create(customerId, {
      return_url: returnUrl,
    });

    const portalUrl = session.link || (session as any).url;

    return NextResponse.json({ url: portalUrl });
  } catch (error: any) {
    console.error(`[Dodo Customer Portal] [${requestId}] Session error:`, error);
    return NextResponse.json(
      { error: 'Unable to create customer portal session', requestId },
      { status: 500 }
    );
  }
}
