import { RepositoryAnalysisResult } from '../types';

/**
 * Returns true if a UTF-16 code unit is ASCII/Unicode whitespace, a C0/C1 control
 * character, a zero-width/BOM marker, or a bidirectional formatting control that
 * spreadsheet viewers may ignore before interpreting a leading formula trigger.
 */
function isIgnorableFormulaPrefix(char: string): boolean {
  const code = char.charCodeAt(0);
  return (
    code <= 0x20 || // C0 controls (incl. \t, \n, \v, \f, \r) and ASCII space
    (code >= 0x7f && code <= 0x9f) || // DEL and C1 controls (incl. NEL 0x85)
    code === 0x00a0 || // Non-breaking space (NBSP)
    code === 0x1680 || // Ogham space mark
    (code >= 0x2000 && code <= 0x200f) || // Unicode spaces, zero-width chars, LRM/RLM
    (code >= 0x2028 && code <= 0x202f) || // Line/paragraph separators, bidi overrides, NNBSP
    (code >= 0x205f && code <= 0x206f) || // Math space, word joiner, bidi isolates
    code === 0x3000 || // Ideographic space
    code === 0xfeff // BOM / zero-width no-break space
  );
}

/**
 * Checks whether a string begins with a tab/CR/LF or a formula-triggering character
 * (=, +, -, @) even when preceded by ignorable whitespace or formatting controls.
 */
function needsFormulaNeutralization(str: string): boolean {
  if (str.length === 0) return false;
  const first = str[0];
  if (first === '\t' || first === '\r' || first === '\n') return true;
  let i = 0;
  while (i < str.length && isIgnorableFormulaPrefix(str[i])) {
    i++;
  }
  if (i >= str.length) return false;
  const trigger = str[i];
  return trigger === '=' || trigger === '+' || trigger === '-' || trigger === '@';
}

/**
 * Keeps metadata interpolated into CSV comment header lines on a single physical
 * line by replacing CR, LF, Unicode line/paragraph separators, and C0/C1 control
 * characters with ASCII spaces so values cannot break out into new CSV rows.
 */
function sanitizeCsvCommentValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  let out = '';
  for (const ch of String(value)) {
    const code = ch.charCodeAt(0);
    if (
      code <= 0x1f || // C0 controls incl. \r, \n, \t, \v, \f
      (code >= 0x7f && code <= 0x9f) || // DEL and C1 controls incl. NEL (0x85)
      code === 0x2028 || // Line separator
      code === 0x2029 // Paragraph separator
    ) {
      out += ' ';
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Safely formats an ISO date (YYYY-MM-DD) or full ISO timestamp without throwing
 * RangeError on malformed input or fabricating today's date when missing.
 */
function formatSafeIso(value: unknown, mode: 'date' | 'timestamp'): string {
  if (typeof value !== 'string' || !value.trim()) {
    return 'Not recorded';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return 'Invalid date';
  }
  try {
    const iso = parsed.toISOString();
    return mode === 'date' ? iso.split('T')[0] : iso;
  } catch {
    return 'Invalid date';
  }
}

export function safeFormatIsoDate(value: unknown): string {
  return formatSafeIso(value, 'date');
}

export function safeFormatIsoTimestamp(value: unknown): string {
  return formatSafeIso(value, 'timestamp');
}

/**
 * Escapes a cell value conforming to RFC 4180 CSV specifications.
 * Prevents formula injection and handles quotes, commas, and line breaks.
 *
 * Strategy: Finite numeric values are serialized verbatim (preserving negative
 * numbers without altering numeric semantics); non-finite numbers (NaN,
 * Infinity, -Infinity) serialize as empty quoted strings. Strings starting with
 * a formula trigger (=, +, -, @) — including after leading whitespace, control,
 * zero-width, or bidi formatting characters — or leading tab/CR/LF are prefixed
 * with a leading apostrophe inside RFC 4180 quotes (standard CSV neutralization).
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '""';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? `"${String(value)}"` : '""';
  }
  let str = String(value);

  // Prevent formula injection in spreadsheet viewers (Excel, Calc, Sheets)
  if (needsFormulaNeutralization(str)) {
    str = `'${str}`;
  }

  // If the string contains quotes, commas, or newlines, wrap in quotes and double internal quotes
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return `"${str}"`;
}

/**
 * Triggers an in-memory Blob download in browser environments.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export interface InventoryRow {
  filePath: string;
  fileType: string;
  sizeKb: string | number;
  componentCategory: string;
  importsCount: number | null;
  exportsCount: number | null;
  sanitizationTriggered: 'Yes' | 'No';
}

export interface SharedExportSummary {
  owner: string;
  repo: string;
  branch: string;
  dateStr: string;
  framework: string;
  archetype: string;
  licenseSpdx: string;
  totalFilesIndexed: number;
  hasFileTree: boolean;
  vulnerabilityStatus: string;
  vulnerabilityCount: number | null;
  criticalVulnerabilityCount: number | null;
  sanitizedSecretsStatus: string;
  sanitizedSecretsCount: number | null;
  contextChars: number | null;
  approxContextTokens: number | null;
  skippedFilesCount: number | null;
}

/**
 * Single source of truth for header/KPI metadata shared across CSV and Excel exports.
 * Never fabricates scores, licenses, token savings, versions, or zero-finding claims.
 */
export function buildSharedExportSummary(result: RepositoryAnalysisResult): SharedExportSummary {
  const owner = result?.owner || 'Not provided';
  const repo = result?.repo || 'Not provided';
  const branch = result?.defaultBranch || 'Not provided';
  const dateStr = safeFormatIsoDate(result?.analyzedAt);
  const outputs = result?.monetizableOutputs;
  const framework = outputs?.framework || 'Unknown / Not detected';
  const archetype = result?.archetype || outputs?.archetype || 'UNKNOWN';
  const licenseSpdx = result?.licenseSpdx?.trim() || 'Not detected';

  const fileLines = (result?.fileTreeSummary || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith('... and'));
  const hasFileTree = fileLines.length > 0;
  const totalFilesIndexed = hasFileTree
    ? fileLines.length
    : typeof result?.totalFiles === 'number'
    ? result.totalFiles
    : 0;

  const vulnerabilityCount =
    typeof result?.vulnerabilityCount === 'number' ? result.vulnerabilityCount : null;
  const criticalVulnerabilityCount =
    typeof result?.criticalVulnerabilityCount === 'number' ? result.criticalVulnerabilityCount : null;
  const vulnerabilityStatus =
    vulnerabilityCount === null
      ? 'Not run / unavailable'
      : `${vulnerabilityCount} known (${criticalVulnerabilityCount === null ? 'critical count N/A' : `${criticalVulnerabilityCount} critical`}) [manifest OSV.dev check]`;

  const sanitizedSecretsCount =
    typeof result?.sanitizedSecretsCount === 'number' ? result.sanitizedSecretsCount : null;
  const sanitizedSecretsStatus =
    sanitizedSecretsCount === null
      ? 'Not recorded'
      : `${sanitizedSecretsCount} match(es) redacted (best-effort regex)`;

  const contextRaw = result?.contextMarkdown || outputs?.onboarding?.claudeMd || '';
  const contextChars = contextRaw.length > 0 ? contextRaw.length : null;
  const approxContextTokens = contextChars !== null ? Math.ceil(contextChars / 4) : null;
  const skippedFilesCount =
    typeof result?.skippedFilesCount === 'number' ? result.skippedFilesCount : null;

  return {
    owner,
    repo,
    branch,
    dateStr,
    framework,
    archetype,
    licenseSpdx,
    totalFilesIndexed,
    hasFileTree,
    vulnerabilityStatus,
    vulnerabilityCount,
    criticalVulnerabilityCount,
    sanitizedSecretsStatus,
    sanitizedSecretsCount,
    contextChars,
    approxContextTokens,
    skippedFilesCount,
  };
}

/**
 * Parses file tree summary into structured inventory rows without inventing missing files or sizes.
 */
export function extractInventoryRows(result: RepositoryAnalysisResult): InventoryRow[] {
  const treeSummary = result?.fileTreeSummary || '';
  const lines = treeSummary
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith('... and'));

  if (lines.length === 0) {
    return [];
  }

  return lines.map((line) => {
    const isDir = line.startsWith('[DIR]');
    let cleanPath = line.replace(/^\[(DIR|FILE)\]\s*/, '').trim();

    // Extract size only when explicitly present in the line, e.g. "path/to/file.ts (14.2 KB)"
    let sizeKb: string | number = 'N/A';
    const sizeMatch = cleanPath.match(/\(([\d.]+)\s*(KB|bytes|MB|B)\)/i);
    if (sizeMatch) {
      const value = parseFloat(sizeMatch[1]);
      const unit = sizeMatch[2].toUpperCase();
      if (Number.isFinite(value)) {
        if (unit === 'MB') sizeKb = (value * 1024).toFixed(1);
        else if (unit === 'BYTES' || unit === 'B') sizeKb = (value / 1024).toFixed(2);
        else sizeKb = sizeMatch[1];
      }
      cleanPath = cleanPath.replace(/\s*\([\d.]+\s*(KB|bytes|MB|B)\)/i, '').trim();
    } else if (isDir) {
      sizeKb = '0.0';
    }

    const lowerPath = cleanPath.toLowerCase();
    let fileType = 'File';
    if (isDir) fileType = 'Directory';
    else if (lowerPath.endsWith('.tsx')) fileType = 'React TypeScript Component';
    else if (lowerPath.endsWith('.ts')) fileType = 'TypeScript Module';
    else if (lowerPath.endsWith('.jsx')) fileType = 'React JavaScript Component';
    else if (lowerPath.endsWith('.js') || lowerPath.endsWith('.mjs')) fileType = 'JavaScript Module';
    else if (lowerPath.endsWith('.json')) fileType = 'JSON Configuration';
    else if (lowerPath.endsWith('.css') || lowerPath.endsWith('.scss')) fileType = 'Cascading Style Sheet';
    else if (lowerPath.endsWith('.md') || lowerPath.endsWith('.mdc')) fileType = 'Markdown / Agent Rules';
    else if (lowerPath.endsWith('.php')) fileType = 'PHP Source';
    else if (lowerPath.endsWith('.py')) fileType = 'Python Source';
    else if (lowerPath.endsWith('.rs')) fileType = 'Rust Source';
    else if (lowerPath.endsWith('.go')) fileType = 'Go Source';
    else if (lowerPath.endsWith('.sql')) fileType = 'SQL File';

    let componentCategory = 'Application Source';
    if (isDir) componentCategory = 'Directory / Namespace';
    else if (lowerPath.includes('/app/') || lowerPath.includes('/pages/')) componentCategory = 'Page Route / Layout';
    else if (lowerPath.includes('/components/ui/')) componentCategory = 'UI Primitive Component';
    else if (lowerPath.includes('/components/')) componentCategory = 'UI Feature Component';
    else if (lowerPath.includes('/api/') || lowerPath.includes('/routes/')) componentCategory = 'API Route Handler';
    else if (lowerPath.includes('/lib/') || lowerPath.includes('/utils/')) componentCategory = 'Core Utility / Engine';
    else if (lowerPath.includes('/hooks/')) componentCategory = 'Custom Hook';
    else if (lowerPath.includes('test') || lowerPath.includes('spec')) componentCategory = 'Test File';
    else if (lowerPath.includes('mcp') || lowerPath.includes('server')) componentCategory = 'MCP / Server File';
    else if (
      lowerPath.endsWith('package.json') ||
      lowerPath.endsWith('pyproject.toml') ||
      lowerPath.endsWith('requirements.txt') ||
      lowerPath.endsWith('go.mod') ||
      lowerPath.endsWith('cargo.toml') ||
      lowerPath.includes('config')
    ) {
      componentCategory = 'Project Manifest / Config';
    }

    // Path-based sensitive filename indicator (does not imply full content audit ran)
    const sanitizationTriggered: 'Yes' | 'No' =
      lowerPath.includes('.env') ||
      lowerPath.includes('secret') ||
      lowerPath.includes('token') ||
      lowerPath.includes('credential') ||
      lowerPath.endsWith('.pem') ||
      lowerPath.endsWith('.key')
        ? 'Yes'
        : 'No';

    return {
      filePath: cleanPath,
      fileType,
      sizeKb,
      componentCategory,
      importsCount: null,
      exportsCount: null,
      sanitizationTriggered,
    };
  });
}

export interface ClientHandoffRow {
  category: string;
  summary: string;
  impact: string;
  commitHash: string;
}

/**
 * Extracts structured client handoff report items strictly from provided analysis categories.
 * Returns an empty array when no handoff items exist — never fabricates deliverables or hashes.
 */
export function extractClientHandoffRows(result: RepositoryAnalysisResult): ClientHandoffRow[] {
  const outputs = result?.monetizableOutputs;
  const rawCategories = (outputs?.clientHandoffReport?.categories || {}) as {
    newFeatures?: string[];
    securityMaintenance?: string[];
    userExperience?: string[];
    uxImprovements?: string[];
  };

  const extractRef = (text: string): string => {
    const match = text.match(/\[([0-9a-f]{7,40})\]\s*$/i);
    return match ? match[1] : 'Not recorded';
  };

  const rows: ClientHandoffRow[] = [];

  if (Array.isArray(rawCategories.newFeatures)) {
    for (const feat of rawCategories.newFeatures) {
      const cleaned = feat.replace(/^-\s*/, '').trim();
      if (!cleaned) continue;
      rows.push({
        category: 'New Features Completed',
        summary: cleaned,
        impact: 'Derived from commit message (manual review recommended).',
        commitHash: extractRef(cleaned),
      });
    }
  }

  if (Array.isArray(rawCategories.securityMaintenance)) {
    for (const sec of rawCategories.securityMaintenance) {
      const cleaned = sec.replace(/^-\s*/, '').trim();
      if (!cleaned) continue;
      rows.push({
        category: 'Security & Maintenance',
        summary: cleaned,
        impact: 'Derived from commit message (not an executed security audit).',
        commitHash: extractRef(cleaned),
      });
    }
  }

  const uxList = rawCategories.userExperience || rawCategories.uxImprovements;
  if (Array.isArray(uxList)) {
    for (const ux of uxList) {
      const cleaned = ux.replace(/^-\s*/, '').trim();
      if (!cleaned) continue;
      rows.push({
        category: 'UX & Other Changes',
        summary: cleaned,
        impact: 'Derived from commit message (manual review recommended).',
        commitHash: extractRef(cleaned),
      });
    }
  }

  return rows;
}

// ============================================================================
// Header Block Generator (Shared facts, zero fabricated metrics)
// ============================================================================

function buildCsvHeaderBlock(result: RepositoryAnalysisResult): string {
  const s = buildSharedExportSummary(result);
  const contextDisplay =
    s.contextChars !== null
      ? `${s.contextChars.toLocaleString()} chars (~${s.approxContextTokens?.toLocaleString()} approx tokens, chars/4)`
      : 'Not generated';

  return [
    '# ====================================================================',
    '# GITCONTEXTGEN CODEBASE ANALYSIS REPORT',
    `# Repository: ${sanitizeCsvCommentValue(s.owner)}/${sanitizeCsvCommentValue(s.repo)}  |  Branch: ${sanitizeCsvCommentValue(s.branch)}  |  Date: ${sanitizeCsvCommentValue(s.dateStr)}`,
    `# Primary Stack: ${sanitizeCsvCommentValue(s.framework)}  |  Archetype: ${sanitizeCsvCommentValue(s.archetype)}  |  License: ${sanitizeCsvCommentValue(s.licenseSpdx)}`,
    `# Indexed Files: ${s.totalFilesIndexed}  |  Context Size: ${sanitizeCsvCommentValue(contextDisplay)}`,
    `# Vulnerabilities: ${sanitizeCsvCommentValue(s.vulnerabilityStatus)}`,
    `# Secret Redaction: ${sanitizeCsvCommentValue(s.sanitizedSecretsStatus)} (best-effort regex, not a formal certification)`,
    '# ====================================================================',
    '',
  ].join('\r\n');
}

// ============================================================================
// File Inventory CSV Generation
// ============================================================================

export function generateFileInventoryCsv(result: RepositoryAnalysisResult): string {
  const headers = [
    'File Path',
    'File Type',
    'Size (KB)',
    'Component Category',
    'Imports Count',
    'Exports Count',
    'Sensitive Path Pattern',
  ];

  const rows = extractInventoryRows(result);
  const csvLines: string[] = [];

  csvLines.push(buildCsvHeaderBlock(result));
  csvLines.push('# --- [ CODEBASE FILE INVENTORY ] ---');
  csvLines.push('');
  csvLines.push(headers.map(escapeCsvCell).join(','));

  if (rows.length === 0) {
    csvLines.push('# No file paths were available in this analysis snapshot.');
  } else {
    for (const row of rows) {
      csvLines.push(
        [
          row.filePath,
          row.fileType,
          row.sizeKb,
          row.componentCategory,
          row.importsCount === null ? 'Not collected' : row.importsCount,
          row.exportsCount === null ? 'Not collected' : row.exportsCount,
          row.sanitizationTriggered,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
  }

  const knownSizes = rows
    .map((r) => parseFloat(String(r.sizeKb)))
    .filter((n) => Number.isFinite(n));
  const totalSizeText =
    knownSizes.length > 0
      ? `${knownSizes.reduce((sum, n) => sum + n, 0).toFixed(1)} KB across ${knownSizes.length} sized entries`
      : 'Sizes not collected';
  const sensitiveCount = rows.filter((r) => r.sanitizationTriggered === 'Yes').length;
  csvLines.push('');
  csvLines.push(`# --- [ SUMMARY: ${rows.length} entries indexed | ${totalSizeText} | ${sensitiveCount} sensitive path pattern(s) ] ---`);

  return csvLines.join('\r\n');
}

// ============================================================================
// Client Handoff CSV Generation
// ============================================================================

export function generateClientHandoffCsv(result: RepositoryAnalysisResult): string {
  const headers = [
    'Category',
    'Summary / Feature Description',
    'Impact / Business Value',
    'Original Commit Hash',
  ];

  const rows = extractClientHandoffRows(result);
  const csvLines: string[] = [];

  csvLines.push(buildCsvHeaderBlock(result));
  csvLines.push('# --- [ CLIENT HANDOFF & COMMIT HISTORY REPORT ] ---');
  csvLines.push('');
  csvLines.push(headers.map(escapeCsvCell).join(','));

  if (rows.length === 0) {
    csvLines.push('# No commit history or handoff deliverables were provided in this analysis.');
  } else {
    let currentCategory = '';
    for (const row of rows) {
      if (row.category !== currentCategory) {
        currentCategory = row.category;
        csvLines.push('');
        csvLines.push(`# --- ${currentCategory.toUpperCase()} ---`);
      }
      csvLines.push(
        [row.category, row.summary, row.impact, row.commitHash]
          .map(escapeCsvCell)
          .join(',')
      );
    }
  }

  csvLines.push('');
  csvLines.push(`# --- [ TOTAL ITEMS: ${rows.length} ] ---`);

  return csvLines.join('\r\n');
}

// ============================================================================
// Combined Unified CSV Export (All Sections)
// ============================================================================

export function generateUnifiedCsv(result: RepositoryAnalysisResult): string {
  const sections: string[] = [];
  const s = buildSharedExportSummary(result);

  sections.push(buildCsvHeaderBlock(result));

  sections.push('# ====================================================================');
  sections.push('# SECTION 1: CODEBASE FILE INVENTORY');
  sections.push('# ====================================================================');
  sections.push('');

  const inventoryHeaders = [
    'File Path',
    'File Type',
    'Size (KB)',
    'Component Category',
    'Imports Count',
    'Exports Count',
    'Sensitive Path Pattern',
  ];
  sections.push(inventoryHeaders.map(escapeCsvCell).join(','));

  const inventoryRows = extractInventoryRows(result);
  if (inventoryRows.length === 0) {
    sections.push('# No file paths were available in this analysis snapshot.');
  } else {
    for (const row of inventoryRows) {
      sections.push(
        [
          row.filePath,
          row.fileType,
          row.sizeKb,
          row.componentCategory,
          row.importsCount === null ? 'Not collected' : row.importsCount,
          row.exportsCount === null ? 'Not collected' : row.exportsCount,
          row.sanitizationTriggered,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
  }

  sections.push('');
  sections.push('# ====================================================================');
  sections.push('# SECTION 2: GENERATED AI RULES & CONTEXT PACKAGES');
  sections.push('# ====================================================================');
  sections.push('');

  const outputs = result?.monetizableOutputs;
  sections.push(['Rule File', 'Target Globs', 'Always Apply', 'Framework'].map(escapeCsvCell).join(','));

  if (outputs?.onboarding?.claudeMd || result?.contextMarkdown) {
    sections.push(['CLAUDE.md', '*', 'N/A', s.framework].map(escapeCsvCell).join(','));
  }
  if (outputs?.onboarding?.agentsMd) {
    sections.push(['AGENTS.md', '*', 'N/A', s.framework].map(escapeCsvCell).join(','));
  }
  for (const cr of outputs?.cursorRules || []) {
    const globsMatch = cr.content.match(/globs:\s*([^\n\r]+)/);
    const globs = globsMatch ? globsMatch[1].trim() : '*';
    const alwaysApply = cr.content.includes('alwaysApply: true') ? 'TRUE' : 'FALSE';
    sections.push([cr.filename, globs, alwaysApply, cr.framework || s.framework].map(escapeCsvCell).join(','));
  }

  sections.push('');
  sections.push('# ====================================================================');
  sections.push('# SECTION 3: CLIENT HANDOFF & COMMIT HISTORY SUMMARY');
  sections.push('# ====================================================================');
  sections.push('');

  sections.push(['Category', 'Summary / Feature Description', 'Impact / Business Value', 'Commit Ref'].map(escapeCsvCell).join(','));

  const handoffRows = extractClientHandoffRows(result);
  if (handoffRows.length === 0) {
    sections.push('# No commit history or handoff deliverables were provided in this analysis.');
  } else {
    for (const row of handoffRows) {
      sections.push([row.category, row.summary, row.impact, row.commitHash].map(escapeCsvCell).join(','));
    }
  }

  sections.push('');
  sections.push('# --- [ END OF REPORT ] ---');

  return sections.join('\r\n');
}

// ============================================================================
// Browser Download Functions
// ============================================================================

export function downloadFileInventoryCsv(result: RepositoryAnalysisResult): string {
  const dateStr = new Date().toISOString().split('T')[0];
  const owner = (result?.owner || 'repository').toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const repo = (result?.repo || 'project').toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const filename = `gitcontextgen-${owner}-${repo}-file-inventory-${dateStr}.csv`;

  const csvContent = generateFileInventoryCsv(result);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, filename);

  return filename;
}

export function downloadClientHandoffCsv(result: RepositoryAnalysisResult): string {
  const dateStr = new Date().toISOString().split('T')[0];
  const owner = (result?.owner || 'repository').toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const repo = (result?.repo || 'project').toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const filename = `gitcontextgen-${owner}-${repo}-client-handoff-${dateStr}.csv`;

  const csvContent = generateClientHandoffCsv(result);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, filename);

  return filename;
}

export function downloadUnifiedCsv(result: RepositoryAnalysisResult): string {
  const dateStr = new Date().toISOString().split('T')[0];
  const owner = (result?.owner || 'repository').toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const repo = (result?.repo || 'project').toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const filename = `gitcontextgen-${owner}-${repo}-full-report-${dateStr}.csv`;

  const csvContent = generateUnifiedCsv(result);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, filename);

  return filename;
}
