/**
 * Centralized application URL and contact configuration.
 * Derived strictly from NEXT_PUBLIC_APP_URL and NEXT_PUBLIC_SUPPORT_EMAIL
 * so switching domains requires only a single config change.
 */

function resolveAppUrl(): URL {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (!raw || raw === 'undefined' || raw === 'null') {
    if (isProd) {
      throw new Error(
        'Configuration error: NEXT_PUBLIC_APP_URL is required in production and must be an https:// URL.'
      );
    }
    return new URL('http://localhost:3000');
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Configuration error: NEXT_PUBLIC_APP_URL is not a valid URL.');
  }

  if (isProd && parsed.protocol !== 'https:') {
    throw new Error(
      `Configuration error: NEXT_PUBLIC_APP_URL must use https:// in production (got ${parsed.protocol}).`
    );
  }

  return parsed;
}

const resolvedUrl = resolveAppUrl();

export const APP_URL: string = resolvedUrl.origin;
export const APP_ORIGIN: string = resolvedUrl.origin;
export const APP_HOST: string = resolvedUrl.host;
export const SUPPORT_EMAIL: string | undefined =
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() || undefined;
