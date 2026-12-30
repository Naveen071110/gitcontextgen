import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import type { RepositoryAnalysisResult } from '../src/lib/types';
import {
  getSelectedCommitSha,
  getSelectedEngineMode,
  getSelectedFileTreeInfo,
  getSelectedRepoUrl,
  getSelectedVulnerabilityStatus,
  resolveSelectedAnalysisView,
} from '../src/components/selectedAnalysis';
import { buildUniversalLlmPrimer } from '../src/lib/primer';

console.log('==============================================================================');
console.log('🧪 Phase 2B.2C: Prior Baseline Isolation & Data Integrity Regression Suite');
console.log('==============================================================================');

const analysisA = {
  owner: 'acme',
  repo: 'alpha-prior',
  repoUrl: 'https://github.com/acme/alpha-prior',
  defaultBranch: 'master',
  analyzedAt: '2026-12-20T10:00:00.000Z',
  analysisEngine: 'local',
  deepseekEnhanced: false,
  vulnerabilityCount: 2,
  criticalVulnerabilityCount: 1,
  licenseSpdx: 'Apache-2.0',
  commitSha: '1111111aaaaaaa',
  fileTreeSummary: [
    '[DIR] src',
    '[FILE] src/old-entry.ts',
    '[FILE] Cargo.toml',
  ].join('\n'),
  contextMarkdown: '# CLAUDE.md — alpha-prior',
  mermaidArchitecture: 'graph TD; A[Old] --> B[Core]',
  krokiDiagramUrls: {
    svgUrl: 'https://kroki.io/mermaid/svg/prior-alpha',
    pngUrl: 'https://kroki.io/mermaid/png/prior-alpha',
    embedMarkdown: '![alpha](https://kroki.io/mermaid/svg/prior-alpha)',
  },
  monetizableOutputs: {
    framework: 'Rust',
    archetype: 'CLI_TOOL',
    onboarding: {
      claudeMd: '# CLAUDE.md — alpha-prior',
      agentsMd: '# AGENTS.md — alpha-prior',
      devCommands: ['cargo test'],
    },
    cursorRules: [
      { filename: '.cursor/rules/alpha.mdc', content: '# Alpha rule', framework: 'Rust' },
    ],
    architecture: {
      mermaidGraph: 'graph TD; A[Old] --> B[Core]',
      flowchartNodes: ['A', 'B'],
    },
    clientHandoffReport: {
      summary: 'Prior baseline summary for alpha.',
      categories: {
        newFeatures: ['Added CLI flag --alpha'],
        securityMaintenance: [],
        userExperience: [],
      },
    },
  },
} as unknown as RepositoryAnalysisResult;

const analysisB = {
  owner: 'globex',
  repo: 'beta-latest',
  repoUrl: 'https://github.com/globex/beta-latest',
  defaultBranch: 'main',
  analyzedAt: '2026-12-28T12:00:00.000Z',
  analysisEngine: 'deepseek',
  deepseekEnhanced: true,
  vulnerabilityCount: 0,
  criticalVulnerabilityCount: 0,
  licenseSpdx: 'MIT',
  commitSha: '9999999bbbbbbb',
  fileTreeSummary: [
    '[DIR] app',
    '[FILE] app/page.tsx',
    '[FILE] package.json',
    '[FILE] tsconfig.json',
    '... and 42 more files',
  ].join('\n'),
  contextMarkdown: '# CLAUDE.md — beta-latest',
  mermaidArchitecture: 'graph TD; X[Web] --> Y[API]',
  krokiDiagramUrls: {
    svgUrl: 'https://kroki.io/mermaid/svg/latest-beta',
    pngUrl: 'https://kroki.io/mermaid/png/latest-beta',
    embedMarkdown: '![beta](https://kroki.io/mermaid/svg/latest-beta)',
  },
  monetizableOutputs: {
    framework: 'Next.js',
    archetype: 'SAAS_WEB_APP',
    onboarding: {
      claudeMd: '# CLAUDE.md — beta-latest',
      agentsMd: '# AGENTS.md — beta-latest',
      devCommands: ['npm run build'],
    },
    cursorRules: [
      { filename: '.cursor/rules/beta.mdc', content: '# Beta rule', framework: 'Next.js' },
    ],
    architecture: {
      mermaidGraph: 'graph TD; X[Web] --> Y[API]',
      flowchartNodes: ['X', 'Y'],
    },
    clientHandoffReport: {
      summary: 'Latest summary for beta.',
      categories: {
        newFeatures: ['Launched Beta UI'],
        securityMaintenance: [],
        userExperience: [],
      },
    },
  },
} as unknown as RepositoryAnalysisResult;

