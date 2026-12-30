import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isValidGitHubOwner, isValidGitHubRepo, sanitizeRedirectPath } from '@/lib/github';
import { APP_HOST, APP_ORIGIN } from '@/lib/config';

const SAFE_OAUTH_ERROR_MAP = new Map<string, string>([
  ['access_denied', 'access_denied'],
  ['invalid_request', 'invalid_request'],
  ['unauthorized_client', 'unauthorized_client'],
  ['server_error', 'server_error'],
  ['temporarily_unavailable', 'temporarily_unavailable'],
]);

const DEFAULT_OAUTH_ERROR_CODE = 'Could not authenticate with GitHub';
const ENCODED_SEPARATOR_REGEX = /%(?:2f|5c)/i;

function resolveSafeRedirectOrigin(request: Request): string {
  if (process.env.NODE_ENV === 'development') {
    try {
      const reqUrl = new URL(request.url);
      if (
        reqUrl.host === APP_HOST ||
        /^localhost(?::\d+)?$/i.test(reqUrl.host) ||
        /^127\.0\.0\.1(?::\d+)?$/i.test(reqUrl.host)
      ) {
        return reqUrl.origin;
      }
    } catch {
      // Fall back to APP_ORIGIN
    }
  }
  return APP_ORIGIN;
}

function sanitizeSafeNextPath(rawNext: string | null | undefined): string {
  if (!rawNext || typeof rawNext !== 'string') return '/dashboard';
  const pathOnly = rawNext.split(/[?#]/, 1)[0] || '';
  if (ENCODED_SEPARATOR_REGEX.test(pathOnly)) return '/dashboard';
  return sanitizeRedirectPath(rawNext, '/dashboard');
}

function mapInboundOAuthError(rawError: string | null): string {
  if (!rawError) return DEFAULT_OAUTH_ERROR_CODE;
  const normalized = rawError.trim().toLowerCase();
  return SAFE_OAUTH_ERROR_MAP.get(normalized) ?? DEFAULT_OAUTH_ERROR_CODE;
}

function buildLoginErrorUrl(
  origin: string,
  errorCode: string,
  safeNext: string,
  validPair: { owner: string; repo: string } | null
): string {
  const url = new URL('/auth/login', origin);
  url.searchParams.set('error', errorCode);
  if (safeNext && safeNext !== '/dashboard') {
    url.searchParams.set('next', safeNext);
  }
  if (validPair) {
    url.searchParams.set('save_owner', validPair.owner);
    url.searchParams.set('save_repo', validPair.repo);
  }
  return url.toString();
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code')?.trim() || '';
  const rawNext = searchParams.get('next') ?? searchParams.get('redirect');
  const rawInboundError = searchParams.get('error');
  const rawOwner = searchParams.get('save_owner')?.trim() || '';
  const rawRepo = searchParams.get('save_repo')?.trim() || '';

  // Enforce safe relative path: single leading '/', reject '//', schemes, backslashes, encoded separators
  const safeNext = sanitizeSafeNextPath(rawNext);
  const redirectOrigin = resolveSafeRedirectOrigin(request);

  // Strictly validate optional guest-save repository pair; never drop partial/invalid/blank params silently
  const hasAnySaveParam = searchParams.has('save_owner') || searchParams.has('save_repo');
  const hasValidSavePair = isValidGitHubOwner(rawOwner) && isValidGitHubRepo(rawRepo);
  const validPair = hasValidSavePair ? { owner: rawOwner, repo: rawRepo } : null;

  // Never reflect untrusted error_description; map inbound OAuth errors to allowlisted codes only
  if (rawInboundError) {
    const safeErrorCode = mapInboundOAuthError(rawInboundError);
    return NextResponse.redirect(buildLoginErrorUrl(redirectOrigin, safeErrorCode, safeNext, validPair));
  }

  if (!code) {
    return NextResponse.redirect(buildLoginErrorUrl(redirectOrigin, DEFAULT_OAUTH_ERROR_CODE, safeNext, validPair));
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(buildLoginErrorUrl(redirectOrigin, DEFAULT_OAUTH_ERROR_CODE, safeNext, validPair));
    }
  } catch (err) {
    console.error('[Auth Callback] Session exchange error:', err instanceof Error ? err.name : 'unknown_error');
    return NextResponse.redirect(buildLoginErrorUrl(redirectOrigin, 'server_error', safeNext, validPair));
  }

  // Thin zero-write callback: never writes to DB, never calls createAdminClient(), never runs analysis.
  // Hand off validated save intent to the dashboard for explicit authenticated POST confirmation.
  if (validPair) {
    const confirmUrl = new URL('/dashboard', redirectOrigin);
    confirmUrl.searchParams.set('save_status', 'confirm_save');
    confirmUrl.searchParams.set('save_owner', validPair.owner);
    confirmUrl.searchParams.set('save_repo', validPair.repo);
    return NextResponse.redirect(confirmUrl.toString());
  }

  if (hasAnySaveParam) {
    const invalidUrl = new URL('/dashboard', redirectOrigin);
    invalidUrl.searchParams.set('save_status', 'invalid_repo');
    return NextResponse.redirect(invalidUrl.toString());
  }

  return NextResponse.redirect(`${redirectOrigin}${safeNext}`);
}
