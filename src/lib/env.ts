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