// Incomplete historical snapshot (missing vulnerabilityCount, licenseSpdx, commitSha, repoUrl, fileTreeSummary, krokiDiagramUrls)
const incompletePriorC = {
  owner: 'acme',
  repo: 'gamma-legacy',
  defaultBranch: 'develop',
  analyzedAt: '2026-10-01T00:00:00.000Z',
  analysisEngine: 'local',
} as unknown as RepositoryAnalysisResult;

// TEST 1: Selecting analysis A (prior) returns A cleanly
{
  const viewA = resolveSelectedAnalysisView({
    latest: analysisB,
    previous: analysisA,
    view: 'prior',
  });
  assert.equal(viewA.activeView, 'prior');
  assert.equal(viewA.isHistorical, true);
  assert.equal(viewA.hasBaseline, true);
  assert.equal(viewA.selectedAnalysis.owner, 'acme');
  assert.equal(viewA.selectedAnalysis.repo, 'alpha-prior');
  assert.equal(getSelectedCommitSha(viewA.selectedAnalysis), '1111111aaaaaaa');
  assert.equal(getSelectedRepoUrl(viewA.selectedAnalysis), 'https://github.com/acme/alpha-prior');
  assert.equal(getSelectedEngineMode(viewA.selectedAnalysis), 'local');
  console.log('✅ PASS [1]: Selecting Prior Baseline A displays A identity, commit, URL, and engine.');
}

// TEST 2: Switching to analysis B (latest) updates every derived value
{
  const viewB = resolveSelectedAnalysisView({
    latest: analysisB,
    previous: analysisA,
    view: 'latest',
  });
  assert.equal(viewB.activeView, 'latest');
  assert.equal(viewB.isHistorical, false);
  assert.equal(viewB.selectedAnalysis.owner, 'globex');
  assert.equal(viewB.selectedAnalysis.repo, 'beta-latest');
  assert.equal(getSelectedCommitSha(viewB.selectedAnalysis), '9999999bbbbbbb');
  assert.equal(getSelectedRepoUrl(viewB.selectedAnalysis), 'https://github.com/globex/beta-latest');
  assert.equal(getSelectedEngineMode(viewB.selectedAnalysis), 'deepseek');
  console.log('✅ PASS [2]: Switching to Latest Analysis B updates all selected values.');
}

// TEST 3: Returning to A restores A identically without state corruption
{
  const backToA = resolveSelectedAnalysisView({
    latest: analysisB,
    previous: analysisA,
    view: 'prior',
  });
  assert.equal(backToA.selectedAnalysis, analysisA);
  assert.equal(backToA.selectedAnalysis.defaultBranch, 'master');
  assert.equal(backToA.selectedAnalysis.licenseSpdx, 'Apache-2.0');
  console.log('✅ PASS [3]: Returning to Prior Baseline A restores A cleanly.');
}

// TEST 4: File-tree parsing stays strictly isolated to selected analysis
{
  const treeA = getSelectedFileTreeInfo(analysisA.fileTreeSummary);
  const treeB = getSelectedFileTreeInfo(analysisB.fileTreeSummary);

  assert.equal(treeA.examinedFiles.length, 2);
  assert.equal(treeA.examinedDirs.length, 1);
  assert.equal(treeA.isTruncated, false);
  assert.equal(treeA.truncatedFilesCount, 0);
  assert.equal(treeA.lines.some((l) => l.includes('page.tsx')), false);

  assert.equal(treeB.examinedFiles.length, 3);
  assert.equal(treeB.examinedDirs.length, 1);
  assert.equal(treeB.isTruncated, true);
  assert.equal(treeB.truncatedFilesCount, 42);
  assert.equal(treeB.lines.some((l) => l.includes('old-entry.ts')), false);
  console.log('✅ PASS [4]: File-tree counts, entries, and truncation never leak across analyses.');
}

