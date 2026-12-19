export interface SanitizeAuditFinding {
  label: string;
  count: number;
}

export interface SanitizeMcpAuditResult {
  sanitizedText: string;
  redactionsCount: number;
  redactedClasses: string[];
  findings: SanitizeAuditFinding[];
}

const SECRET_RULES: Array<{ label: string; pattern: RegExp; replacement: string }> = [
  { label: 'AWS Access Key', pattern: /AKIA[0-9A-Z]{16}/g, replacement: '[REDACTED_AWS_KEY]' },
  { label: 'GitHub PAT', pattern: /ghp_[a-zA-Z0-9]{36}/g, replacement: '[REDACTED_GITHUB_TOKEN]' },
  { label: 'GitHub Fine-Grained Token', pattern: /github_pat_[a-zA-Z0-9_]{22,}/g, replacement: '[REDACTED_GITHUB_TOKEN]' },
  { label: 'GitHub App / OAuth Token', pattern: /gh[ours]_[a-zA-Z0-9]{30,}/g, replacement: '[REDACTED_GITHUB_TOKEN]' },
  { label: 'Anthropic Key', pattern: /sk-ant-[a-zA-Z0-9_-]{20,}/g, replacement: '[REDACTED_ANTHROPIC_KEY]' },
  { label: 'OpenAI / DeepSeek Key', pattern: /sk-(?!ant-)[a-zA-Z0-9_-]{24,}/g, replacement: '[REDACTED_API_KEY]' },
  { label: 'Google / Gemini API Key', pattern: /AIza[0-9A-Za-z_-]{35}/g, replacement: '[REDACTED_GOOGLE_KEY]' },
  { label: 'Stripe Secret / Webhook Key', pattern: /(?:sk_live|rk_live|whsec)_[a-zA-Z0-9]{20,}/g, replacement: '[REDACTED_STRIPE_KEY]' },
  { label: 'Slack Token', pattern: /xox[baprs]-[0-9A-Za-z-]{16,}/g, replacement: '[REDACTED_SLACK_TOKEN]' },
  { label: 'Resend API Key', pattern: /re_[a-zA-Z0-9_]{24,}/g, replacement: '[REDACTED_RESEND_KEY]' },
  { label: 'Dodo Payments Key', pattern: /dodo_(?:live|test)_[a-zA-Z0-9_-]{16,}/g, replacement: '[REDACTED_DODO_KEY]' },
  { label: 'Signed JWT Token', pattern: /eyJ[a-zA-Z0-9_-]{10,}\.eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/g, replacement: '[REDACTED_JWT_TOKEN]' },
  { label: 'Bearer Auth Header', pattern: /Bearer\s+[a-zA-Z0-9_.-]{20,}/gi, replacement: 'Bearer [REDACTED_TOKEN]' },
  {
    label: 'Private Key Block',
    pattern: /-----BEGIN\s+(?:RSA\s+|EC\s+|DSA\s+|OPENSSH\s+|PGP\s+)?PRIVATE\s+KEY-----[\s\S]*?-----END\s+(?:RSA\s+|EC\s+|DSA\s+|OPENSSH\s+|PGP\s+)?PRIVATE\s+KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY_BLOCK]',
  },
  {
    label: 'Database Connection URI',
    pattern: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis(?:s)?):\/\/[^:\s'"`]+:[^@\s'"`]+@[^\s'"`]+/gi,
    replacement: '[REDACTED_DB_URI]',
  },
  {
    label: 'Environment Secret Assignment',
    pattern: /^([A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIALS|DSN)[A-Z0-9_]*)\s*=\s*['"]?(?!\[REDACTED)[^\s\r\n'"]{8,}['"]?/gm,
    replacement: '$1=[REDACTED_ENV_SECRET]',
  },
];

export function sanitizeMcpTextWithAudit(text: string): SanitizeMcpAuditResult {
  if (!text) {
    return { sanitizedText: '', redactionsCount: 0, redactedClasses: [], findings: [] };
  }

  let sanitizedText = text;
  let redactionsCount = 0;
  const redactedClasses: string[] = [];
  const findings: SanitizeAuditFinding[] = [];

  for (const rule of SECRET_RULES) {
    let ruleMatches = 0;
    sanitizedText = sanitizedText.replace(rule.pattern, (...args) => {
      ruleMatches += 1;
      redactionsCount += 1;
      if (rule.replacement === '$1=[REDACTED_ENV_SECRET]' && typeof args[1] === 'string') {
        return `${args[1]}=[REDACTED_ENV_SECRET]`;
      }
      return rule.replacement;
    });
    if (ruleMatches > 0) {
      redactedClasses.push(rule.label);
      findings.push({ label: rule.label, count: ruleMatches });
    }
  }

  return { sanitizedText, redactionsCount, redactedClasses, findings };
}

export function sanitizeMcpText(text: string): string {
  return sanitizeMcpTextWithAudit(text).sanitizedText;
}
