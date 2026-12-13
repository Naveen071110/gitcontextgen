export const MAX_SCAN_FILE_SIZE_BYTES = 500 * 1024; // 500 KB ceiling to prevent ReDoS

const VENDOR_PATH_REGEX = /(?:^|[\\/])(node_modules|dist|build|\.next|\.open-next|vendor|wp-includes|wp-admin|out|coverage)[\\/]/i;

interface SecretRule {
  label: string;
  pattern: RegExp;
  replacement: string;
}

const SECRET_RULES: SecretRule[] = [
  { label: 'Stripe Key', pattern: /(?:sk|pk|rk)_(?:live|test)_[0-9a-zA-Z]{24,}/g, replacement: '[REDACTED_STRIPE_KEY]' },
  { label: 'AWS Access Key', pattern: /AKIA[0-9A-Z]{16}/g, replacement: '[REDACTED_AWS_KEY]' },
  { label: 'GitHub Token', pattern: /(?:ghp|gho|ghu|ghs|ghr)_[0-9a-zA-Z]{36}/g, replacement: '[REDACTED_GITHUB_TOKEN]' },
  { label: 'GitHub PAT', pattern: /github_pat_[0-9a-zA-Z]{22}_[0-9a-zA-Z]{59}/g, replacement: '[REDACTED_GITHUB_PAT]' },
  { label: 'Anthropic Key', pattern: /sk-ant-[0-9a-zA-Z]{32,}/g, replacement: '[REDACTED_ANTHROPIC_KEY]' },
  { label: 'OpenAI Key', pattern: /sk-proj-[0-9a-zA-Z]{32,}/g, replacement: '[REDACTED_OPENAI_KEY]' },
  { label: 'AI / Secret Key', pattern: /sk-[0-9a-zA-Z]{32,}/g, replacement: '[REDACTED_API_KEY]' },
  { label: 'Google API Key', pattern: /AIza[0-9A-Za-z_-]{35}/g, replacement: '[REDACTED_GOOGLE_KEY]' },
  { label: 'Slack Token', pattern: /xox[baprs]-[0-9A-Za-z-]{10,}/g, replacement: '[REDACTED_SLACK_TOKEN]' },
  { label: 'Resend Key', pattern: /\bre_[0-9A-Za-z_]{20,}/g, replacement: '[REDACTED_RESEND_KEY]' },
  { label: 'Dodo Key', pattern: /\bdodo_(?:live|test)_[0-9A-Za-z_-]{16,}/g, replacement: '[REDACTED_DODO_KEY]' },
  { label: 'Signed JWT', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, replacement: '[REDACTED_JWT]' },
  { label: 'Private Key Block', pattern: /-----BEGIN (?:[A-Z0-9_-]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9_-]+ )?PRIVATE KEY-----/g, replacement: '[REDACTED_PRIVATE_KEY]' },
  { label: 'SSH Key', pattern: /ssh-(?:rsa|dss|ed25519)\s+[A-Za-z0-9+/=]{40,}/g, replacement: '[REDACTED_SSH_KEY]' },
  {
    label: 'Env Assignment',
    pattern: /(AWS_SECRET_ACCESS_KEY|AWS_ACCESS_KEY_ID|SECRET_KEY|API_KEY|AUTH_TOKEN|ACCESS_TOKEN|PRIVATE_KEY|PASSWORD|WEBHOOK_SECRET|DATABASE_URL|SUPABASE_KEY|SUPABASE_SERVICE_ROLE_KEY|DEEPSEEK_API_KEY|RESEND_API_KEY|CLOUDFLARE_API_TOKEN|DODO_API_KEY)\s*[:=]\s*["']?([^\s\r\n"']+)["']?/gi,
    replacement: '$1="[REDACTED_SECRET]"',
  },
  {
    label: 'Config Secret Field',
    pattern: /(api_key|secret_key|auth_token|access_token|password)\s*[:=]\s*["'][^"']+["']/gi,
    replacement: '$1: "[REDACTED_SECRET]"',
  },
];

export interface SecretAuditResult {
  sanitizedText: string;
  redactionsCount: number;
  redactedClasses: string[];
}

/**
 * Strips secrets and returns non-sensitive redaction counts & matched classes
 */
export function sanitizeSecretsWithAudit(text: string): SecretAuditResult {
  if (!text) return { sanitizedText: '', redactionsCount: 0, redactedClasses: [] };

  let result = text;
  let redactionsCount = 0;
  const classes = new Set<string>();

  for (const rule of SECRET_RULES) {
    const matches = result.match(rule.pattern);
    if (matches && matches.length > 0) {
      redactionsCount += matches.length;
      classes.add(rule.label);
      result = result.replace(rule.pattern, rule.replacement);
    }
  }

  return {
    sanitizedText: result,
    redactionsCount,
    redactedClasses: Array.from(classes),
  };
}

/**
 * Strips secrets, API keys, credentials, and tokens from text content
 */
export function sanitizeSecrets(text: string): string {
  return sanitizeSecretsWithAudit(text).sanitizedText;
}

/**
 * ReDoS-Safe Secret Sanitizer with file size and vendor directory gating
 */
export function safeSanitizeSecrets(content: string, filePath: string = 'file'): string {
  return safeSanitizeSecretsWithAudit(content, filePath).sanitizedText;
}

export function safeSanitizeSecretsWithAudit(content: string, filePath: string = 'file'): SecretAuditResult {
  if (!content) return { sanitizedText: '', redactionsCount: 0, redactedClasses: [] };

  const byteLength = Buffer.byteLength(content, 'utf8');
  const filename = filePath.split(/[\\/]/).pop() || filePath;

  if (byteLength > MAX_SCAN_FILE_SIZE_BYTES || VENDOR_PATH_REGEX.test(filePath)) {
    return {
      sanitizedText: `// [File: ${filename} size exceeded 500KB - skipped credentials scan for performance]\n`,
      redactionsCount: 0,
      redactedClasses: [],
    };
  }

  return sanitizeSecretsWithAudit(content);
}
