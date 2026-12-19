import path from 'path';
import { execFileSync } from 'child_process';
import { autoCaptureCommit, normalizeRepoId } from '../memoryStore.js';
import { sanitizeMcpText } from '../sanitizer.js';

export interface CaptureOptions {
  limit?: string | number;
  json?: boolean;
}

export interface CaptureReport {
  repoId: string;
  scannedCommits: number;
  capturedCount: number;
  skippedCount: number;
}

export async function executeCapture(
  targetPath?: string,
  options: CaptureOptions = {}
): Promise<CaptureReport> {
  const repoRoot = path.resolve(targetPath || process.cwd());
  const limit = Math.min(Math.max(Number(options.limit) || 10, 1), 50);
  const repoId = normalizeRepoId(repoRoot);

  let rawLog = '';
  try {
    rawLog = execFileSync('git', ['log', '-n', String(limit), '--pretty=format:%H%x1f%an%x1f%s%x1f%b%x1e'], {
      cwd: repoRoot,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    const emptyReport: CaptureReport = { repoId, scannedCommits: 0, capturedCount: 0, skippedCount: 0 };
    if (options.json) {
      console.log(JSON.stringify(emptyReport, null, 2));
    } else {
      console.log('⚠️  No git repository history found in target directory.');
    }
    return emptyReport;
  }

  const entries = rawLog
    .split('\x1e')
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  let capturedCount = 0;
  let skippedCount = 0;

  for (const entry of entries) {
    const parts = entry.split('\x1f');
    const sha = (parts[0] || '').trim().slice(0, 12);
    const author = sanitizeMcpText((parts[1] || 'developer').trim()).slice(0, 80);
    const subject = sanitizeMcpText((parts[2] || '').trim());
    const body = sanitizeMcpText((parts[3] || '').trim());

    if (!subject || /^Merge (pull request|branch)/i.test(subject)) {
      skippedCount += 1;
      continue;
    }

    const fullMsg = body ? `${subject}\n\n${body}\n(commit: ${sha})` : `${subject} (commit: ${sha})`;
    const inserted = await autoCaptureCommit(repoId, fullMsg, author, repoRoot);
    if (inserted) {
      capturedCount += 1;
    } else {
      skippedCount += 1;
    }
  }

  const report: CaptureReport = {
    repoId,
    scannedCommits: entries.length,
    capturedCount,
    skippedCount,
  };

  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`\n🧠 GitContextGen Memory Capture (${repoId})`);
    console.log(`   Scanned ${report.scannedCommits} commits -> processed ${report.capturedCount}, skipped ${report.skippedCount} merge/empty commits.`);
    console.log('   Secrets scrubbed & synced into .gitcontextgen/memory.db\n');
  }

  return report;
}
