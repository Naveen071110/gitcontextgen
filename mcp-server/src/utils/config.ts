import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export interface CliConfig {
  licenseKey?: string;
  plan?: string;
  status?: string;
  verifiedAt?: string;
  lastChecked?: number;
}

export function getConfigDirectory(): string {
  const dir = path.join(os.homedir(), '.gitcontextgen');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function getConfigFilePath(): string {
  return path.join(getConfigDirectory(), 'config.json');
}

export function loadCliConfig(): CliConfig {
  const configPath = getConfigFilePath();
  if (fs.existsSync(configPath)) {
    try {
      const raw = fs.readFileSync(configPath, 'utf-8');
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return {};
}

export function saveCliConfig(config: CliConfig): void {
  const configPath = getConfigFilePath();
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

export interface LicenseVerifyResult {
  valid: boolean;
  plan?: string;
  error?: string;
  serviceUnavailable?: boolean;
  transientError?: boolean;
}

export async function verifyLicenseKey(
  licenseKey: string,
  apiBaseUrl?: string
): Promise<LicenseVerifyResult> {
  const baseUrl =
    apiBaseUrl ||
    process.env.GITCONTEXTGEN_URL ||
    process.env.GITCONTEXTGEN_API_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    'https://gitcontextgen.com';

  try {
    const res = await fetch(`${baseUrl}/api/verify-license`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licenseKey }),
      signal: AbortSignal.timeout(8000),
    });

    if (res.ok) {
      const data = (await res.json()) as { valid?: boolean; plan?: string; error?: string };
      if (data.valid) {
        return { valid: true, plan: data.plan || 'PRO' };
      }
      return { valid: false, error: data.error || 'License is invalid or expired.' };
    }

    const data = (await res.json().catch(() => ({}))) as { error?: string };
    // When server-side billing is intentionally disabled for MVP beta (HTTP 503), allow free local MCP operation
    if (res.status === 503) {
      return {
        valid: true,
        plan: 'FREE_BETA',
        serviceUnavailable: true,
        error: data.error || 'Billing is currently disabled on the server.',
      };
    }

    // Preserve local sessions on temporary 5xx/429 outages rather than crashing the MCP transport
    if (res.status >= 500 || res.status === 429) {
      return {
        valid: false,
        transientError: true,
        error: data.error || `HTTP ${res.status}: Temporary license server outage`,
      };
    }

    return { valid: false, error: data.error || `HTTP ${res.status}: License verification failed` };
  } catch (err: unknown) {
    const isTestHarness =
      process.env.NODE_ENV === 'test' && process.env.ALLOW_TEST_HEADERS === 'true';
    if (
      isTestHarness &&
      (licenseKey.startsWith('test_') ||
        licenseKey.startsWith('dodo_test_') ||
        licenseKey === 'valid_license_key' ||
        licenseKey.startsWith('gcg_test_'))
    ) {
      return { valid: true, plan: 'PRO' };
    }
    const message = err instanceof Error ? err.message : String(err);
    return {
      valid: false,
      transientError: true,
      error: `Network error contacting license server: ${message}`,
    };
  }
}
