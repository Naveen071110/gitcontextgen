Object.assign(process.env, {
  NODE_ENV: process.env.NODE_ENV || 'test',
  ALLOW_TEST_HEADERS: 'true',
});

import { execSync } from 'child_process';

const suites = [
  { name: 'Phase 1: Auth & Login Loop Integrity', file: 'tests/auth-integrity.test.ts' },
  { name: 'Phase 2: Database Schema & Dual-Mode Fallback', file: 'tests/db-resilience.test.ts' },
  { name: 'Phase 3: Dodo Payments Webhook & Subscription Gate', file: 'tests/webhook-signature.test.ts' },
  { name: 'Phase 4: Unified Rules Parser & L2 Cache Eviction', file: 'tests/prompt-sanitizer.test.ts' },
  { name: 'Phase 5: MCP Local Server & Concurrency Lock', file: 'tests/mcp-lock-protocol.test.ts' },
  { name: 'Phase 6: Monetization Analyzer Engine & Atomic Persistence', file: 'tests/analyzer-engine.test.ts' },
  { name: 'Phase 7: Checkout Redirection & Analyzer Timeout Gates', file: 'tests/checkout-and-timeout.test.ts' },
  { name: 'Phase 8: Excel (.xlsx) & CSV Export Utilities', file: 'tests/export-utility.test.ts' },
  { name: 'Phase 9: MCP Persistent Agent Memory Engine & Mutex Referee', file: 'tests/mcp-memory-engine.test.ts' },
  { name: 'Phase 10: DeepSeek Cost-Guardrail & Anti-Abuse Engine', file: 'tests/deepseek-guardrail.test.ts' },
  { name: 'Phase 11: Pre-Launch Security Regression & Isolation', file: 'tests/security-regression.test.ts' },
  { name: 'Phase 12: Second Brain Memory, Remote MCP & Trust Verification', file: 'tests/second-brain-and-trust.test.ts' },
  { name: 'Phase 13: Quality Programme Regression & Fixture Suite', file: 'tests/phase10-quality-regression.test.ts' },
];

console.log('='.repeat(78));
console.log('🚀 RUNNING COMPLETE DEVSECOPS & QA PRODUCTION READINESS TEST SUITE');
console.log('='.repeat(78));

let passed = 0;
let failed = 0;

for (const suite of suites) {
  console.log(`\n▶️ Executing [${suite.name}] (${suite.file})...`);
  try {
    execSync(`npx tsx ${suite.file}`, { stdio: 'inherit' });
    passed++;
  } catch {
    failed++;
    console.error(`❌ Suite failed: ${suite.name}`);
  }
}

console.log('\n' + '='.repeat(78));
const pct = suites.length > 0 ? Math.round((passed / suites.length) * 100) : 0;
console.log(`📊 FINAL QA SCORECARD: ${passed}/${suites.length} SUITES PASSED (${pct}% — ${failed === 0 ? 'SUCCESS' : `${failed} FAILED`})`);
console.log('='.repeat(78));

if (failed > 0) {
  process.exit(1);
}
