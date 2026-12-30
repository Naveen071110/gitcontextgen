import ExcelJS from 'exceljs';
import { RepositoryAnalysisResult } from '../types';
import {
  downloadBlob,
  extractInventoryRows,
  extractClientHandoffRows,
  buildSharedExportSummary,
  safeFormatIsoTimestamp,
} from './csvExporter';

export const EXCEL_MAX_CELL_CHARS = 32767;
const EXCEL_TRUNCATION_NOTICE = '\n\n[... Truncated at Excel 32,767-character cell limit ...]';

/**
 * Clamps text to Excel's 32,767 UTF-16 code-unit cell limit without splitting
 * a surrogate pair at the truncation boundary.
 */
export function clampExcelCellText(value: string, maxChars: number = EXCEL_MAX_CELL_CHARS): string {
  if (value.length <= maxChars) return value;
  if (maxChars <= EXCEL_TRUNCATION_NOTICE.length) {
    let cut = Math.max(0, maxChars);
    if (cut > 0) {
      const code = value.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
    }
    return value.slice(0, cut);
  }
  let cut = maxChars - EXCEL_TRUNCATION_NOTICE.length;
  if (cut > 0) {
    const code = value.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  }
  return `${value.slice(0, cut)}${EXCEL_TRUNCATION_NOTICE}`;
}

// ============================================================================
// Visual Design Token System (Executive Dark-Mode / Midnight Slate Palette)
// ============================================================================

export const THEME = {
  fontFamily: 'Segoe UI',
  codeFontFamily: 'Consolas',

  // Core Brand Colors (ARGB)
  midnightNavy: 'FF0F172A',    // #0F172A (Primary Table Headers & Hero Banners)
  deepCharcoal: 'FF0B1120',    // #0B1120 (Title Banners & Topmost Block)
  slateSubHeader: 'FF1E293B',  // #1E293B (Sub-headers & Card Headers)
  slateMuted: 'FF64748B',      // #64748B (Muted text / captions)
  cardBackground: 'FFF8FAFC',  // #F8FAFC (KPI Card fill)
  cardBorder: 'FFE2E8F0',      // #E2E8F0 (KPI Card border)

  // Vibrant KPI Card Accent Colors (ARGB)
  accentBlue: 'FF2563EB',      // #2563EB (Royal Blue)
  accentEmerald: 'FF059669',   // #059669 (Emerald Green)
  accentPurple: 'FF7C3AED',    // #7C3AED (Vibrant Purple)
  accentAmber: 'FFD97706',     // #D97706 (Amber)
  accentIndigo: 'FF4F46E5',    // #4F46E5 (Indigo)

  // Zebra Striping
  rowEven: 'FFFFFFFF',         // #FFFFFF
  rowOdd: 'FFF8FAFC',          // #F8FAFC

  // Grid Lines & Cell Borders
  borderLight: 'FFE2E8F0',     // #E2E8F0

  // Status & Security Pill Badges (Fill / Text ARGB)
  badgePass: { fill: 'FFDCFCE7', text: 'FF15803D' },      // Light Green / Dark Green (#DCFCE7 / #15803D)
  badgeWarning: { fill: 'FFFEF08A', text: 'FFA16207' },   // Light Yellow / Dark Gold (#FEF08A / #A16207)
  badgeRisk: { fill: 'FFFEE2E2', text: 'FFB91C1C' },      // Soft Red / Deep Red (#FEE2E2 / #B91C1C)
  badgeInfo: { fill: 'FFE0F2FE', text: 'FF0369A1' },      // Soft Sky Blue (#E0F2FE / #0369A1)
  badgePurple: { fill: 'FFF3E8FF', text: 'FF6B21A8' },    // Soft Purple / Violet (#F3E8FF / #6B21A8)
  badgeIndigo: { fill: 'FFE0E7FF', text: 'FF3730A3' },    // Soft Indigo (#E0E7FF / #3730A3)
  badgeEmerald: { fill: 'FFD1FAE5', text: 'FF065F46' },   // Soft Emerald (#D1FAE5 / #065F46)
};

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: THEME.borderLight } },
  left: { style: 'thin', color: { argb: THEME.borderLight } },
  bottom: { style: 'thin', color: { argb: THEME.borderLight } },
  right: { style: 'thin', color: { argb: THEME.borderLight } },
};

const CARD_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'medium', color: { argb: THEME.cardBorder } },
  left: { style: 'medium', color: { argb: THEME.cardBorder } },
  bottom: { style: 'medium', color: { argb: THEME.cardBorder } },
  right: { style: 'medium', color: { argb: THEME.cardBorder } },
};

/**
 * Applies responsive auto-width to all columns in a worksheet, respecting min and max bounds.
 * Skips topmost banner rows (startRow) so full-width merged headers do not distort individual columns.
 */
function applyColumnAutoWidth(worksheet: ExcelJS.Worksheet, minWidth = 14, maxWidth = 65, startRow = 4): void {
  worksheet.columns.forEach((column) => {
    let maxLen = minWidth;
    if (column.eachCell) {
      column.eachCell({ includeEmpty: true }, (cell, rowNumber) => {
        if (rowNumber < startRow) return;
        const val = cell.value;
        if (val !== undefined && val !== null) {
          // Handle formulas or objects
          const str = typeof val === 'object' && 'result' in val
            ? String(val.result ?? '')
            : String(val);
          const firstLine = str.split('\n')[0];
          if (firstLine.length > maxLen) {
            maxLen = Math.min(firstLine.length, maxWidth);
          }
        }
      });
    }
    column.width = maxLen + 4;
  });
}

/**
 * Helper to apply pill-badge styling to a cell
 */
