import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { isTestHarnessEnabled } from '@/lib/env';

const ALLOWED_ORIGIN_PATTERNS = [
  /^https:\/\/(?:[a-zA-Z0-9-]+\.)*gitcontextgen\.com$/,
  /^https:\/\/repopulse-ai\.singhnaveen360\.workers\.dev$/,
  /^https?:\/\/localhost(?::\d+)?$/,
  /^https?:\/\/127\.0\.0\.1(?::\d+)?$/,
];

function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return true; // Non-CORS requests (same-origin, curl, server-to-server)
  
  // Always allow configured public app URL
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl && origin === new URL(appUrl).origin) {
    return true;
  }

  // Development localhost allowance
  if (process.env.NODE_ENV === 'development') {
    if (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')) {
      return true;
    }
  }

  return ALLOWED_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin));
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
  const host = request.headers.get('host') || '';
  const proto = request.headers.get('x-forwarded-proto');

  // 1. Production SSL/HTTPS Force Redirect
  if (process.env.NODE_ENV === 'production' && proto === 'http') {
    const targetHost = host || 'repopulse-ai.singhnaveen360.workers.dev';
    return NextResponse.redirect(`https://${targetHost}${pathname}${search}`, {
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
    const defaultOrigin = process.env.NEXT_PUBLIC_APP_URL || 'https://gitcontextgen.com';
    const corsOrigin = allowed && origin ? origin : defaultOrigin;

    const allowedHeaders = isTestHarnessEnabled()
      ? 'Content-Type, Authorization, x-dodo-signature, x-forwarded-host, Accept, x-test-user-id, x-mock-user-id'
      : 'Content-Type, Authorization, x-dodo-signature, x-forwarded-host, Accept';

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
      const loginUrl = new URL('/auth/login', request.url);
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
