import {
  escapeCsvCell,
  safeFormatIsoDate,
  safeFormatIsoTimestamp,
  generateFileInventoryCsv,
  generateClientHandoffCsv,
  generateUnifiedCsv,
  extractInventoryRows,
  extractClientHandoffRows,
} from '../src/lib/export/csvExporter';
import {
  EXCEL_MAX_CELL_CHARS,
  clampExcelCellText,
  generateExcelWorkbook,
} from '../src/lib/export/excelExporter';
import { RepositoryAnalysisResult } from '../src/lib/types';
import * as XLSX from 'xlsx';

export async function runExportUtilitySuite() {
  console.log('\n========================================================================');
  console.log('🧪 Phase 8: Excel (.xlsx) & CSV Export Engine Test Suite');
  console.log('========================================================================\n');

  // -------------------------------------------------------------------------
  // TEST 1: CSV Escaping & Formula Injection Shielding
  // -------------------------------------------------------------------------
  console.log('[TEST 1] Testing CSV cell escaping, quotes doubling, and formula injection guard...');
  
  const simpleCell = escapeCsvCell('standard text');
  if (simpleCell !== '"standard text"') {
    throw new Error(`Expected '"standard text"', got: ${simpleCell}`);
  }

  const commaCell = escapeCsvCell('Next.js, React, Tailwind');
  if (commaCell !== '"Next.js, React, Tailwind"') {
    throw new Error(`Expected comma cell to be wrapped in quotes, got: ${commaCell}`);
  }

  const quoteCell = escapeCsvCell('He said "Ship It" immediately');
  if (quoteCell !== '"He said ""Ship It"" immediately"') {
    throw new Error(`Expected inner quotes to be doubled, got: ${quoteCell}`);
  }

  const multilineCell = escapeCsvCell("Line 1\nLine 2\r\nLine 3");
  if (!multilineCell.includes('Line 1\nLine 2')) {
    throw new Error(`Expected multiline cell to preserve line breaks, got: ${multilineCell}`);
  }

  const formulaCell = escapeCsvCell('=cmd|"/c calc"!A1');
  if (!formulaCell.includes("'=")) {
    throw new Error(`Expected formula injection protection prefixing with single quote, got: ${formulaCell}`);
  }

  const nullCell = escapeCsvCell(null);
  const undefinedCell = escapeCsvCell(undefined);
  if (nullCell !== '""' || undefinedCell !== '""') {
    throw new Error(`Expected empty quoted string for null/undefined, got: ${nullCell}`);
  }

  console.log('✅ PASS: RFC 4180 CSV escaping and formula injection protection verified.');

  // -------------------------------------------------------------------------
  // TEST 2: File Inventory CSV Generation & AST Categorization
  // -------------------------------------------------------------------------
  console.log('\n[TEST 2] Testing File Inventory CSV generation and AST classification...');
  
  const mockResult: RepositoryAnalysisResult = {
    repoUrl: 'https://github.com/facebook/react',
    owner: 'facebook',
    repo: 'react',
    defaultBranch: 'main',
    fileTreeSummary: [
      '[FILE] src/app/layout.tsx (8.4 KB)',
      '[FILE] src/components/HeroSection.tsx (18.2 KB)',
      '[FILE] src/lib/actions.ts (12.1 KB)',
      '[FILE] .env.production (1.0 KB)',
      '[DIR] src/components',
    ].join('\n'),
    contextMarkdown: '# React Repository\nHigh performance UI library.',
    mermaidArchitecture: 'graph TD; A-->B;',
    analyzedAt: '2026-09-12T12:00:00.000Z',
    licenseSpdx: 'MIT',
    vulnerabilityCount: 0,
    criticalVulnerabilityCount: 0,
    monetizableOutputs: {
      framework: 'Next.js',
      onboarding: {
        claudeMd: '# CLAUDE.md\nEnforce strict TypeScript.',
        agentsMd: '# AGENTS.md\nMulti-agent coordination protocol.',
        devCommands: ['npm run dev', 'npm test'],
        stylingStandards: 'Tailwind CSS',
        componentRules: 'Modular functional components',
      },
      cursorRules: [
        {
          filename: '.cursor/rules/nextjs.mdc',
          content: '---\ndescription: Next.js App Router\nglobs: src/app/**/*.tsx\nalwaysApply: true\n---\nRules content',
          framework: 'Next.js',
        },
      ],
      architecture: {
        mermaidGraph: 'graph TD; A-->B;',
        flowchartNodes: [{ id: 'node_1', label: 'App Layout', type: 'page' }],
      },
      clientHandoffReport: {
        title: 'Release Overview',
        summary: 'Technical architecture updates and multi-agent onboarding specs.',
        categories: {
          newFeatures: ['Automated AST scanning', 'Direct-to-AI prompt generation'],
          securityMaintenance: ['Redacted API keys and secrets'],
          userExperience: ['Added interactive Mermaid dependency flowchart'],
        },
        markdown: '',
      },
    },
  };

  const inventoryRows = extractInventoryRows(mockResult);
  if (inventoryRows.length !== 5) {
    throw new Error(`Expected 5 inventory rows, got: ${inventoryRows.length}`);
  }

  const envFile = inventoryRows.find(r => r.filePath.includes('.env.production'));
  if (!envFile || envFile.sanitizationTriggered !== 'Yes') {
    throw new Error('Expected .env.production to trigger sanitization flag');
  }

  const layoutFile = inventoryRows.find(r => r.filePath.includes('layout.tsx'));
  if (!layoutFile || layoutFile.componentCategory !== 'Page Route / Layout') {
    throw new Error(`Expected layout.tsx category to be Page Route / Layout, got: ${layoutFile?.componentCategory}`);
  }

  const invCsv = generateFileInventoryCsv(mockResult);
  if (!invCsv.includes('File Path') || !invCsv.includes('File Type') || !invCsv.includes('Component Category')) {
    throw new Error('CSV missing required inventory headers');
  }
  if (!invCsv.includes('src/components/HeroSection.tsx')) {
    throw new Error('CSV missing HeroSection row');
  }

  console.log('✅ PASS: File Inventory CSV generated with correct AST categories and sanitization flags.');

  // -------------------------------------------------------------------------
  // TEST 3: Client Handoff CSV Generation
  // -------------------------------------------------------------------------
  console.log('\n[TEST 3] Testing Client Handoff CSV generation & category grouping...');

  const handoffRows = extractClientHandoffRows(mockResult);
  if (handoffRows.length !== 4) {
    throw new Error(`Expected 4 client handoff items, got: ${handoffRows.length}`);
  }

  const handoffCsv = generateClientHandoffCsv(mockResult);
  if (!handoffCsv.includes('Category') || !handoffCsv.includes('Summary / Feature Description') || !handoffCsv.includes('Impact / Business Value')) {
    throw new Error('CSV missing client handoff headers');
  }
  if (!handoffCsv.includes('New Features Completed') || !handoffCsv.includes('Security & Maintenance')) {
    throw new Error('CSV missing grouped categories');
  }

  console.log('✅ PASS: Client Handoff CSV correctly generated with 3-category groupings.');

  // -------------------------------------------------------------------------
  // TEST 3.5: CSV Executive Header Block & Unified Export
  // -------------------------------------------------------------------------
  console.log('\n[TEST 3.5] Testing CSV executive header block, section delimiters, and unified export...');

  // Verify header block in inventory CSV
  const invCsvWithHeader = generateFileInventoryCsv(mockResult);
  if (!invCsvWithHeader.includes('# GITCONTEXTGEN CODEBASE ANALYSIS REPORT')) {
    throw new Error('File Inventory CSV missing executive header block');
  }
  if (!invCsvWithHeader.includes('# --- [ CODEBASE FILE INVENTORY')) {
    throw new Error('File Inventory CSV missing section delimiter');
  }

  // Verify header block in handoff CSV
  const handoffCsvWithHeader = generateClientHandoffCsv(mockResult);
  if (!handoffCsvWithHeader.includes('# GITCONTEXTGEN CODEBASE ANALYSIS REPORT')) {
    throw new Error('Client Handoff CSV missing executive header block');
  }
  if (!handoffCsvWithHeader.includes('# --- [ CLIENT HANDOFF')) {
    throw new Error('Client Handoff CSV missing section delimiter');
  }

  // Verify unified CSV combines all sections
  const unifiedCsv = generateUnifiedCsv(mockResult);
  if (!unifiedCsv.includes('SECTION 1: CODEBASE FILE INVENTORY')) {
    throw new Error('Unified CSV missing Section 1 header');
  }
  if (!unifiedCsv.includes('SECTION 2: GENERATED AI RULES')) {
    throw new Error('Unified CSV missing Section 2 header');
  }
  if (!unifiedCsv.includes('SECTION 3: CLIENT HANDOFF')) {
    throw new Error('Unified CSV missing Section 3 header');
  }
  if (!unifiedCsv.includes('CLAUDE.md') || !unifiedCsv.includes('AGENTS.md')) {
    throw new Error('Unified CSV missing AI rule entries');
  }
  if (!unifiedCsv.includes('END OF REPORT')) {
    throw new Error('Unified CSV missing report footer');
  }

  console.log('✅ PASS: CSV executive header block, section delimiters, and unified export verified.');

  // -------------------------------------------------------------------------
  // TEST 4: Excel (.xlsx) Multi-Sheet Executive Workbook Generation (ExcelJS)
  // -------------------------------------------------------------------------
  console.log('\n[TEST 4] Testing Excel (.xlsx) 5-tab Executive Workbook generation (ExcelJS)...');

  const excelBuffer = await generateExcelWorkbook(mockResult);
  if (!(excelBuffer instanceof Uint8Array) || excelBuffer.byteLength === 0) {
    throw new Error('Expected non-empty Uint8Array binary buffer for Excel workbook');
  }

  // Parse workbook using SheetJS to verify sheets and cells
  const wb = XLSX.read(excelBuffer, { type: 'buffer' });
  const expectedSheets = [
    'Executive Summary',
    'Codebase Topology & AST',
    'Generated AI Rules & Context',
    'Architecture & Dependency Map',
    'Client Handoff & Progress',
  ];

  for (const sheetName of expectedSheets) {
    if (!wb.SheetNames.includes(sheetName)) {
      throw new Error(`Missing expected sheet "${sheetName}" in generated workbook. Available: ${wb.SheetNames.join(', ')}`);
    }
  }

  // Verify Sheet 1 contents (Executive Summary)
  const executiveSheet = wb.Sheets['Executive Summary'];
  const executiveData = XLSX.utils.sheet_to_json<any>(executiveSheet, { header: 1 });
  const executiveFlat = executiveData.flat().map((v: any) => String(v || ''));
  if (!executiveFlat.some(v => v.includes('GITCONTEXTGEN')) || !executiveFlat.some(v => v.includes('TOTAL CODEBASE FILES'))) {
    throw new Error('Sheet 1 missing key executive banner or KPI card headers');
  }

  // Verify Sheet 2 contents (Codebase Topology & AST)
  const topologySheet = wb.Sheets['Codebase Topology & AST'];
  const topologyData = XLSX.utils.sheet_to_json<any>(topologySheet, { header: 1 });
  const topologyFlat = topologyData.flat().map((v: any) => String(v || ''));
  if (!topologyFlat.some(v => v.includes('File Path')) || !topologyFlat.some(v => v.includes('Category'))) {
    throw new Error('Sheet 2 missing required column headers');
  }

  // Verify Sheet 3 contents (Generated AI Rules & Context)
  const rulesSheet = wb.Sheets['Generated AI Rules & Context'];
  const rulesData = XLSX.utils.sheet_to_json<any>(rulesSheet, { header: 1 });
  const rulesFlat = rulesData.flat().map((v: any) => String(v || ''));
  if (!rulesFlat.some(v => v.includes('CLAUDE.md')) || !rulesFlat.some(v => v.includes('AGENTS.md')) || !rulesFlat.some(v => v.includes('.cursor/rules/nextjs.mdc'))) {
    throw new Error(`Sheet 3 missing required rule files. Available: ${rulesFlat.join(', ')}`);
  }

  // Verify Sheet 4 contents (Architecture & Dependency Map)
  const archSheet = wb.Sheets['Architecture & Dependency Map'];
  const archData = XLSX.utils.sheet_to_json<any>(archSheet, { header: 1 });
  const archFlat = archData.flat().map((v: any) => String(v || ''));
  if (!archFlat.some(v => v.includes('Module / Layer')) || !archFlat.some(v => v.includes('Mermaid Topology Node Key'))) {
    throw new Error('Sheet 4 missing architecture column headers');
  }

  // Verify Sheet 5 contents (Client Handoff & Progress Report)
  const handoffSheet = wb.Sheets['Client Handoff & Progress'];
  const handoffData = XLSX.utils.sheet_to_json<any>(handoffSheet, { header: 1 });
  const handoffFlat = handoffData.flat().map((v: any) => String(v || ''));
  if (!handoffFlat.some(v => v.includes('Technical Commit Summary')) || !handoffFlat.some(v => v.includes('Business Impact'))) {
    throw new Error('Sheet 5 missing client handoff headers');
  }

  console.log(`✅ PASS: Executive Excel workbook validated with all 5 sheets (${excelBuffer.byteLength} bytes).`);

  // -------------------------------------------------------------------------
  // TEST 5: Graceful Handling of Empty / Edge-Case Inputs
  // -------------------------------------------------------------------------
  console.log('\n[TEST 5] Testing graceful degradation on partial/empty analysis payloads...');

  const minimalResult: RepositoryAnalysisResult = {
    repoUrl: '',
    owner: 'acme',
    repo: 'minimal-repo',
    defaultBranch: 'main',
    fileTreeSummary: '',
    contextMarkdown: '',
    mermaidArchitecture: '',
    analyzedAt: '',
  };

  const minimalWbBuffer = await generateExcelWorkbook(minimalResult);
  if (!(minimalWbBuffer instanceof Uint8Array) || minimalWbBuffer.byteLength === 0) {
    throw new Error('Failed to generate Excel workbook for minimal repository result');
  }

  const minimalInvCsv = generateFileInventoryCsv(minimalResult);
  if (!minimalInvCsv.includes('File Path') || !minimalInvCsv.includes('File Type')) {
    throw new Error('Failed to generate Inventory CSV for minimal repository result');
  }
  if (
    minimalInvCsv.includes('98/100') ||
    minimalInvCsv.includes('License: MIT') ||
    minimalInvCsv.includes('12,800') ||
    minimalInvCsv.includes('v1.6.0') ||
    minimalInvCsv.includes('Zero-Leak Sandbox Active') ||
    minimalInvCsv.includes('src/index.ts') ||
    minimalInvCsv.includes('Vulnerabilities: 0')
  ) {
    throw new Error('Minimal Inventory CSV fabricated missing metrics, license, files, or zero-finding claims');
  }

  const minimalHandoffCsv = generateClientHandoffCsv(minimalResult);
  if (!minimalHandoffCsv.includes('Category') || !minimalHandoffCsv.includes('Summary / Feature Description')) {
    throw new Error('Failed to generate Handoff CSV for minimal repository result');
  }
  if (minimalHandoffCsv.includes('feat_001') || minimalHandoffCsv.includes('sec_001') || minimalHandoffCsv.includes('ux_001')) {
    throw new Error('Minimal Handoff CSV fabricated fallback deliverables or commit hashes');
  }

  // Verify Excel minimal workbook also avoids fabricated defaults & distinguishes Not Run from 0 findings
  const minWb = XLSX.read(minimalWbBuffer, { type: 'buffer' });
  const minExecFlat = XLSX.utils.sheet_to_json<unknown[]>(minWb.Sheets['Executive Summary'], { header: 1 })
    .flat()
    .map((v: unknown) => String(v || ''));
  if (
    minExecFlat.some(
      (v) =>
        v.includes('98 / 100') ||
        v.includes('MIT / Open Source') ||
        v.includes('v1.6.0') ||
        v.includes('Zero-Leak Sandbox Active') ||
        v.includes('Next.js 16 (App Router)') ||
        v.includes('92% Token Reduction') ||
        v.includes('0 Secrets / 0 Critical CVEs')
    )
  ) {
    throw new Error('Minimal Excel Executive Summary fabricated missing metrics/license/version/framework');
  }
  if (!minExecFlat.some((v) => v.includes('OSV.dev Audit Not Run') || v.includes('Not run / unavailable'))) {
    throw new Error('Minimal Excel must distinguish unrun OSV audit from 0 findings');
  }
  const minTopoFlat = XLSX.utils.sheet_to_json<unknown[]>(minWb.Sheets['Codebase Topology & AST'], { header: 1 })
    .flat()
    .map((v: unknown) => String(v || ''));
  if (minTopoFlat.some((v) => v.includes('100% SHIELDED') || v.includes('src/index.ts'))) {
    throw new Error('Minimal Excel Topology sheet fabricated 100% SHIELDED or src/index.ts');
  }

  // Verify CSV and Excel agree on non-zero vs 0 vulnerabilityCount
  const zeroVulnCsv = generateFileInventoryCsv({ ...minimalResult, vulnerabilityCount: 0, criticalVulnerabilityCount: 0 });
  if (!zeroVulnCsv.includes('0 known (0 critical)')) {
    throw new Error('CSV must report 0 known when vulnerabilityCount is explicitly 0');
  }
  const zeroVulnWb = XLSX.read(await generateExcelWorkbook({ ...minimalResult, vulnerabilityCount: 0, criticalVulnerabilityCount: 0 }), { type: 'buffer' });
  const zeroVulnExecFlat = XLSX.utils.sheet_to_json<unknown[]>(zeroVulnWb.Sheets['Executive Summary'], { header: 1 })
    .flat()
    .map((v: unknown) => String(v || ''));
  if (!zeroVulnExecFlat.some((v) => v.includes('0 Known (0 Critical)'))) {
    throw new Error('Excel must report 0 Known (0 Critical) when vulnerabilityCount is explicitly 0');
  }

  console.log('✅ PASS: Handled null and empty analysis sections cleanly without throwing.');

  // -------------------------------------------------------------------------
  // TEST 6: AI Agent Archetype Export Verification (Hermes Agent)
  // -------------------------------------------------------------------------
  console.log('\n[TEST 6] Testing AI_AGENT Archetype Excel export with agent architecture & vibrant badges...');

  const agentResult: RepositoryAnalysisResult = {
    repoUrl: 'https://github.com/NousResearch/hermes-agent',
    owner: 'NousResearch',
    repo: 'hermes-agent',
    defaultBranch: 'main',
    fileTreeSummary: [
      '[FILE] agent/loop.py (14.2 KB)',
      '[FILE] tools/registry.py (8.1 KB)',
      '[FILE] prompts/system.md (5.4 KB)',
      '[FILE] requirements.txt (1.2 KB)',
    ].join('\n'),
    contextMarkdown: '# Hermes Agent\nAutonomous multi-agent system.',
    mermaidArchitecture: 'graph TD; Loop-->Tools;',
    analyzedAt: '2026-09-12T12:00:00.000Z',
    archetype: 'AI_AGENT',
    monetizableOutputs: {
      framework: 'Generic',
      archetype: 'AI_AGENT',
      onboarding: {
        claudeMd: '# CLAUDE.md\nAutonomous agent execution guidelines.',
        agentsMd: '# AGENTS.md\nMulti-agent tool delegation protocol.',
        devCommands: ['python -m agent.loop', 'pytest tests/'],
        stylingStandards: 'PEP 8 / Black',
        componentRules: 'Modular tools with JSON schema',
      },
      cursorRules: [
        {
          filename: '.cursor/rules/agent-architecture.mdc',
          content: '---\ndescription: Agent loop\nglobs: agent/**/*.py\nalwaysApply: true\n---\nRules',
          framework: 'AI_AGENT',
        },
      ],
      architecture: {
        mermaidGraph: 'graph TD; Loop-->Tools;',
        flowchartNodes: [{ id: 'agent_loop', label: 'Agent Reasoning Loop', type: 'agent' }],
      },
      clientHandoffReport: {
        title: 'Release Overview',
        summary: 'Autonomous agent runtime deliverables.',
        categories: {
          newFeatures: ['Autonomous reasoning loop with error recovery'],
          securityMaintenance: ['Strict budget ceiling ($10/day) guardrails'],
          userExperience: ['Zero-latency prompt caching'],
        },
        markdown: '',
      },
    },
  };

  const agentWbBuffer = await generateExcelWorkbook(agentResult);
  const agentWb = XLSX.read(agentWbBuffer, { type: 'buffer' });

  // Verify Sheet 1 Archetype Card
  const agentExecSheet = agentWb.Sheets['Executive Summary'];
  const agentExecData = XLSX.utils.sheet_to_json<any>(agentExecSheet, { header: 1 });
  const agentExecFlat = agentExecData.flat().map((v: any) => String(v || ''));
  if (!agentExecFlat.some(v => v.includes('AI AGENT'))) {
    throw new Error('Executive summary sheet missing AI AGENT archetype badge');
  }

  // Verify Sheet 4 reports actual flowchartNodes (no invented GitContextGen/agent files)
  const agentArchSheet = agentWb.Sheets['Architecture & Dependency Map'];
  const agentArchData = XLSX.utils.sheet_to_json<any>(agentArchSheet, { header: 1 });
  const agentArchFlat = agentArchData.flat().map((v: any) => String(v || ''));
  if (!agentArchFlat.some(v => v.includes('Agent Reasoning Loop'))) {
    throw new Error('Architecture sheet missing provided flowchartNode label');
  }
  if (agentArchFlat.some(v => v.includes('Daily Budget Defense') || v.includes('src/lib/security/vault.ts'))) {
    throw new Error('Architecture sheet fabricated unrelated files or budget limits');
  }

  // Verify Sheet 5 uses honest commit-history labels (no fake PRODUCTION READY certification)
  const agentHandoffSheet = agentWb.Sheets['Client Handoff & Progress'];
  const agentHandoffData = XLSX.utils.sheet_to_json<any>(agentHandoffSheet, { header: 1 });
  const agentHandoffFlat = agentHandoffData.flat().map((v: any) => String(v || ''));
  if (!agentHandoffFlat.some(v => v.includes('New Features (From Commits)')) || !agentHandoffFlat.some(v => v.includes('FROM HISTORY (UNVERIFIED)'))) {
    throw new Error('Client handoff sheet missing honest commit-history labels');
  }
  if (agentHandoffFlat.some(v => v.includes('PRODUCTION READY') || v.includes('SECURED & AUDITED'))) {
    throw new Error('Client handoff sheet still contains fabricated certification badges');
  }

  console.log('✅ PASS: AI_AGENT archetype export verified across Executive, Architecture, and Handoff tabs.');

  // -------------------------------------------------------------------------
  // TEST 7: CSV Formula-Injection Hardening, Header Breakout & Round-Trip
  // -------------------------------------------------------------------------
  console.log('\n[TEST 7] Testing CSV formula-injection bypass fixes, header sanitization, and preservation...');

  // 7A & 7B: Direct triggers + leading whitespace, C0/C1 control, zero-width, and bidi prefixes
  const dangerousCases: Array<[string, string]> = [
    ['=1+1', `"'=1+1"`],
    ['+1+1', `"'+1+1"`],
    ['-1+1', `"'-1+1"`],
    ['@SUM(1,1)', `"'@SUM(1,1)"`],
    ['\t=1+1', `"'\t=1+1"`],
    ['\r=1+1', `"'\r=1+1"`],
    ['\n=1+1', `"'\n=1+1"`],
    ['\r\n=1+1', `"'\r\n=1+1"`],
    [' =1+1', `"' =1+1"`],
    ['   +1+1', `"'   +1+1"`],
    ['\u00A0+1+1', `"'\u00A0+1+1"`],
    ['\u000B=1+1', `"'\u000B=1+1"`],
    ['\u000C=1+1', `"'\u000C=1+1"`],
    ['\u0000=1+1', `"'\u0000=1+1"`],
    ['\u001F-1+1', `"'\u001F-1+1"`],
    ['\u0085=1+1', `"'\u0085=1+1"`],
    ['\u200B=1+1', `"'\u200B=1+1"`],
    ['\uFEFF+1+1', `"'\uFEFF+1+1"`],
    ['\u202E@SUM(1,1)', `"'\u202E@SUM(1,1)"`],
    ['\u2066=1+1', `"'\u2066=1+1"`],
  ];
  for (const [input, expected] of dangerousCases) {
    const actual = escapeCsvCell(input);
    if (actual !== expected) {
      throw new Error(`escapeCsvCell(${JSON.stringify(input)}) expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }

  // 7E: Preservation of normal values, negative numbers, Unicode, commas, quotes, multiline
  const preservedCases: Array<[unknown, string]> = [
    ['src/components/HeroSection.tsx', '"src/components/HeroSection.tsx"'],
    ['https://github.com/facebook/react', '"https://github.com/facebook/react"'],
    ['fix: handle a-b+c=d in parser', '"fix: handle a-b+c=d in parser"'],
    ['Café naïve 日本語 🚀', '"Café naïve 日本語 🚀"'],
    ['🚀 =not-a-formula', '"🚀 =not-a-formula"'],
    ['   ', '"   "'],
    [-42, '"-42"'],
    [-3.14, '"-3.14"'],
    [0, '"0"'],
    [null, '""'],
    [undefined, '""'],
    ['a,"b",c', '"a,""b"",c"'],
    ['Line 1\r\n=1+1', '"Line 1\r\n=1+1"'],
    ['"-5"', '"""-5"""'],
    ['-5', `"'-5"`],
  ];
  for (const [input, expected] of preservedCases) {
    const actual = escapeCsvCell(input);
    if (actual !== expected) {
      throw new Error(`escapeCsvCell preservation(${JSON.stringify(input)}) expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }

  // 7C: Independent CRLF/LF header breakout tests across all 6 metadata fields
  const headerFields: Array<[string, Partial<RepositoryAnalysisResult>]> = [
    ['owner', { owner: 'octo\r\n=1+1,"injected"' }],
    ['repo', { repo: 'demo\n+1+1' }],
    ['defaultBranch', { defaultBranch: 'main\r\n=1+1,"injected"' }],
    ['licenseSpdx', { licenseSpdx: 'MIT\r\n+1+1' }],
    ['archetype', { archetype: 'SAAS_WEB_APP\n@SUM(1,1)' as unknown as RepositoryAnalysisResult['archetype'] }],
    ['framework', { monetizableOutputs: { ...mockResult.monetizableOutputs!, framework: 'Next.js\r\n-1+1' as unknown as NonNullable<RepositoryAnalysisResult['monetizableOutputs']>['framework'] } }],
  ];
  for (const [fieldName, override] of headerFields) {
    const payload: RepositoryAnalysisResult = { ...minimalResult, ...override };
    for (const [label, csv] of [
      ['inventory', generateFileInventoryCsv(payload)],
      ['handoff', generateClientHandoffCsv(payload)],
      ['unified', generateUnifiedCsv(payload)],
    ] as const) {
      const headerBlock = csv.split('\r\n\r\n')[0];
      const headerLines = headerBlock.split('\r\n');
      if (headerLines.length !== 8) {
        throw new Error(`Header breakout in ${label} CSV for field "${fieldName}": expected 8 lines, got ${headerLines.length}`);
      }
      if (!headerLines.every((line) => line.startsWith('#'))) {
        throw new Error(`Uncommented line injected into ${label} CSV header for field "${fieldName}": ${JSON.stringify(headerLines)}`);
      }
    }
  }

  // 7D: Export-path tests incl. untrimmed cursorRules[].filename & framework and crafted paths/commits
  const hostileRepo: RepositoryAnalysisResult = {
    repoUrl: 'https://github.com/octo/demo',
    owner: 'octo',
    repo: 'demo',
    defaultBranch: 'main',
    analyzedAt: '2026-12-23T00:00:00.000Z',
    fileTreeSummary: [
      '[FILE] =1+1.ts (1.0 KB)',
      '[FILE] \u00A0+2+2.ts (1.0 KB)',
      '[FILE] normal/app.ts (2.0 KB)',
    ].join('\n'),
    contextMarkdown: '# Safe Context',
    mermaidArchitecture: 'graph TD; A-->B;',
    monetizableOutputs: {
      framework: 'Next.js',
      onboarding: { claudeMd: '# Safe', agentsMd: '# Safe', devCommands: [], stylingStandards: '', componentRules: '' },
      cursorRules: [
        {
          filename: ' =evil.mdc',
          content: 'globs: \u202E@SUM(1,1)\nalwaysApply: true\n',
          framework: '\n+framework',
        },
        {
          filename: 'src,rule "quoted".mdc',
          content: 'globs: src/**/*.ts\nalwaysApply: false\n',
          framework: 'Next.js',
        },
      ],
      architecture: { mermaidGraph: 'graph TD; A-->B;', flowchartNodes: [] },
      clientHandoffReport: {
        title: 'Handoff',
        summary: 'Summary',
        categories: {
          newFeatures: ['-  =feat [abcdef1]', '- line1\r\nline2,"q" [abcdef2]'],
          securityMaintenance: ['\u202E@SUM(1,1) [abcdef3]'],
          userExperience: ['\n+ux [abcdef4]'],
        },
        markdown: '',
      },
    },
  };

  const hostileInv = generateFileInventoryCsv(hostileRepo);
  if (!hostileInv.includes(`"'=1+1.ts"`) || !hostileInv.includes(`"'+2+2.ts"`)) {
    throw new Error('Inventory CSV failed to neutralize formula-like file paths');
  }
  const hostileHandoff = generateClientHandoffCsv(hostileRepo);
  if (!hostileHandoff.includes(`"'=feat [abcdef1]"`) || !hostileHandoff.includes(`"'\u202E@SUM(1,1) [abcdef3]"`) || !hostileHandoff.includes(`"'+ux [abcdef4]"`)) {
    throw new Error(`Handoff CSV failed to neutralize formula-like commit messages: ${hostileHandoff}`);
  }
  const hostileUnified = generateUnifiedCsv(hostileRepo);
  if (!hostileUnified.includes(`"' =evil.mdc"`) || !hostileUnified.includes(`"'\u202E@SUM(1,1)"`) || !hostileUnified.includes(`"'\n+framework"`)) {
    throw new Error(`Unified CSV failed to neutralize untrimmed cursorRules fields: ${hostileUnified}`);
  }

  // 7F: Round-trip CSV structure check using already-installed SheetJS (XLSX) parser
  const dataOnlyCsv = [
    ['ColA', 'ColB', 'ColC', 'ColD'],
    ['normal/path.ts', 'Next.js, React', 'He said "Ship It"', 'Line 1\r\nLine 2'],
    [' =1+1', '\u00A0+2+2', '\u202E@SUM(1,1)', -42],
  ]
    .map((r) => r.map(escapeCsvCell).join(','))
    .join('\r\n');
  const parsedCsvWb = XLSX.read(dataOnlyCsv, { type: 'string', raw: true });
  const parsedRows = XLSX.utils.sheet_to_json<unknown[]>(parsedCsvWb.Sheets[parsedCsvWb.SheetNames[0]], { header: 1 });
  if (parsedRows.length !== 3 || parsedRows.some((r) => r.length !== 4)) {
    throw new Error(`CSV round-trip row/column mismatch via SheetJS: ${JSON.stringify(parsedRows)}`);
  }
  if (parsedRows[1][1] !== 'Next.js, React' || parsedRows[1][2] !== 'He said "Ship It"' || String(parsedRows[1][3]).replace(/\r\n/g, '\n') !== 'Line 1\nLine 2') {
    throw new Error(`CSV round-trip altered commas/quotes/multiline content: ${JSON.stringify(parsedRows[1])}`);
  }
  if (parsedRows[2][0] !== "' =1+1" || parsedRows[2][1] !== "'\u00A0+2+2" || parsedRows[2][2] !== "'\u202E@SUM(1,1)") {
    throw new Error(`CSV round-trip did not preserve neutralized prefixes: ${JSON.stringify(parsedRows[2])}`);
  }

  console.log('✅ PASS: CSV formula-injection bypasses, header breakout, preservation, and SheetJS round-trip verified.');

  // -------------------------------------------------------------------------
  // TEST 8: Non-Finite CSV Numbers, Malformed Dates & Excel 32,767-Char Limit
  // -------------------------------------------------------------------------
  console.log('\n[TEST 8] Testing non-finite CSV numbers, malformed dates, and Excel 32,767-char cell cap...');

  // 8a. Non-finite numbers -> empty quoted string; finite values preserved verbatim
  for (const nonFinite of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const out = escapeCsvCell(nonFinite);
    if (out !== '""') {
      throw new Error(`Expected '""' for non-finite number ${String(nonFinite)}, got: ${out}`);
    }
  }
  if (escapeCsvCell(-5) !== '"-5"' || escapeCsvCell(0) !== '"0"' || escapeCsvCell(3.14) !== '"3.14"') {
    throw new Error('Finite numeric serialization regressed');
  }

  // 8b. Safe date formatting (no RangeError, no fabricated today's date)
  if (safeFormatIsoDate('not-a-date') !== 'Invalid date' || safeFormatIsoTimestamp('not-a-date') !== 'Invalid date') {
    throw new Error('Malformed date string must return "Invalid date"');
  }
  if (safeFormatIsoDate('') !== 'Not recorded' || safeFormatIsoDate('   ') !== 'Not recorded') {
    throw new Error('Empty/whitespace date must return "Not recorded"');
  }
  if (safeFormatIsoTimestamp(12345 as unknown as string) !== 'Not recorded') {
    throw new Error('Non-string analyzedAt must return "Not recorded"');
  }
  if (safeFormatIsoDate('2026-09-12T12:00:00.000Z') !== '2026-09-12') {
    throw new Error('Valid ISO date formatting regressed');
  }
  if (safeFormatIsoTimestamp('2026-09-12T12:00:00.000Z') !== '2026-09-12T12:00:00.000Z') {
    throw new Error('Valid ISO timestamp formatting regressed');
  }

  const malformedDateResult: RepositoryAnalysisResult = {
    ...minimalResult,
    analyzedAt: 'not-a-date',
  };
  const todayIsoDate = new Date().toISOString().split('T')[0];
  const malformedInvCsv = generateFileInventoryCsv(malformedDateResult);
  if (!malformedInvCsv.includes('Date: Invalid date') || malformedInvCsv.includes(`Date: ${todayIsoDate}`)) {
    throw new Error(`Malformed analyzedAt in CSV must emit "Invalid date" without fabricating today: ${malformedInvCsv}`);
  }
  const malformedWb = XLSX.read(await generateExcelWorkbook(malformedDateResult), { type: 'buffer' });
  const malformedExecFlat = XLSX.utils.sheet_to_json<unknown[]>(malformedWb.Sheets['Executive Summary'], { header: 1 })
    .flat()
    .map((v: unknown) => String(v || ''));
  if (!malformedExecFlat.some((v) => v.includes('Analyzed: Invalid date')) || !malformedExecFlat.includes('Invalid date')) {
    throw new Error('Malformed analyzedAt in Excel must emit "Invalid date" without throwing');
  }
  const emptyDateCsv = generateFileInventoryCsv(minimalResult);
  if (!emptyDateCsv.includes('Date: Not recorded')) {
    throw new Error('Empty analyzedAt in CSV must emit "Not recorded" without fabricating today');
  }

  // 8c. clampExcelCellText boundary & surrogate-pair safety
  const exactLimit = 'a'.repeat(EXCEL_MAX_CELL_CHARS);
  if (clampExcelCellText(exactLimit) !== exactLimit) {
    throw new Error('Exact 32,767-char cell must not be truncated');
  }
  const noticeLen = '\n\n[... Truncated at Excel 32,767-character cell limit ...]'.length;
  const boundaryIdx = EXCEL_MAX_CELL_CHARS - noticeLen - 1;
  const surrogateInput = `${'x'.repeat(boundaryIdx)}🚀${'y'.repeat(1000)}`;
  const clampedSurrogate = clampExcelCellText(surrogateInput);
  if (clampedSurrogate.length > EXCEL_MAX_CELL_CHARS) {
    throw new Error(`Clamped text exceeded limit: ${clampedSurrogate.length}`);
  }
  for (let i = 0; i < clampedSurrogate.length; i++) {
    const code = clampedSurrogate.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = clampedSurrogate.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new Error(`Unpaired high surrogate left at index ${i}`);
      }
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new Error(`Unpaired low surrogate left at index ${i}`);
    }
  }

  // 8d. Full workbook generation & XLSX round-trip with oversized strings across ALL 5 tabs (incl. Tab 4)
  const assertNoUnpairedSurrogates = (text: string, context: string) => {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = text.charCodeAt(i + 1);
        if (!(next >= 0xdc00 && next <= 0xdfff)) {
          throw new Error(`${context}: unpaired high surrogate at index ${i}`);
        }
        i++;
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        throw new Error(`${context}: unpaired low surrogate at index ${i}`);
      }
    }
  };

  const oversizedMarkdown = `${'x'.repeat(boundaryIdx)}🚀${'M'.repeat(45000)}`;
  const oversizedNodeLabel = `${'n'.repeat(boundaryIdx)}🚀${'L'.repeat(40000)}`;
  const multiMatchPaths = [1, 2, 3, 4].map((i) => `[FILE] alpha_${i}_${'f'.repeat(10000)}.ts (1.0 KB)`);
  const oversizedResult: RepositoryAnalysisResult = {
    ...mockResult,
    owner: 'o'.repeat(35000),
    repo: 'r'.repeat(35000),
    defaultBranch: 'b'.repeat(35000),
    licenseSpdx: 'l'.repeat(35000),
    repoUrl: `https://example.com/${'u'.repeat(35000)}`,
    commitSha: 'c'.repeat(35000),
    fileTreeSummary: [`[FILE] ${'p'.repeat(40000)}.ts (1.0 KB)`, ...multiMatchPaths].join('\n'),
    monetizableOutputs: {
      ...mockResult.monetizableOutputs!,
      framework: 'k'.repeat(35000) as unknown as NonNullable<RepositoryAnalysisResult['monetizableOutputs']>['framework'],
      onboarding: {
        ...mockResult.monetizableOutputs!.onboarding,
        claudeMd: oversizedMarkdown,
      },
      cursorRules: [
        {
          filename: `${'q'.repeat(35000)}.mdc`,
          content: `---\nglobs: ${'g'.repeat(35000)}\nalwaysApply: true\n---\n${oversizedMarkdown}`,
          framework: 'w'.repeat(35000),
        },
      ],
      architecture: {
        mermaidGraph: 'graph TD; A-->B;',
        flowchartNodes: [
          {
            id: 'I'.repeat(35000),
            label: oversizedNodeLabel,
            type: 'T'.repeat(35000),
          },
          {
            id: 'ALPHA',
            label: 'alpha',
            type: 'module',
          },
        ],
      },
      clientHandoffReport: {
        ...mockResult.monetizableOutputs!.clientHandoffReport,
        categories: {
          newFeatures: ['S'.repeat(40000)],
          securityMaintenance: [],
          userExperience: [],
        },
      },
    },
  };
  const oversizedBuffer = await generateExcelWorkbook(oversizedResult);
  const oversizedWb = XLSX.read(oversizedBuffer, { type: 'buffer' });
  const tabsWithTruncation = new Set<string>();
  for (const sheetName of oversizedWb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(oversizedWb.Sheets[sheetName], { header: 1 });
    for (const row of rows) {
      for (const cellVal of row) {
        if (typeof cellVal === 'string') {
          if (cellVal.length > EXCEL_MAX_CELL_CHARS) {
            throw new Error(`Sheet "${sheetName}" contains cell exceeding ${EXCEL_MAX_CELL_CHARS} chars (${cellVal.length})`);
          }
          assertNoUnpairedSurrogates(cellVal, `Sheet "${sheetName}"`);
          if (cellVal.includes('Truncated at Excel 32,767-character cell limit')) {
            tabsWithTruncation.add(sheetName);
          }
        }
      }
    }
  }
  for (const expectedSheet of [
    'Executive Summary',
    'Codebase Topology & AST',
    'Generated AI Rules & Context',
    'Architecture & Dependency Map',
    'Client Handoff & Progress',
  ]) {
    if (!tabsWithTruncation.has(expectedSheet)) {
      throw new Error(`Expected truncation notice in sheet "${expectedSheet}"`);
    }
  }
  // Explicitly verify Tab 4 oversized node fields (module, files, state, nodeKey) are all clamped
  const archRows = XLSX.utils.sheet_to_json<unknown[]>(oversizedWb.Sheets['Architecture & Dependency Map'], { header: 1 });
  const oversizedNodeRow = archRows[4]; // Row 5 (index 4): first data row
  if (!oversizedNodeRow || oversizedNodeRow.length < 5) {
    throw new Error('Missing expected Tab 4 oversized node row');
  }
  for (const colIdx of [0, 3, 4]) {
    const val = String(oversizedNodeRow[colIdx] ?? '');
    if (val.length > EXCEL_MAX_CELL_CHARS || !val.includes('Truncated at Excel 32,767-character cell limit')) {
      throw new Error(`Tab 4 col ${colIdx} oversized node cell was not clamped safely (len=${val.length})`);
    }
  }
  const alphaMatchedFilesCell = String(archRows[5]?.[1] ?? '');
  if (alphaMatchedFilesCell.length > EXCEL_MAX_CELL_CHARS || !alphaMatchedFilesCell.includes('Truncated at Excel 32,767-character cell limit')) {
    throw new Error(`Tab 4 joined matchedFiles cell was not clamped safely (len=${alphaMatchedFilesCell.length})`);
  }

  console.log('✅ PASS: Non-finite CSV numbers, malformed dates, and Excel 32,767-char limit verified.');

  console.log('\n========================================================================');
  console.log('🎉 PHASE 8: EXCEL & CSV EXPORT UTILITY SUITE PASSED 100% (9/9 ASSERTIONS)');
  console.log('========================================================================\n');
}

// Allow direct execution
if (require.main === module) {
  runExportUtilitySuite()
    .then(() => {
      process.exit(0);
    })
    .catch(err => {
      console.error('❌ Phase 8 Export Utility Test Suite Failed:', err);
      process.exit(1);
    });
}
