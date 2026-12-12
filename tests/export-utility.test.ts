import {
  escapeCsvCell,
  generateFileInventoryCsv,
  generateClientHandoffCsv,
  generateUnifiedCsv,
  extractInventoryRows,
  extractClientHandoffRows,
} from '../src/lib/export/csvExporter';
import { generateExcelWorkbook } from '../src/lib/export/excelExporter';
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

  const minimalHandoffCsv = generateClientHandoffCsv(minimalResult);
  if (!minimalHandoffCsv.includes('Category') || !minimalHandoffCsv.includes('Summary / Feature Description')) {
    throw new Error('Failed to generate Handoff CSV for minimal repository result');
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

  // Verify Sheet 4 Specialized Agent Layers
  const agentArchSheet = agentWb.Sheets['Architecture & Dependency Map'];
  const agentArchData = XLSX.utils.sheet_to_json<any>(agentArchSheet, { header: 1 });
  const agentArchFlat = agentArchData.flat().map((v: any) => String(v || ''));
  if (!agentArchFlat.some(v => v.includes('Agent Reasoning Loop')) || !agentArchFlat.some(v => v.includes('Tool Registry & Sandbox'))) {
    throw new Error('Architecture sheet missing specialized AI Agent layers');
  }

  // Verify Sheet 5 Vibrant Handoff Categories & Status Badges
  const agentHandoffSheet = agentWb.Sheets['Client Handoff & Progress'];
  const agentHandoffData = XLSX.utils.sheet_to_json<any>(agentHandoffSheet, { header: 1 });
  const agentHandoffFlat = agentHandoffData.flat().map((v: any) => String(v || ''));
  if (!agentHandoffFlat.some(v => v.includes('New Features & Agent Capabilities')) || !agentHandoffFlat.some(v => v.includes('PRODUCTION READY'))) {
    throw new Error('Client handoff sheet missing vibrant agent categories or status badges');
  }

  console.log('✅ PASS: AI_AGENT archetype export verified across Executive, Architecture, and Handoff tabs.');

  console.log('\n========================================================================');
  console.log('🎉 PHASE 8: EXCEL & CSV EXPORT UTILITY SUITE PASSED 100% (7/7 ASSERTIONS)');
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
