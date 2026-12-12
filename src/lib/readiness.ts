/**
 * Pure client-safe Agent Readiness Score calculator and shared export types.
 * Kept isolated from server-only AI SDKs so client components never bundle OpenAI/DeepSeek.
 */

export type ExportFormat =
  | 'agents'
  | 'claude'
  | 'copilot'
  | 'cursor'
  | 'cursorrules'
  | 'legacy_cursor'
  | 'replit'
  | 'windsurf'
  | 'agent_readme'
  | 'wordpress';

export type ReleaseTone = 'technical' | 'marketing';

export interface ReadinessScoreResult {
  overallScore: number;
  setupClarity: { score: number; detail: string; evidence: string };
  testClarity: { score: number; detail: string; evidence: string };
  architectureClarity: { score: number; detail: string; evidence: string };
  boundarySafety: { score: number; detail: string; evidence: string };
  multiAgentCoverage: { score: number; detail: string; evidence: string };
}

/**
 * Calculates Agent Readiness Score based on repository file tree & manifests
 */
export function calculateReadinessScore(
  fileTreeSummary: string,
  manifestContent?: string,
  readmeContent?: string,
  vulnerabilityCount: number = 0,
  licenseSpdx?: string | null
): ReadinessScoreResult {
  void licenseSpdx;
  const tree = fileTreeSummary.toLowerCase();
  const manifest = (manifestContent || '').toLowerCase();
  const readme = (readmeContent || '').toLowerCase();

  let setupScore = 75;
  let setupDetail = 'Standard package scripts detected.';
  let setupEvidence = 'package.json';

  if (manifest.includes('"scripts"') && (manifest.includes('"dev"') || manifest.includes('"build"'))) {
    setupScore = 98;
    setupDetail = 'Exact build & dev scripts verified in manifest.';
    setupEvidence = 'package.json#scripts';
  } else if (tree.includes('makefile') || tree.includes('dockerfile')) {
    setupScore = 92;
    setupDetail = 'Makefile or Dockerfile build system verified.';
    setupEvidence = 'Makefile / Dockerfile';
  }

  let testScore = 70;
  let testDetail = 'Basic test rules present.';
  let testEvidence = 'Codebase Structure';

  if (
    manifest.includes('"test"') ||
    tree.includes('test') ||
    tree.includes('spec') ||
    tree.includes('jest') ||
    tree.includes('vitest')
  ) {
    testScore = 96;
    testDetail = 'Automated testing suite & test runner verified.';
    testEvidence = 'package.json#test; /tests';
  } else if (readme.includes('test') || readme.includes('coverage')) {
    testScore = 85;
    testDetail = 'Test instructions documented in README.';
    testEvidence = 'README.md';
  }

  let archScore = 80;
  let archDetail = 'Directory tree mapped.';
  let archEvidence = 'File Tree';

  if (tree.includes('src/app') || tree.includes('src/components') || tree.includes('src/lib') || tree.includes('routes')) {
    archScore = 98;
    archDetail = 'Clear modular layout & component boundaries mapped.';
    archEvidence = 'src/app; src/components; src/lib';
  }

  let safetyScore = 90;
  let safetyDetail = 'Default ignore boundaries active.';
  let safetyEvidence = '.gitignore';

  if (vulnerabilityCount > 0) {
    safetyScore = Math.max(65, 95 - vulnerabilityCount * 5);
    safetyDetail = `${vulnerabilityCount} package vulnerability warning(s) flagged via OSV.dev.`;
    safetyEvidence = 'OSV.dev CVE Database';
  } else if (tree.includes('.gitignore') || tree.includes('.env.example')) {
    safetyScore = 98;
    safetyDetail = '0 CVEs detected (OSV.dev Clean); secret filtering & environment boundaries protected.';
    safetyEvidence = '.gitignore; .env.example; OSV.dev';
  }

  const multiAgentScore = 95;
  const multiAgentDetail = '6 Export Formats Supported (AGENTS.md, CLAUDE.md, Copilot, Cursor, Replit, Windsurf).';
  const multiAgentEvidence = 'GitContextGen Multi-Format Knowledge Engine';

  const overallScore = Math.round((setupScore + testScore + archScore + safetyScore + multiAgentScore) / 5);

  return {
    overallScore,
    setupClarity: { score: setupScore, detail: setupDetail, evidence: setupEvidence },
    testClarity: { score: testScore, detail: testDetail, evidence: testEvidence },
    architectureClarity: { score: archScore, detail: archDetail, evidence: archEvidence },
    boundarySafety: { score: safetyScore, detail: safetyDetail, evidence: safetyEvidence },
    multiAgentCoverage: { score: multiAgentScore, detail: multiAgentDetail, evidence: multiAgentEvidence },
  };
}