// TEST 5: Summaries (Universal Primer) and vulnerability status reflect selected analysis only
{
  const primerA = buildUniversalLlmPrimer(analysisA, []);
  const primerB = buildUniversalLlmPrimer(analysisB, []);
  assert.match(primerA, /acme\/alpha-prior/);
  assert.doesNotMatch(primerA, /beta-latest/);
  assert.match(primerB, /globex\/beta-latest/);
  assert.doesNotMatch(primerB, /alpha-prior/);

  const vulnA = getSelectedVulnerabilityStatus(analysisA);
  const vulnB = getSelectedVulnerabilityStatus(analysisB);
  assert.equal(vulnA.reported, true);
  assert.equal(vulnA.badgeText, '2 Advisories Flagged');
  assert.match(vulnA.receiptText, /1 critical/);
  assert.equal(vulnB.reported, true);
  assert.equal(vulnB.badgeText, '0 Advisories Reported');
  console.log('✅ PASS [5]: Summaries and vulnerability status reflect selected analysis only.');
}

// TEST 6: Incomplete historical snapshot never falls back to unrelated latest data or fake 0 CVEs
{
  const viewC = resolveSelectedAnalysisView({
    latest: analysisB,
    previous: incompletePriorC,
    view: 'prior',
  });
  const vulnC = getSelectedVulnerabilityStatus(viewC.selectedAnalysis);
  const treeC = getSelectedFileTreeInfo(viewC.selectedAnalysis.fileTreeSummary);

  assert.equal(getSelectedCommitSha(viewC.selectedAnalysis), null);
  assert.equal(getSelectedRepoUrl(viewC.selectedAnalysis), 'https://github.com/acme/gamma-legacy');
  assert.equal(vulnC.reported, false);
  assert.equal(vulnC.badgeText, 'Not reported by this analysis');
  assert.equal(vulnC.receiptText, 'Not reported by this analysis');
  assert.equal(vulnC.summaryText, 'Not reported by this analysis');
  assert.equal(treeC.lines.length, 0);
  assert.equal(treeC.isTruncated, false);
  assert.equal(viewC.selectedAnalysis.licenseSpdx, undefined);
  assert.equal(viewC.selectedAnalysis.krokiDiagramUrls, undefined);

  // When no prior baseline exists, view safely collapses back to latest
  const viewNoPrior = resolveSelectedAnalysisView({
    latest: analysisB,
    previous: null,
    view: 'prior',
  });
  assert.equal(viewNoPrior.activeView, 'latest');
  assert.equal(viewNoPrior.isHistorical, false);
  assert.equal(viewNoPrior.selectedAnalysis, analysisB);
  console.log('✅ PASS [6]: Missing historical fields never fall back to unrelated latest data.');
}