function applyBadge(
  cell: ExcelJS.Cell,
  type: 'pass' | 'warning' | 'risk' | 'info' | 'purple' | 'indigo' | 'emerald'
): void {
  const badgeStyle =
    type === 'pass'
      ? THEME.badgePass
      : type === 'warning'
      ? THEME.badgeWarning
      : type === 'risk'
      ? THEME.badgeRisk
      : type === 'purple'
      ? THEME.badgePurple
      : type === 'indigo'
      ? THEME.badgeIndigo
      : type === 'emerald'
      ? THEME.badgeEmerald
      : THEME.badgeInfo;

  cell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: badgeStyle.fill },
  };
  cell.font = {
    name: THEME.fontFamily,
    size: 9.5,
    bold: true,
    color: { argb: badgeStyle.text },
  };
  cell.alignment = { vertical: 'middle', horizontal: 'center' };
  cell.border = THIN_BORDER;
}

// ============================================================================
// Tab 1: Executive Summary (KPI Dashboard Cards & System Health)
// ============================================================================

function buildExecutiveSummarySheet(workbook: ExcelJS.Workbook, result: RepositoryAnalysisResult): ExcelJS.Worksheet {
  const ws = workbook.addWorksheet('Executive Summary', {
    views: [{ state: 'frozen', xSplit: 0, ySplit: 2 }],
    properties: { tabColor: { argb: THEME.deepCharcoal } },
  });

  const summary = buildSharedExportSummary(result);
  const owner = summary.owner;
  const repo = summary.repo;
  const outputs = result?.monetizableOutputs;
  const rawArchetype = result?.archetype || outputs?.archetype || 'UNKNOWN';

  const archetypeDisplay =
    rawArchetype === 'AI_AGENT'
      ? 'AI AGENT / MULTI-AGENT ENGINE'
      : rawArchetype === 'AGENT_SKILL'
      ? 'AGENT SKILL / PLUGIN'
      : rawArchetype === 'CLI_TOOL'
      ? 'CLI TERMINAL UTILITY'
      : rawArchetype === 'LIBRARY_SDK'
      ? 'REUSABLE LIBRARY / SDK'
      : rawArchetype === 'CMS_PLUGIN'
      ? 'CMS PLUGIN / EXTENSION'
      : rawArchetype === 'FRAMEWORK_INFRA'
      ? 'INFRASTRUCTURE & ENGINE'
      : rawArchetype === 'SAAS_WEB_APP'
      ? 'WEB APPLICATION / API'
      : rawArchetype === 'FULL_APPLICATION'
      ? 'APPLICATION'
      : 'UNKNOWN (INSUFFICIENT EVIDENCE)';

  const archetypeSubtitle =
    rawArchetype === 'AI_AGENT'
      ? 'Agent loops, tools & prompt templates'
      : rawArchetype === 'AGENT_SKILL'
      ? 'Skill definitions & tool schemas'
      : rawArchetype === 'CLI_TOOL'
      ? 'Command-line entrypoint & flags'
      : rawArchetype === 'LIBRARY_SDK'
      ? 'Library / module manifest'
      : rawArchetype === 'CMS_PLUGIN'
      ? 'WordPress / CMS extension'
      : rawArchetype === 'FRAMEWORK_INFRA'
      ? 'Infrastructure / container files'
      : rawArchetype === 'SAAS_WEB_APP' || rawArchetype === 'FULL_APPLICATION'
      ? 'Detected from manifests & structure'
      : 'Could not classify from available input';

  const framework = summary.framework;
  const analyzedAt = safeFormatIsoTimestamp(result?.analyzedAt);

  const totalFiles = summary.totalFilesIndexed;
  const contextSizeLabel =
    summary.contextChars !== null
      ? `${summary.contextChars.toLocaleString()} chars (~${summary.approxContextTokens?.toLocaleString()} est. tokens)`
      : 'Not generated';

  const securityLabel =
    summary.vulnerabilityCount === null
      ? 'OSV.dev Audit Not Run'
      : `${summary.vulnerabilityCount} Known (${summary.criticalVulnerabilityCount ?? 'N/A'} Critical)`;

  const generatedRulesList: string[] = [];
  if (outputs?.onboarding?.claudeMd || result?.contextMarkdown) generatedRulesList.push('CLAUDE.md');
  if (outputs?.onboarding?.agentsMd) generatedRulesList.push('AGENTS.md');
  const cursorRulesCount = outputs?.cursorRules?.length || 0;
  const totalRulesCount = generatedRulesList.length + cursorRulesCount;

  // Subtitle Banner (no fabricated version or compliance certification)
  ws.mergeCells('A1:F1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'GITCONTEXTGEN — CODEBASE CONTEXT REPORT';
  titleCell.font = { name: THEME.fontFamily, size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.deepCharcoal } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 36;

  ws.mergeCells('A2:F2');
  const subTitleCell = ws.getCell('A2');
  subTitleCell.value = clampExcelCellText(
    `Repository: ${owner}/${repo}  |  Branch: ${summary.branch}  |  Analyzed: ${analyzedAt}  |  Secret Redaction: ${summary.sanitizedSecretsStatus}`
  );
  subTitleCell.font = { name: THEME.fontFamily, size: 10, italic: true, color: { argb: 'FFCBD5E1' } };
  subTitleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  subTitleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 24;

  ws.getRow(3).height = 12;

  interface KpiCardConfig {
    range: string;
    title: string;
    value: string;
    subtitle: string;
    badgeText?: string;
    badgeType?: 'pass' | 'warning' | 'risk' | 'info' | 'purple' | 'indigo' | 'emerald';
    accentColor: string;
  }

  const cards: KpiCardConfig[] = [
    {
      range: 'A4:B6',
      title: 'CLASSIFIED REPOSITORY ARCHETYPE',
      value: archetypeDisplay,
      subtitle: archetypeSubtitle,
      badgeText: rawArchetype === 'UNKNOWN' ? 'UNKNOWN' : 'CLASSIFIED',
      badgeType: rawArchetype === 'UNKNOWN' ? 'warning' : rawArchetype === 'AI_AGENT' ? 'indigo' : 'info',
      accentColor: THEME.accentPurple,
    },
    {
      range: 'C4:D6',
      title: 'TOTAL CODEBASE FILES (INDEXED)',
      value: summary.hasFileTree || totalFiles > 0 ? `${totalFiles.toLocaleString()} Indexed` : 'Not collected',
      subtitle: summary.skippedFilesCount !== null ? `Skipped files: ${summary.skippedFilesCount}` : 'Derived from fileTreeSummary (no LOC estimate)',
      badgeText: summary.hasFileTree ? 'INDEXED' : 'EMPTY',
      badgeType: summary.hasFileTree ? 'info' : 'warning',
      accentColor: THEME.accentBlue,
    },
    {
      range: 'E4:F6',
      title: 'DETECTED FRAMEWORK / STACK',
      value: framework,
      subtitle: 'Based on manifests & file tree evidence',
      badgeText: framework === 'Unknown / Not detected' || framework === 'Unknown' ? 'UNKNOWN' : 'DETECTED',
      badgeType: framework === 'Unknown / Not detected' || framework === 'Unknown' ? 'warning' : 'info',
      accentColor: THEME.accentEmerald,
    },
    {
      range: 'A7:B9',
      title: 'OSV.DEV MANIFEST ADVISORY CHECK',
      value: securityLabel,
      subtitle: 'Manifest lookup only — not a full security audit',
      badgeText:
        summary.vulnerabilityCount === null
          ? 'NOT RUN'
          : (summary.criticalVulnerabilityCount ?? 0) > 0
          ? 'REVIEW'
          : '0 KNOWN',
      badgeType:
        summary.vulnerabilityCount === null
          ? 'warning'
          : (summary.criticalVulnerabilityCount ?? 0) > 0
          ? 'risk'
          : 'pass',
      accentColor: THEME.accentEmerald,
    },
    {
      range: 'C7:D9',
      title: 'GENERATED RULE ARTIFACTS',
      value: `${totalRulesCount} Artifact(s)`,
      subtitle: totalRulesCount > 0 ? 'Included in Rules tab' : 'No rule artifacts generated',
      badgeText: totalRulesCount > 0 ? 'GENERATED' : 'EMPTY',
      badgeType: totalRulesCount > 0 ? 'pass' : 'warning',
      accentColor: THEME.accentIndigo,
    },
    {
      range: 'E7:F9',
      title: 'GENERATED CONTEXT SIZE',
      value: contextSizeLabel,
      subtitle: 'Approx tokens = chars / 4 (no savings claim)',
      badgeText: summary.contextChars !== null ? 'MEASURED' : 'N/A',
      badgeType: summary.contextChars !== null ? 'info' : 'warning',
      accentColor: THEME.accentAmber,
    },
  ];

  cards.forEach((card) => {
    const [startCell, endCell] = card.range.split(':');
    const startCol = startCell.charAt(0);
    const endCol = endCell.charAt(0);
    const startRowNum = parseInt(startCell.slice(1), 10);
    const endRowNum = parseInt(endCell.slice(1), 10);

    // Style the outer card cells
    for (let r = startRowNum; r <= endRowNum; r++) {
      for (const col of [startCol, endCol]) {
        const cell = ws.getCell(`${col}${r}`);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.cardBackground } };
      }
    }

    // Title Row
    ws.mergeCells(`${startCol}${startRowNum}:${endCol}${startRowNum}`);
    const cardTitle = ws.getCell(`${startCol}${startRowNum}`);
    cardTitle.value = card.title;
    cardTitle.font = { name: THEME.fontFamily, size: 9, bold: true, color: { argb: card.accentColor } };
    cardTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    // Value Row
    ws.mergeCells(`${startCol}${startRowNum + 1}:${endCol}${startRowNum + 1}`);
    const cardVal = ws.getCell(`${startCol}${startRowNum + 1}`);
    cardVal.value = clampExcelCellText(card.value);
    cardVal.font = { name: THEME.fontFamily, size: 12, bold: true, color: { argb: THEME.deepCharcoal } };
    cardVal.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    // Subtitle Row (text part only — badge goes in the adjacent cell)
    const cardSub = ws.getCell(`${startCol}${startRowNum + 2}`);
    cardSub.value = clampExcelCellText(card.subtitle);
    cardSub.font = { name: THEME.fontFamily, size: 9, italic: true, color: { argb: THEME.slateMuted } };
    cardSub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    cardSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.cardBackground } };

    // Badge Pill Cell (adjacent cell at the end of the card row)
    const badgeCell = ws.getCell(`${endCol}${startRowNum + 2}`);
    badgeCell.value = card.badgeText || '';
    if (card.badgeType) {
      applyBadge(badgeCell, card.badgeType);
    }

    // Borders around the card with colorful top accent
    for (let r = startRowNum; r <= endRowNum; r++) {
      ws.getCell(`${startCol}${r}`).border = {
        left: { style: 'medium', color: { argb: THEME.cardBorder } },
        top: r === startRowNum ? { style: 'medium', color: { argb: card.accentColor } } : undefined,
        bottom: r === endRowNum ? { style: 'medium', color: { argb: THEME.cardBorder } } : undefined,
      };
      ws.getCell(`${endCol}${r}`).border = {
        right: { style: 'medium', color: { argb: THEME.cardBorder } },
        top: r === startRowNum ? { style: 'medium', color: { argb: card.accentColor } } : undefined,
        bottom: r === endRowNum ? { style: 'medium', color: { argb: THEME.cardBorder } } : undefined,
      };
    }
  });

  ws.getRow(4).height = 20;
  ws.getRow(5).height = 26;
  ws.getRow(6).height = 20;
  ws.getRow(7).height = 20;
  ws.getRow(8).height = 26;
  ws.getRow(9).height = 20;

  // Blank spacing row 10
  ws.getRow(10).height = 14;

  // --------------------------------------------------------------------------
  // Rows 11-18: Repository Metadata Table
  // --------------------------------------------------------------------------
  ws.mergeCells('A11:F11');
  const metaHeader = ws.getCell('A11');
  metaHeader.value = '📋 REPOSITORY METADATA & ENVIRONMENT SPECIFICATIONS';
  metaHeader.font = { name: THEME.fontFamily, size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  metaHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  metaHeader.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(11).height = 26;

  const metadataItems = [
    ['Repository Archetype', archetypeDisplay, 'Analysis Source', 'GitContextGen Export Engine'],
    ['Repository Name', `${owner}/${repo}`, 'SPDX License', summary.licenseSpdx],
    ['Primary Framework', framework, 'Commit SHA', result?.commitSha || 'Not recorded'],
    ['GitHub URL', result?.repoUrl || 'Not provided', 'Skipped Files', summary.skippedFilesCount !== null ? String(summary.skippedFilesCount) : 'Not recorded'],
    ['Default Branch', summary.branch, 'OSV.dev Advisories', summary.vulnerabilityStatus],
    ['Analysis Timestamp', analyzedAt, 'Secret Redaction', summary.sanitizedSecretsStatus],
  ];

  metadataItems.forEach((row, idx) => {
    const rowNum = 12 + idx;
    ws.getRow(rowNum).height = 22;
    const isEven = idx % 2 === 0;
    const rowFillArgb = isEven ? THEME.rowEven : THEME.rowOdd;

    // Col A: Label 1
    const cellA = ws.getCell(`A${rowNum}`);
    cellA.value = row[0];
    cellA.font = { name: THEME.fontFamily, size: 9.5, bold: true, color: { argb: THEME.midnightNavy } };
    cellA.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cellA.border = THIN_BORDER;

    // Col B-C: Value 1
    ws.mergeCells(`B${rowNum}:C${rowNum}`);
    const cellB = ws.getCell(`B${rowNum}`);
    cellB.value = clampExcelCellText(row[1]);
    cellB.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.deepCharcoal } };
    cellB.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellB.border = THIN_BORDER;
    ws.getCell(`C${rowNum}`).border = THIN_BORDER;

    // Col D: Label 2
    const cellD = ws.getCell(`D${rowNum}`);
    cellD.value = row[2];
    cellD.font = { name: THEME.fontFamily, size: 9.5, bold: true, color: { argb: THEME.midnightNavy } };
    cellD.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cellD.border = THIN_BORDER;

    // Col E-F: Value 2
    ws.mergeCells(`E${rowNum}:F${rowNum}`);
    const cellE = ws.getCell(`E${rowNum}`);
    cellE.value = clampExcelCellText(row[3]);
    cellE.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.deepCharcoal } };
    cellE.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellE.border = THIN_BORDER;
    ws.getCell(`F${rowNum}`).border = THIN_BORDER;
  });

  // Blank spacing row 18
  ws.getRow(18).height = 14;

  // --------------------------------------------------------------------------
  // Rows 19-25: Executive Summary Notes & Context Narrative
  // --------------------------------------------------------------------------
  ws.mergeCells('A19:F19');
  const notesHeader = ws.getCell('A19');
  notesHeader.value = '💡 EXECUTIVE ARCHITECTURE & CONTEXT READINESS NOTES';
  notesHeader.font = { name: THEME.fontFamily, size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  notesHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  notesHeader.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(19).height = 26;

  const narrativeText = [
    `• Archetype Classification: ${archetypeDisplay} (${framework}).`,
    `• Completeness: ${summary.totalFilesIndexed} indexed file tree entries${summary.skippedFilesCount !== null ? ` (${summary.skippedFilesCount} skipped)` : ''}.`,
    `• Security Check Scope: OSV.dev manifest lookup status is "${summary.vulnerabilityStatus}". Runtime SAST, unit tests, and build scripts were NOT executed.`,
    `• Secret Redaction Scope: Best-effort regex redaction (${summary.sanitizedSecretsStatus}). Always review outputs before sharing sensitive repositories.`,
    `• Context Size: ${contextSizeLabel}. No speculative token-savings percentage or synthetic health score is reported.`,
    '• Next Steps: Verify declared commands against your repository manifests before running build, lint, or test workflows.',
  ];

  narrativeText.forEach((note, idx) => {
    const rowNum = 20 + idx;
    ws.mergeCells(`A${rowNum}:F${rowNum}`);
    const noteCell = ws.getCell(`A${rowNum}`);
    noteCell.value = clampExcelCellText(note);
    noteCell.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.deepCharcoal } };
    noteCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: idx % 2 === 0 ? THEME.rowEven : THEME.rowOdd } };
    noteCell.border = THIN_BORDER;
    noteCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(rowNum).height = 22;
  });

  // Ensure perfectly balanced, zero-clipping column widths across the 2x3 KPI grid
  ['A', 'B', 'C', 'D', 'E', 'F'].forEach((col) => {
    ws.getColumn(col).width = 26;
  });
  return ws;
}

