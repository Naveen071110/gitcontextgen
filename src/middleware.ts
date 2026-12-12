import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { isTestHarnessEnabled } from '@/lib/env';
import { APP_HOST, APP_ORIGIN } from '@/lib/config';

const LOCALHOST_ORIGIN_PATTERNS = [
  /^http:\/\/localhost(?::\d+)?$/,
  /^http:\/\/127\.0\.0\.1(?::\d+)?$/,
];

const ALLOWED_ORIGIN_PATTERNS: Array<string | RegExp> = [
  APP_ORIGIN,
  ...(process.env.NODE_ENV === 'development' ? LOCALHOST_ORIGIN_PATTERNS : []),
];

function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return true; // Non-CORS requests (same-origin, curl, server-to-server)
  return ALLOWED_ORIGIN_PATTERNS.some((pattern) =>
    typeof pattern === 'string' ? origin === pattern : pattern.test(origin)
  );
}

function getSafeBaseOrigin(request: NextRequest): string {
  if (process.env.NODE_ENV === 'development') {
    const reqOrigin = request.nextUrl.origin;
    if (LOCALHOST_ORIGIN_PATTERNS.some((p) => p.test(reqOrigin))) {
      return reqOrigin;
    }
  }
  return APP_ORIGIN;
}

function hasConfiguredSupabaseEnv(): { configured: boolean; url: string; anonKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  const lowerKey = anonKey.trim().toLowerCase();
  if (
    !url ||
    !anonKey ||
    url.includes('placeholder.supabase.co') ||
    lowerKey.includes('placeholder') ||
    lowerKey.includes('your_supabase')
  ) {
    return { configured: false, url: '', anonKey: '' };
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { configured: false, url: '', anonKey: '' };
    }
    return { configured: true, url, anonKey };
  } catch {
    return { configured: false, url: '', anonKey: '' };
  }
}

/**
 * Verifies authentication server-side via Supabase SSR on protected paths only.
 * Never trusts spoofable cookie prefixes ("sb-") or raw Authorization headers.
 */
async function verifyProtectedRouteSession(
  request: NextRequest,
  baseResponse: NextResponse
): Promise<{ authenticated: boolean; response: NextResponse }> {
  // Check test or mock headers strictly when test harness is explicitly enabled
  if (isTestHarnessEnabled() && (request.headers.get('x-test-user-id') || request.headers.get('x-mock-user-id'))) {
    return { authenticated: true, response: baseResponse };
  }

  const sbEnv = hasConfiguredSupabaseEnv();
  if (!sbEnv.configured) {
    return { authenticated: false, response: baseResponse };
  }

  let response = baseResponse;
  try {
    const supabase = createServerClient(sbEnv.url, sbEnv.anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    });
    const { data: { user }, error } = await supabase.auth.getUser();
    return { authenticated: !error && Boolean(user), response };
  } catch {
    return { authenticated: false, response };
  }
}

/**
 * Next.js 16 Edge Proxy Convention
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const origin = request.headers.get('origin');
  const proto = request.headers.get('x-forwarded-proto');

  // 1. Production SSL/HTTPS Force Redirect (strictly pinned to APP_HOST, never raw Host header)
  if (process.env.NODE_ENV === 'production' && proto === 'http') {
    return NextResponse.redirect(`https://${APP_HOST}${pathname}${search}`, {
      status: 301,
    });
  }

  // 2. Explicit Public Page & Webhook Bypasses
  const isExplicitPublicRoute =
    pathname === '/' ||
    pathname === '/success' ||
    pathname === '/api/webhooks/dodo' ||
    pathname === '/api/webhook/github' ||
    pathname === '/api/health' ||
    pathname === '/api/keepalive' ||
    pathname === '/api/analyze' ||
    pathname === '/api/verify-license' ||
    pathname.startsWith('/auth/') ||
    pathname.startsWith('/p/') ||
    pathname.startsWith('/for/') ||
    pathname.endsWith('-generator');

  // 3. CORS Preflight & Handling for API Routes
  if (pathname.startsWith('/api')) {
    const allowed = isOriginAllowed(origin);
    const corsOrigin = allowed && origin ? origin : APP_ORIGIN;

    const allowedHeaders = isTestHarnessEnabled()
      ? 'Content-Type, Authorization, x-dodo-signature, Accept, x-test-user-id, x-mock-user-id'
      : 'Content-Type, Authorization, x-dodo-signature, Accept';

    // Handle preflight OPTIONS request
    if (request.method === 'OPTIONS') {
      const preflightHeaders = new Headers();
      preflightHeaders.set('Access-Control-Allow-Origin', corsOrigin);
      preflightHeaders.set('Vary', 'Origin');
      preflightHeaders.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      preflightHeaders.set('Access-Control-Allow-Headers', allowedHeaders);
      preflightHeaders.set('Access-Control-Max-Age', '86400');

      return new NextResponse(null, {
        status: 204,
        headers: preflightHeaders,
      });
    }

    let response = NextResponse.next();

    // Secure API boundary: /api/projects requires valid verified authentication
    if (pathname.startsWith('/api/projects')) {
      const authCheck = await verifyProtectedRouteSession(request, response);
      response = authCheck.response;
      if (!authCheck.authenticated) {
        return NextResponse.json(
          { error: 'Unauthorized: Authentication required to access project resources.' },
          { status: 401 }
        );
      }
    }

    response.headers.set('Access-Control-Allow-Origin', corsOrigin);
    response.headers.set('Vary', 'Origin');
    response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    response.headers.set('Access-Control-Allow-Headers', allowedHeaders);
    return response;
  }

  // 4. Authenticated Route Protection: /dashboard and /dashboard/*
  if (pathname.startsWith('/dashboard')) {
    const response = NextResponse.next();
    const authCheck = await verifyProtectedRouteSession(request, response);
    if (!authCheck.authenticated) {
      const loginUrl = new URL('/auth/login', getSafeBaseOrigin(request));
      loginUrl.searchParams.set('redirect', `${pathname}${search}`);
      return NextResponse.redirect(loginUrl);
    }
    return authCheck.response;
  }

  // 5. Default Next.js Flow for public routes
  return NextResponse.next();
}

// Backwards compatibility alias for environments expecting middleware
export const middleware = proxy;

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - static image extensions (svg, png, jpg, jpeg, gif, webp)
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
