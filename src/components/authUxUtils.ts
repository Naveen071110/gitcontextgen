export const DEFAULT_AUTH_DESTINATION = '/dashboard';

const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;
const ENCODED_SLASH_OR_BACKSLASH_REGEX = /%(?:2f|5c)/i;
const SCHEME_BEFORE_SEPARATOR_REGEX = /^\/[^/?#]*:/;
const SAFE_REPO_SEGMENT_REGEX = /^[A-Za-z0-9._-]+$/;
const MAX_AUTH_REDIRECT_LENGTH = 512;
const MAX_REPO_SEGMENT_LENGTH = 100;
const MAX_ERROR_MESSAGE_LENGTH = 180;

const KNOWN_AUTH_ERRORS = new Map<string, string>([
  ['access_denied', 'GitHub sign-in was cancelled. You can try again whenever you are ready.'],
  ['invalid_request', 'The authentication request was invalid. Please try signing in again.'],
  ['unauthorized_client', 'GitHub sign-in is temporarily unavailable. Please try again later.'],
  ['server_error', 'Authentication failed due to a temporary server error. Please try again.'],
  ['temporarily_unavailable', 'Authentication service is temporarily unavailable. Please try again shortly.'],
  ['could not authenticate with github', 'Could not authenticate with GitHub. Please try signing in again.'],
  ['please sign in to view this project.', 'Please sign in to view this project.'],
  ['please sign in to access your dashboard.', 'Please sign in to access your dashboard.'],
  ['session expired', 'Your session has expired. Please sign in again.'],
]);

function hasUnsafeDecodedPath(raw: string): boolean {
  let current = raw;
  for (let pass = 0; pass < 3; pass++) {
    if (
      CONTROL_CHAR_REGEX.test(current) ||
      current.includes('\\') ||
      current.startsWith('//') ||
      current.startsWith('/\\') ||
      SCHEME_BEFORE_SEPARATOR_REGEX.test(current)
    ) {
      return true;
    }

    const pathOnly = current.split(/[?#]/, 1)[0] || '';
    if (ENCODED_SLASH_OR_BACKSLASH_REGEX.test(pathOnly)) {
      return true;
    }

    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return true;
    }
    if (decoded === current) {
      return false;
    }
    current = decoded;
  }

  // Reject deeply nested multi-encoded inputs
  return current.includes('%');
}

export function sanitizeClientRedirectPath(
  raw: string | null | undefined,
  fallback: string = DEFAULT_AUTH_DESTINATION
): string {
  if (typeof raw !== 'string') return fallback;
  if (raw.length === 0 || raw.length > MAX_AUTH_REDIRECT_LENGTH) return fallback;
  if (raw !== raw.trim()) return fallback;
  if (!raw.startsWith('/')) return fallback;
  if (hasUnsafeDecodedPath(raw)) return fallback;

  try {
    const parsed = new URL(raw, 'https://local.invalid');
    if (parsed.origin !== 'https://local.invalid') return fallback;
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return fallback;
    const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (hasUnsafeDecodedPath(normalized)) return fallback;
    return normalized;
  } catch {
    return fallback;
  }
}

export function sanitizeRepoParam(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_REPO_SEGMENT_LENGTH) return null;
  if (trimmed === '.' || trimmed === '..') return null;
  if (!SAFE_REPO_SEGMENT_REGEX.test(trimmed)) return null;
  return trimmed;
}

export interface SafeAuthParams {
  next: string | null;
  saveOwner: string | null;
  saveRepo: string | null;
}

export function extractSafeAuthParams(search: string | null | undefined): SafeAuthParams {
  const params = new URLSearchParams(search || '');
  const rawNext = params.get('next') ?? params.get('redirect');
  const next = rawNext !== null ? sanitizeClientRedirectPath(rawNext) : null;

  const owner = sanitizeRepoParam(params.get('save_owner'));
  const repo = sanitizeRepoParam(params.get('save_repo'));
  const hasPair = Boolean(owner && repo);

  return {
    next,
    saveOwner: hasPair ? owner : null,
    saveRepo: hasPair ? repo : null,
  };
}

function appendSafeParams(target: URLSearchParams, safe: SafeAuthParams): void {
  if (safe.next) target.set('next', safe.next);
  if (safe.saveOwner && safe.saveRepo) {
    target.set('save_owner', safe.saveOwner);
    target.set('save_repo', safe.saveRepo);
  }
}

export function buildAuthSwitchHref(
  targetPath: '/auth/login' | '/auth/signup',
  search: string | null | undefined
): string {
  const safe = extractSafeAuthParams(search);
  const query = new URLSearchParams();
  appendSafeParams(query, safe);
  const qs = query.toString();
  return qs ? `${targetPath}?${qs}` : targetPath;
}

export function buildAuthCallbackUrl(origin: string, search: string | null | undefined): string {
  const callbackUrl = new URL('/auth/callback', origin);
  const safe = extractSafeAuthParams(search);
  appendSafeParams(callbackUrl.searchParams, safe);
  return callbackUrl.toString();
}

export function mapSafeAuthError(search: string | null | undefined): string | null {
  const params = new URLSearchParams(search || '');
  const rawError = params.get('error');
  if (!rawError) return null;

  const normalized = rawError.trim().toLowerCase();
  if (!normalized) return null;

  const mapped = KNOWN_AUTH_ERRORS.get(normalized);
  if (mapped) return mapped;

  // Never reflect untrusted raw error_description or arbitrary error payloads
  return 'Authentication could not be completed. Please try signing in again.';
}

export function mapOAuthClientError(err: unknown, fallbackMessage: string): string {
  const candidate =
    typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string'
      ? err.message.trim()
      : '';
  const lower = candidate.toLowerCase();
  if (lower.includes('access_denied') || lower.includes('cancel')) {
    return 'GitHub sign-in was cancelled. You can try again whenever you are ready.';
  }
  if (lower.includes('network') || lower.includes('fetch')) {
    return 'Network error while starting GitHub authentication. Please try again.';
  }
  if (candidate.length > 0 && candidate.length <= MAX_ERROR_MESSAGE_LENGTH) {
    const known = KNOWN_AUTH_ERRORS.get(lower);
    if (known) return known;
  }
  return fallbackMessage;
}