// ============================================================================
// Tab 2: Codebase Topology & AST
// ============================================================================

function buildTopologySheet(workbook: ExcelJS.Workbook, result: RepositoryAnalysisResult): ExcelJS.Worksheet {
  const ws = workbook.addWorksheet('Codebase Topology & AST', {
    views: [{ state: 'frozen', xSplit: 0, ySplit: 4 }],
    properties: { tabColor: { argb: THEME.accentBlue } },
  });

  const inventoryRows = extractInventoryRows(result);

  // Title Row 1 & 2
  ws.mergeCells('A1:F1');
  const titleCell = ws.getCell('A1');
  titleCell.value = '📂 CODEBASE TOPOLOGY & AST INVENTORY';
  titleCell.font = { name: THEME.fontFamily, size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.deepCharcoal } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 30;

  ws.mergeCells('A2:F2');
  const subTitleCell = ws.getCell('A2');
  subTitleCell.value = 'Comprehensive file-level inspection, component categorization, token estimations, and security audit status.';
  subTitleCell.font = { name: THEME.fontFamily, size: 9.5, italic: true, color: { argb: 'FFCBD5E1' } };
  subTitleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  subTitleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 20;

  // Blank spacing row 3
  ws.getRow(3).height = 10;

  // Header Row 4
  const headers = [
    'File Path',
    'Category',
    'File Size (KB)',
    'Estimated Tokens (KB*256)',
    'Imports / Exports Count',
    'Path Pattern Status',
  ];

  ws.getRow(4).height = 26;
  headers.forEach((h, idx) => {
    const colLetter = String.fromCharCode(65 + idx);
    const cell = ws.getCell(`${colLetter}4`);
    cell.value = h;
    cell.font = { name: THEME.fontFamily, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: idx === 2 || idx === 3 ? 'right' : idx === 5 ? 'center' : 'left',
      indent: idx === 0 || idx === 1 || idx === 4 ? 1 : 0,
    };
    cell.border = THIN_BORDER;
  });

  // Enable native Excel Auto-Filter on headers
  ws.autoFilter = { from: 'A4', to: 'F4' };

  // Data Rows (Starting at row 5)
  let currentRow = 5;
  let knownSizeTotal = 0;
  let knownSizeCount = 0;
  if (inventoryRows.length === 0) {
    const rowNum = currentRow++;
    ws.getRow(rowNum).height = 22;
    ws.mergeCells(`A${rowNum}:F${rowNum}`);
    const emptyCell = ws.getCell(`A${rowNum}`);
    emptyCell.value = 'No file paths were available in this analysis snapshot.';
    emptyCell.font = { name: THEME.fontFamily, size: 9.5, italic: true, color: { argb: THEME.slateMuted } };
    emptyCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    emptyCell.border = THIN_BORDER;
  }

  inventoryRows.forEach((row, idx) => {
    const rowNum = currentRow++;
    ws.getRow(rowNum).height = 20;
    const isEven = idx % 2 === 0;
    const rowFillArgb = isEven ? THEME.rowEven : THEME.rowOdd;

    const parsedSize = typeof row.sizeKb === 'number' ? row.sizeKb : parseFloat(String(row.sizeKb));
    const hasSize = Number.isFinite(parsedSize);
    if (hasSize) {
      knownSizeTotal += parsedSize;
      knownSizeCount += 1;
    }
    const tokenEst = hasSize ? Math.round(parsedSize * 256) : null;
    const importsExportsStr =
      row.importsCount === null || row.exportsCount === null
        ? 'Not collected'
        : `${row.importsCount} in / ${row.exportsCount} out`;
    const auditStatus =
      row.sanitizationTriggered === 'Yes' ? 'SENSITIVE PATH' : 'NOT SCANNED';

    const cellA = ws.getCell(`A${rowNum}`);
    cellA.value = clampExcelCellText(row.filePath);
    cellA.font = { name: THEME.codeFontFamily, size: 9.5, color: { argb: THEME.deepCharcoal } };
    cellA.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellA.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    cellA.border = THIN_BORDER;

    const cellB = ws.getCell(`B${rowNum}`);
    cellB.value = clampExcelCellText(row.componentCategory);
    cellB.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.deepCharcoal } };
    cellB.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellB.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    cellB.border = THIN_BORDER;

    const cellC = ws.getCell(`C${rowNum}`);
    if (hasSize) {
      cellC.value = parsedSize;
      cellC.numFmt = '#,##0.0 "KB"';
    } else {
      cellC.value = 'N/A';
    }
    cellC.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.deepCharcoal } };
    cellC.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellC.alignment = { vertical: 'middle', horizontal: 'right' };
    cellC.border = THIN_BORDER;

    const cellD = ws.getCell(`D${rowNum}`);
    if (tokenEst !== null) {
      cellD.value = tokenEst;
      cellD.numFmt = '#,##0';
    } else {
      cellD.value = 'N/A';
    }
    cellD.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.deepCharcoal } };
    cellD.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellD.alignment = { vertical: 'middle', horizontal: 'right' };
    cellD.border = THIN_BORDER;

    const cellE = ws.getCell(`E${rowNum}`);
    cellE.value = importsExportsStr;
    cellE.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.slateMuted } };
    cellE.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellE.alignment = { vertical: 'middle', horizontal: 'center' };
    cellE.border = THIN_BORDER;

    const cellF = ws.getCell(`F${rowNum}`);
    cellF.value = auditStatus;
    applyBadge(cellF, auditStatus === 'SENSITIVE PATH' ? 'risk' : 'info');
  });

  const summaryRow = currentRow;
  ws.getRow(summaryRow).height = 24;

  const cellA = ws.getCell(`A${summaryRow}`);
  cellA.value = 'SUMMARY';
  cellA.font = { name: THEME.fontFamily, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  cellA.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  cellA.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  cellA.border = THIN_BORDER;

  const cellB = ws.getCell(`B${summaryRow}`);
  cellB.value = `${inventoryRows.length} Items Indexed`;
  cellB.font = { name: THEME.fontFamily, size: 9.5, italic: true, color: { argb: 'FFFFFFFF' } };
  cellB.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  cellB.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  cellB.border = THIN_BORDER;

  const cellC = ws.getCell(`C${summaryRow}`);
  cellC.value = knownSizeCount > 0 ? `${knownSizeTotal.toFixed(1)} KB (${knownSizeCount} sized)` : 'N/A';
  cellC.font = { name: THEME.fontFamily, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  cellC.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  cellC.alignment = { vertical: 'middle', horizontal: 'right' };
  cellC.border = THIN_BORDER;

  const cellD = ws.getCell(`D${summaryRow}`);
  cellD.value = knownSizeCount > 0 ? `~${Math.round(knownSizeTotal * 256).toLocaleString()} est.` : 'N/A';
  cellD.font = { name: THEME.fontFamily, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  cellD.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  cellD.alignment = { vertical: 'middle', horizontal: 'right' };
  cellD.border = THIN_BORDER;

  const cellE = ws.getCell(`E${summaryRow}`);
  cellE.value = 'Not collected';
  cellE.font = { name: THEME.fontFamily, size: 9, color: { argb: 'FFFFFFFF' } };
  cellE.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  cellE.alignment = { vertical: 'middle', horizontal: 'center' };
  cellE.border = THIN_BORDER;

  const cellF = ws.getCell(`F${summaryRow}`);
  cellF.value = `${inventoryRows.filter((r) => r.sanitizationTriggered === 'Yes').length} SENSITIVE`;
  cellF.font = { name: THEME.fontFamily, size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
  cellF.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  cellF.alignment = { vertical: 'middle', horizontal: 'center' };
  cellF.border = THIN_BORDER;

  applyColumnAutoWidth(ws, 16, 65);
  return ws;
}

// ============================================================================
// Tab 3: Generated AI Rules & Context
// ============================================================================

function buildRulesSheet(workbook: ExcelJS.Workbook, result: RepositoryAnalysisResult): ExcelJS.Worksheet {
  const ws = workbook.addWorksheet('Generated AI Rules & Context', {
    views: [{ state: 'frozen', xSplit: 0, ySplit: 4 }],
    properties: { tabColor: { argb: THEME.midnightNavy } },
  });

  const outputs = result?.monetizableOutputs;

  // Title Row 1 & 2
  ws.mergeCells('A1:E1');
  const titleCell = ws.getCell('A1');
  titleCell.value = '🤖 GENERATED AI RULES & CONTEXT BLUEPRINTS';
  titleCell.font = { name: THEME.fontFamily, size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.deepCharcoal } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 30;

  ws.mergeCells('A2:E2');
  const subTitleCell = ws.getCell('A2');
  subTitleCell.value = 'Synchronized multi-agent configuration packages for Claude Code CLI, Cursor Composer (.mdc), and Windsurf/Copilot.';
  subTitleCell.font = { name: THEME.fontFamily, size: 9.5, italic: true, color: { argb: 'FFCBD5E1' } };
  subTitleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  subTitleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 20;

  // Blank spacing row 3
  ws.getRow(3).height = 10;

  // Header Row 4
  const headers = [
    'Rule File Name',
    'Target Globs / Pattern',
    'Always Apply',
    'Key Directives Summary',
    'Full Generated Markdown Preview',
  ];

  ws.getRow(4).height = 26;
  headers.forEach((h, idx) => {
    const colLetter = String.fromCharCode(65 + idx);
    const cell = ws.getCell(`${colLetter}4`);
    cell.value = h;
    cell.font = { name: THEME.fontFamily, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: idx === 2 ? 'center' : 'left',
      indent: idx === 2 ? 0 : 1,
    };
    cell.border = THIN_BORDER;
  });

  // Enable native Excel Auto-Filter on headers
  ws.autoFilter = { from: 'A4', to: 'E4' };

  // Collect rules
  const rulesList: Array<{
    fileName: string;
    globs: string;
    alwaysApply: 'TRUE' | 'FALSE';
    directives: string;
    markdown: string;
  }> = [];

  // 1. CLAUDE.md
  const claudeContent = outputs?.onboarding?.claudeMd || result?.contextMarkdown || '';
  if (claudeContent) {
    rulesList.push({
      fileName: 'CLAUDE.md',
      globs: '*',
      alwaysApply: 'TRUE',
      directives: '• Generated repository context\n• Declared/suggested commands (not executed)\n• Observed structure & safety rules',
      markdown: claudeContent,
    });
  }

  // 2. AGENTS.md
  const agentsContent = outputs?.onboarding?.agentsMd || '';
  if (agentsContent) {
    rulesList.push({
      fileName: 'AGENTS.md',
      globs: '*',
      alwaysApply: 'TRUE',
      directives: '• Agent context specification\n• Observed structure & verification protocol',
      markdown: agentsContent,
    });
  }

  // 3. Cursor Rules (.cursor/rules/*.mdc)
  const cursorRules = outputs?.cursorRules || [];

  cursorRules.forEach((cr) => {
    const globsMatch = cr.content.match(/globs:\s*([^\n\r]+)/);
    const globs = globsMatch ? globsMatch[1].trim() : '*';
    const alwaysApply = cr.content.includes('alwaysApply: true') ? 'TRUE' : 'FALSE';
    rulesList.push({
      fileName: cr.filename,
      globs,
      alwaysApply,
      directives: `• Enforced frontmatter with alwaysApply\n• Targeted scope: ${globs}\n• Framework-optimized directives for ${cr.framework || 'General'}`,
      markdown: cr.content,
    });
  });

  // Populate data rows
  rulesList.forEach((rule, idx) => {
    const rowNum = 5 + idx;
    ws.getRow(rowNum).height = 68; // Sufficient height for multi-line summary & preview
    const isEven = idx % 2 === 0;
    const rowFillArgb = isEven ? THEME.rowEven : THEME.rowOdd;

    // Col A: Rule File Name
    const cellA = ws.getCell(`A${rowNum}`);
    cellA.value = clampExcelCellText(rule.fileName);
    cellA.font = { name: THEME.codeFontFamily, size: 10, bold: true, color: { argb: THEME.deepCharcoal } };
    cellA.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellA.alignment = { vertical: 'top', horizontal: 'left', indent: 1 };
    cellA.border = THIN_BORDER;

    // Col B: Target Globs
    const cellB = ws.getCell(`B${rowNum}`);
    cellB.value = clampExcelCellText(rule.globs);
    cellB.font = { name: THEME.codeFontFamily, size: 9.5, color: { argb: THEME.midnightNavy } };
    cellB.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellB.alignment = { vertical: 'top', horizontal: 'left', indent: 1 };
    cellB.border = THIN_BORDER;

    // Col C: Always Apply (Pill Badge)
    const cellC = ws.getCell(`C${rowNum}`);
    cellC.value = rule.alwaysApply;
    applyBadge(cellC, rule.alwaysApply === 'TRUE' ? 'pass' : 'info');
    cellC.alignment = { vertical: 'top', horizontal: 'center' };

    // Col D: Key Directives Summary (Wrap Text)
    const cellD = ws.getCell(`D${rowNum}`);
    cellD.value = clampExcelCellText(rule.directives);
    cellD.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.deepCharcoal } };
    cellD.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellD.alignment = { vertical: 'top', horizontal: 'left', wrapText: true, indent: 1 };
    cellD.border = THIN_BORDER;

    // Col E: Full Generated Markdown Preview (Monospace, Wrap Text)
    const cellE = ws.getCell(`E${rowNum}`);
    cellE.value = clampExcelCellText(rule.markdown);
    cellE.font = { name: THEME.codeFontFamily, size: 9, color: { argb: THEME.slateMuted } };
    cellE.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellE.alignment = { vertical: 'top', horizontal: 'left', wrapText: true, indent: 1 };
    cellE.border = THIN_BORDER;
  });

  applyColumnAutoWidth(ws, 18, 75);
  return ws;
}

// ============================================================================
// Tab 4: Architecture & Dependency Map
// ============================================================================

function buildArchitectureSheet(workbook: ExcelJS.Workbook, result: RepositoryAnalysisResult): ExcelJS.Worksheet {
  const ws = workbook.addWorksheet('Architecture & Dependency Map', {
    views: [{ state: 'frozen', xSplit: 0, ySplit: 4 }],
    properties: { tabColor: { argb: THEME.accentBlue } },
  });

  // Title Row 1 & 2
  ws.mergeCells('A1:E1');
  const titleCell = ws.getCell('A1');
  titleCell.value = '📊 ARCHITECTURE & DEPENDENCY TOPOLOGY MAP';
  titleCell.font = { name: THEME.fontFamily, size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.deepCharcoal } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 30;

  ws.mergeCells('A2:E2');
  const subTitleCell = ws.getCell('A2');
  subTitleCell.value = 'System component hierarchy, data ingress/egress boundaries, middleware pipelines, and Mermaid graph nodes.';
  subTitleCell.font = { name: THEME.fontFamily, size: 9.5, italic: true, color: { argb: 'FFCBD5E1' } };
  subTitleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  subTitleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 20;

  // Blank spacing row 3
  ws.getRow(3).height = 10;

  // Header Row 4
  const headers = [
    'Module / Layer',
    'Source Files Involved',
    'Downstream Dependencies',
    'State Management / Middleware',
    'Mermaid Topology Node Key',
  ];

  ws.getRow(4).height = 26;
  headers.forEach((h, idx) => {
    const colLetter = String.fromCharCode(65 + idx);
    const cell = ws.getCell(`${colLetter}4`);
    cell.value = h;
    cell.font = { name: THEME.fontFamily, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    cell.border = THIN_BORDER;
  });

  // Enable native Excel Auto-Filter on headers
  ws.autoFilter = { from: 'A4', to: 'E4' };

  // Construct Architectural Layers strictly from actual flowchartNodes (never invent GitContextGen's own files!)
  const archOutputs = result?.monetizableOutputs?.architecture;
  const nodes = archOutputs?.flowchartNodes || [];
  const inventoryRows = extractInventoryRows(result);

  const activeLayers =
    nodes.length > 0
      ? nodes.map((node) => {
          const keywords = node.label
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((w) => w.length >= 4);
          const matchedFiles = inventoryRows
            .map((r) => r.filePath)
            .filter((fp) => keywords.some((kw) => fp.toLowerCase().includes(kw)))
            .slice(0, 4);
          return {
            module: node.label,
            files: matchedFiles.length > 0 ? matchedFiles.join(', ') : 'Not mapped to specific files in snapshot',
            deps: 'Derived from analyzer flowchartNodes (not AST import graph)',
            state: node.type || 'module',
            nodeKey: node.id,
          };
        })
      : [
          {
            module: 'No architecture nodes generated',
            files: 'N/A',
            deps: 'N/A',
            state: 'Not available',
            nodeKey: 'N/A',
          },
        ];

  activeLayers.forEach((layer, idx) => {
    const rowNum = 5 + idx;
    ws.getRow(rowNum).height = 36;
    const isEven = idx % 2 === 0;
    const rowFillArgb = isEven ? THEME.rowEven : THEME.rowOdd;

    // Col A: Module / Layer
    const cellA = ws.getCell(`A${rowNum}`);
    cellA.value = clampExcelCellText(layer.module);
    cellA.font = { name: THEME.fontFamily, size: 10, bold: true, color: { argb: THEME.deepCharcoal } };
    cellA.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellA.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    cellA.border = THIN_BORDER;

    // Col B: Source Files
    const cellB = ws.getCell(`B${rowNum}`);
    cellB.value = clampExcelCellText(layer.files);
    cellB.font = { name: THEME.codeFontFamily, size: 9, color: { argb: THEME.slateMuted } };
    cellB.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellB.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
    cellB.border = THIN_BORDER;

    // Col C: Dependencies
    const cellC = ws.getCell(`C${rowNum}`);
    cellC.value = clampExcelCellText(layer.deps);
    cellC.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.deepCharcoal } };
    cellC.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellC.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
    cellC.border = THIN_BORDER;

    // Col D: State / Middleware
    const cellD = ws.getCell(`D${rowNum}`);
    cellD.value = clampExcelCellText(layer.state);
    cellD.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.deepCharcoal } };
    cellD.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellD.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
    cellD.border = THIN_BORDER;

    // Col E: Mermaid Key (Pill Badge)
    const cellE = ws.getCell(`E${rowNum}`);
    cellE.value = clampExcelCellText(layer.nodeKey);
    applyBadge(cellE, layer.nodeKey === 'N/A' ? 'warning' : 'purple');
  });

  applyColumnAutoWidth(ws, 18, 65);
  return ws;
}

