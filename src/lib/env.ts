/**
 * Centralized fail-closed runtime environment feature and test harness flags.
 * Unset flags always evaluate to false.
 */

/**
 * Returns true ONLY when explicitly running in 'test' or 'development' mode
 * AND ALLOW_TEST_HEADERS === 'true'. An unset NODE_ENV strictly returns false.
 */
export function isTestHarnessEnabled(): boolean {
  const nodeEnv = process.env.NODE_ENV;
  const isDevOrTest = nodeEnv === 'test' || nodeEnv === 'development';
  return isDevOrTest && process.env.ALLOW_TEST_HEADERS === 'true';
}

/**
 * Server-side payment feature gate. Never exposed as NEXT_PUBLIC_*.
 * Returns true ONLY when PAYMENTS_ENABLED === 'true'.
 */
export function paymentsEnabled(): boolean {
  return process.env.PAYMENTS_ENABLED === 'true';
}

/**
 * Server-side webhook/public-changelog feature gate.
 * Returns true ONLY when CHANGELOG_ENABLED === 'true'.
 */
export function changelogEnabled(): boolean {
  return process.env.CHANGELOG_ENABLED === 'true';
}

const CANONICAL_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/**
 * Validates an exact 36-character canonical UUID string, normalizes it to
 * lowercase, and rejects the nil UUID and any non-string/malformed value.
 */
function parseStrictNonNilUuid(value: unknown): string | null {
  if (typeof value !== 'string' || value.length !== 36) {
    return null;
  }
  const normalized = value.toLowerCase();
  if (!CANONICAL_UUID_REGEX.test(normalized) || normalized === NIL_UUID) {
    return null;
  }
  return normalized;
}

/**
 * Server-side authorization helper ONLY. Do not import into client components
 * or expose FOUNDER_TEST_USER_IDS via a NEXT_PUBLIC_* variable.
 *
 * Reads the comma-separated FOUNDER_TEST_USER_IDS environment variable and
 * returns a fresh, deduplicated array of lowercase canonical non-nil UUIDs.
 * Malformed entries are dropped individually; missing, empty, whitespace-only,
 * or inaccessible values fail closed to an empty array. Never logs values.
 */
export function getFounderTestUserIds(): string[] {
  try {
    if (typeof process === 'undefined' || !process?.env) {
      return [];
    }
    const raw = process.env.FOUNDER_TEST_USER_IDS;
    if (typeof raw !== 'string' || raw.trim() === '') {
      return [];
    }

    const unique = new Set<string>();
    for (const entry of raw.split(',')) {
      const normalized = parseStrictNonNilUuid(entry.trim());
      if (normalized) {
        unique.add(normalized);
      }
    }
    return Array.from(unique);
  } catch {
    return [];
  }
}

/**
 * Server-side authorization helper ONLY. Do not import into client components.
 *
 * Fail-closed check returning true ONLY when userId is an exact 36-character
 * canonical non-nil UUID matching a normalized entry in FOUNDER_TEST_USER_IDS.
 * Leading/trailing whitespace, malformed values, nil UUIDs, missing/empty/invalid
 * configuration, and unexpected runtime errors all strictly return false.
 */
export function isAuthorizedFounderTestUser(
  userId: string | null | undefined
): boolean {
  try {
    const normalizedUserId = parseStrictNonNilUuid(userId);
    if (!normalizedUserId) {
      return false;
    }
    const allowedIds = getFounderTestUserIds();
    if (allowedIds.length === 0) {
      return false;
    }
    return allowedIds.includes(normalizedUserId);
  } catch {
    return false;
  }
}
