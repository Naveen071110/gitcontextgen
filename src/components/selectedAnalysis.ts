import type { RepositoryAnalysisResult } from '@/lib/types';

export type SnapshotViewMode = 'latest' | 'prior';

export interface SelectedAnalysisView {
  selectedAnalysis: RepositoryAnalysisResult;
  activeView: SnapshotViewMode;
  isHistorical: boolean;
  hasBaseline: boolean;
}

export interface SelectedVulnerabilityStatus {
  reported: boolean;
  count: number | null;
  criticalCount: number | null;
  badgeText: string;
  receiptText: string;
  summaryText: string;
}

export interface SelectedFileTreeInfo {
  lines: string[];
  examinedFiles: string[];
  examinedDirs: string[];
  truncationLine: string | null;
  isTruncated: boolean;
  truncatedFilesCount: number | null;
}

export function resolveSelectedAnalysisView(params: {
  latest: RepositoryAnalysisResult;
  previous: RepositoryAnalysisResult | null | undefined;
  view: SnapshotViewMode;
}): SelectedAnalysisView {
  const { latest, previous, view } = params;
  const hasBaseline = Boolean(previous);
  if (view === 'prior' && previous) {
    return {
      selectedAnalysis: previous,
      activeView: 'prior',
      isHistorical: true,
      hasBaseline: true,
    };
  }
  return {
    selectedAnalysis: latest,
    activeView: 'latest',
    isHistorical: false,
    hasBaseline,
  };
}

export function getSelectedCommitSha(analysis: RepositoryAnalysisResult): string | null {
  const extended = analysis as RepositoryAnalysisResult & {
    commitSha?: string | null;
    commit_sha?: string | null;
    headCommit?: string | null;
  };
  return extended.commitSha || extended.commit_sha || extended.headCommit || null;
}

export function getSelectedRepoUrl(analysis: RepositoryAnalysisResult): string {
  if (analysis.repoUrl) return analysis.repoUrl;
  if (analysis.owner && analysis.repo) {
    return `https://github.com/${analysis.owner}/${analysis.repo}`;
  }
  return '#';
}

export function getSelectedEngineMode(analysis: RepositoryAnalysisResult): 'deepseek' | 'local' {
  return analysis.analysisEngine === 'deepseek' || analysis.deepseekEnhanced
    ? 'deepseek'
    : 'local';
}

export function getSelectedVulnerabilityStatus(
  analysis: RepositoryAnalysisResult
): SelectedVulnerabilityStatus {
  if (typeof analysis.vulnerabilityCount !== 'number' || Number.isNaN(analysis.vulnerabilityCount)) {
    return {
      reported: false,
      count: null,
      criticalCount: null,
      badgeText: 'Not reported by this analysis',
      receiptText: 'Not reported by this analysis',
      summaryText: 'Not reported by this analysis',
    };
  }
  const count = analysis.vulnerabilityCount;
  const criticalCount =
    typeof analysis.criticalVulnerabilityCount === 'number' && !Number.isNaN(analysis.criticalVulnerabilityCount)
      ? analysis.criticalVulnerabilityCount
      : null;

  if (count === 0) {
    return {
      reported: true,
      count: 0,
      criticalCount,
      badgeText: '0 Advisories Reported',
      receiptText: '0 advisories reported (clean, unavailable, or no supported manifest)',
      summaryText: '0 advisories reported (OSV.dev clean, unavailable, or no supported manifest parsed)',
    };
  }

  const critSuffix = criticalCount === null ? '' : ` (${criticalCount} critical)`;
  return {
    reported: true,
    count,
    criticalCount,
    badgeText: `${count} Advisories Flagged`,
    receiptText: `${count} advisories flagged${critSuffix}`,
    summaryText: `${count} advisory/advisories reported${critSuffix}`,
  };
}

export function getSelectedFileTreeInfo(fileTreeSummary?: string | null): SelectedFileTreeInfo {
  const rawLines = (fileTreeSummary || '').split('\n').filter(Boolean);
  const truncationLine =
    rawLines.find((line) => line.toLowerCase().includes('more files')) ?? null;
  const lines = rawLines.filter((line) => !line.toLowerCase().includes('more files'));
  const examinedFiles = lines.filter((line) => line.startsWith('[FILE]'));
  const examinedDirs = lines.filter((line) => line.startsWith('[DIR]'));
  const isTruncated = Boolean(truncationLine);
  const truncatedMatch = truncationLine ? truncationLine.match(/\d+/) : null;
  const truncatedFilesCount = truncationLine
    ? truncatedMatch
      ? parseInt(truncatedMatch[0], 10)
      : null
    : 0;
  return {
    lines,
    examinedFiles,
    examinedDirs,
    truncationLine,
    isTruncated,
    truncatedFilesCount,
  };
}