// ============================================================================
// Tab 5: Client Handoff & Progress Report
// ============================================================================

function buildHandoffSheet(workbook: ExcelJS.Workbook, result: RepositoryAnalysisResult): ExcelJS.Worksheet {
  const ws = workbook.addWorksheet('Client Handoff & Progress', {
    views: [{ state: 'frozen', xSplit: 0, ySplit: 4 }],
    properties: { tabColor: { argb: THEME.midnightNavy } },
  });

  const rows = extractClientHandoffRows(result);

  // Title Row 1 & 2
  ws.mergeCells('A1:D1');
  const titleCell = ws.getCell('A1');
  titleCell.value = '🤝 CLIENT HANDOFF & BUSINESS VALUE PROGRESS REPORT';
  titleCell.font = { name: THEME.fontFamily, size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.deepCharcoal } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 30;

  ws.mergeCells('A2:D2');
  const subTitleCell = ws.getCell('A2');
  subTitleCell.value = 'Categorized engineering accomplishments translated into clear, non-technical business impact for stakeholders.';
  subTitleCell.font = { name: THEME.fontFamily, size: 9.5, italic: true, color: { argb: 'FFCBD5E1' } };
  subTitleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
  subTitleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 20;

  // Blank spacing row 3
  ws.getRow(3).height = 10;

  // Header Row 4
  const headers = [
    'Category',
    'Technical Commit Summary',
    'Non-Technical Business Impact',
    'Status',
  ];

  ws.getRow(4).height = 26;
  headers.forEach((h, idx) => {
    const colLetter = String.fromCharCode(65 + idx);
    const cell = ws.getCell(`${colLetter}4`);
    cell.value = h;
    cell.font = { name: THEME.fontFamily, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.midnightNavy } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: idx === 3 ? 'center' : 'left',
      indent: idx === 3 ? 0 : 1,
    };
    cell.border = THIN_BORDER;
  });

  // Enable native Excel Auto-Filter on headers
  ws.autoFilter = { from: 'A4', to: 'D4' };

  // Data rows derived strictly from commit-history handoff items (no fake certifications)
  if (rows.length === 0) {
    ws.getRow(5).height = 24;
    ws.mergeCells('A5:D5');
    const emptyCell = ws.getCell('A5');
    emptyCell.value = 'No commit history or handoff deliverables were provided in this analysis.';
    emptyCell.font = { name: THEME.fontFamily, size: 9.5, italic: true, color: { argb: THEME.slateMuted } };
    emptyCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    emptyCell.border = THIN_BORDER;
  }

  rows.forEach((row, idx) => {
    const rowNum = 5 + idx;
    ws.getRow(rowNum).height = 32;
    const isEven = idx % 2 === 0;
    const rowFillArgb = isEven ? THEME.rowEven : THEME.rowOdd;

    let displayCategory = row.category;
    const badgeLabel = 'FROM HISTORY (UNVERIFIED)';
    const badgeType: 'info' | 'purple' = row.category.toLowerCase().includes('security') ? 'info' : 'purple';

    if (row.category.toLowerCase().includes('feature')) {
      displayCategory = 'New Features (From Commits)';
    } else if (row.category.toLowerCase().includes('security')) {
      displayCategory = 'Security & Bug Fixes (From Commits)';
    } else {
      displayCategory = 'Other Changes (From Commits)';
    }

    // Col A: Category
    const cellA = ws.getCell(`A${rowNum}`);
    cellA.value = displayCategory;
    cellA.font = { name: THEME.fontFamily, size: 9.5, bold: true, color: { argb: THEME.midnightNavy } };
    cellA.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellA.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    cellA.border = THIN_BORDER;

    // Col B: Technical Summary
    const cellB = ws.getCell(`B${rowNum}`);
    cellB.value = clampExcelCellText(row.summary);
    cellB.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.deepCharcoal } };
    cellB.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellB.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
    cellB.border = THIN_BORDER;

    // Col C: Business Impact
    const cellC = ws.getCell(`C${rowNum}`);
    cellC.value = clampExcelCellText(row.impact);
    cellC.font = { name: THEME.fontFamily, size: 9.5, color: { argb: THEME.slateMuted } };
    cellC.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFillArgb } };
    cellC.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
    cellC.border = THIN_BORDER;

    // Col D: Status Badge (dynamic pill badge based on category)
    const cellD = ws.getCell(`D${rowNum}`);
    cellD.value = badgeLabel;
    applyBadge(cellD, badgeType);
  });
  applyColumnAutoWidth(ws, 20, 70);
  return ws;
}