// TEST 7: Source wiring guarantees child components, exports, and instructions use selectedAnalysis
{
  const repoRoot = path.resolve(__dirname, '..');
  const workspaceSrc = fs.readFileSync(path.join(repoRoot, 'src/components/RepoWorkspaceView.tsx'), 'utf8');

  // Exports must stay wired to activeAnalysisResult (alias of selectedAnalysis)
  assert.match(workspaceSrc, /downloadExcelWorkbook\(activeAnalysisResult\)/);
  assert.match(workspaceSrc, /downloadFileInventoryCsv\(activeAnalysisResult\)/);
  assert.match(workspaceSrc, /downloadClientHandoffCsv\(activeAnalysisResult\)/);
  assert.match(workspaceSrc, /const activeAnalysisResult = selectedAnalysis;/);

  // Child components must receive selectedAnalysis, never raw result
  assert.match(workspaceSrc, /<McpExplorerSandbox repo=\{selectedAnalysis\} \/>/);
  assert.match(workspaceSrc, /<MermaidDiagram chart=\{mermaidGraph\} krokiUrls=\{selectedAnalysis\.krokiDiagramUrls\} \/>/);
  assert.doesNotMatch(workspaceSrc, /<McpExplorerSandbox repo=\{result\} \/>/);
  assert.doesNotMatch(workspaceSrc, /krokiUrls=\{result\.krokiDiagramUrls\}/);

  // No leaked result.* in fileTreeLines, header badge/branch/link, Tab 0 cards/receipt, or instruction templates
  assert.doesNotMatch(workspaceSrc, /const fileTreeLines = \(result\.fileTreeSummary/);
  assert.doesNotMatch(workspaceSrc, /REPO_NAME:\s*result\.repo/);
  assert.doesNotMatch(workspaceSrc, /href=\{result\.repoUrl/);
  assert.doesNotMatch(workspaceSrc, /result\.licenseSpdx/);
  assert.doesNotMatch(workspaceSrc, /result\.vulnerabilityCount/);
  assert.doesNotMatch(workspaceSrc, /result\.analysisEngine/);
  assert.doesNotMatch(workspaceSrc, /Client Progress Report — \$\{result\.repo\}/);
  assert.doesNotMatch(workspaceSrc, /GitHub Copilot Custom Instructions — \$\{result\.repo\}/);
  assert.doesNotMatch(workspaceSrc, /GitHub Copilot Custom Instructions for \$\{result\.repo\}/);
  assert.doesNotMatch(workspaceSrc, /Windsurf Cascade Rules for \$\{result\.repo\}/);
  assert.doesNotMatch(workspaceSrc, /\{result\.repo\}\/\.cursor\/rules\//);
  // Non-modal workspace areas (shareableMarkdownSummary & Tab 5 Card 3) must use selectedParsed, not comparisonResult.currentParsed
  const beforeComparisonModal = workspaceSrc.slice(0, workspaceSrc.indexOf('isComparisonOpen &&'));
  assert.doesNotMatch(beforeComparisonModal, /comparisonResult\.currentParsed\.fileCount/);
  assert.equal((workspaceSrc.match(/selectedParsed\.(fileCount|dirCount|isTruncated)/g) || []).length >= 6, true);
  console.log('✅ PASS [7]: All exports, child component props, cards, and summaries isolate selectedAnalysis.');
}

// TEST 8: ARCHETYPE_BADGES & resolveArchetypeBadge handle UNKNOWN and missing values honestly
{
  const repoRoot = path.resolve(__dirname, '..');
  const workspaceSrc = fs.readFileSync(path.join(repoRoot, 'src/components/RepoWorkspaceView.tsx'), 'utf8');
  const startIdx = workspaceSrc.indexOf('export const ARCHETYPE_BADGES:');
  const endIdx = workspaceSrc.indexOf('// Helper: format relative time');
  assert.ok(startIdx >= 0 && endIdx > startIdx, 'Could not locate ARCHETYPE_BADGES block in RepoWorkspaceView.tsx');

  const snippet = workspaceSrc.slice(startIdx, endIdx);
  const transpiled = ts.transpileModule(snippet, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;

  const mod = { exports: {} as Record<string, unknown> };
  vm.runInNewContext(transpiled, { exports: mod.exports, module: mod });

  const badges = mod.exports.ARCHETYPE_BADGES as Record<string, { label: string; title: string }>;
  const resolveArchetypeBadge = mod.exports.resolveArchetypeBadge as (archetype?: string) => { label: string; title: string };

  assert.equal(badges.UNKNOWN?.label, 'UNKNOWN');
  for (const input of ['UNKNOWN', undefined, '', 'TOTALLY_INVALID', 'toString', 'constructor', '__proto__']) {
    const resolved = resolveArchetypeBadge(input);
    assert.equal(resolved.label, 'UNKNOWN', `Expected UNKNOWN badge for ${String(input)}, got ${resolved.label}`);
    assert.notEqual(resolved.label, 'SAAS WEB APP');
  }
  assert.equal(resolveArchetypeBadge('AI_AGENT').label, 'AI AGENT');
  assert.equal(resolveArchetypeBadge('SAAS_WEB_APP').label, 'SAAS WEB APP');
  assert.equal(resolveArchetypeBadge('CLI_TOOL').label, 'CLI TOOL');
  assert.equal(resolveArchetypeBadge('LIBRARY_SDK').label, 'LIBRARY SDK');
  assert.equal(resolveArchetypeBadge('CMS_PLUGIN').label, 'CMS PLUGIN');
  assert.equal(resolveArchetypeBadge('FRAMEWORK_INFRA').label, 'INFRASTRUCTURE');
  assert.equal(resolveArchetypeBadge('AGENT_SKILL').label, 'AGENT SKILL');
  assert.equal(resolveArchetypeBadge('FULL_APPLICATION').label, 'FULL APPLICATION');

  assert.match(workspaceSrc, /activeAnalysisResult\.archetype\s*\|\|\s*outputs\?\.archetype\s*\|\|\s*'UNKNOWN'/);
  assert.match(workspaceSrc, /const archetypeBadge = resolveArchetypeBadge\(currentArchetype\);/);
  assert.doesNotMatch(workspaceSrc, /ARCHETYPE_BADGES\[currentArchetype\]\s*\|\|\s*ARCHETYPE_BADGES\.SAAS_WEB_APP/);
  console.log('✅ PASS [8]: UNKNOWN, missing, invalid, and prototype-key archetypes resolve to UNKNOWN badge.');
}

console.log('==============================================================================');
console.log('🎉 PHASE 2B.2C: PRIOR BASELINE ISOLATION SUITE PASSED 100% (8/8 GROUPS)');
console.log('==============================================================================');