// ============================================================================
// Public Workbook Generation & Browser Download API
// ============================================================================

/**
 * Builds the complete 5-tab Executive Excel Workbook using ExcelJS.
 */
export async function generateExcelWorkbook(result: RepositoryAnalysisResult): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'GitContextGen Executive Engine';
  workbook.lastModifiedBy = 'GitContextGen';
  workbook.created = new Date();
  workbook.modified = new Date();

  // Tab 1: Executive Summary
  buildExecutiveSummarySheet(workbook, result);

  // Tab 2: Codebase Topology & AST
  buildTopologySheet(workbook, result);

  // Tab 3: Generated AI Rules & Context
  buildRulesSheet(workbook, result);

  // Tab 4: Architecture & Dependency Map
  buildArchitectureSheet(workbook, result);

  // Tab 5: Client Handoff & Progress Report
  buildHandoffSheet(workbook, result);

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}

/**
 * Formats a clean, timestamped Excel export filename.
 */
export function getExcelExportFilename(result: RepositoryAnalysisResult): string {
  const dateStr = new Date().toISOString().split('T')[0];
  const owner = (result?.owner || 'repository').toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const repo = (result?.repo || 'project').toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  return `gitcontextgen-${owner}-${repo}-analysis-${dateStr}.xlsx`;
}

/**
 * Triggers in-browser download of the executive multi-tab Excel Workbook.
 * Retains backward compatibility with existing component calls.
 */
export async function downloadExcelWorkbook(result: RepositoryAnalysisResult): Promise<string> {
  const filename = getExcelExportFilename(result);
  const workbookBuffer = await generateExcelWorkbook(result);

  const blob = new Blob([workbookBuffer as unknown as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  downloadBlob(blob, filename);
  return filename;
}

/**
 * Primary export entry point for exporting repository analysis to Excel.
 */
export async function exportRepositoryToExcel(result: RepositoryAnalysisResult): Promise<string> {
  return downloadExcelWorkbook(result);
}
