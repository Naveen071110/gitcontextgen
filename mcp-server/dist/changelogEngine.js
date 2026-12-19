import { execFileSync } from 'child_process';
/**
 * Extracts recent git commit history and generates audience-aware changelog markdown
 */
export function generateChangelog(targetPath, fromCommit, tone = 'developer') {
    // Check for HTTP/HTTPS web links
    if (/^https?:\/\//i.test(targetPath)) {
        throw new Error("Input validation failed: Git changelog extraction requires a cloned local repository directory path. HTTP remote URLs are not supported for this action.");
    }
    let commitLogs = '';
    let commitList = [];
    try {
        let args;
        if (fromCommit) {
            const trimmedCommit = fromCommit.trim();
            if (!/^[A-Za-z0-9][A-Za-z0-9._\-/~^]{0,127}$/.test(trimmedCommit) || trimmedCommit.includes('..')) {
                throw new Error(`Input validation failed: Invalid commit reference "${trimmedCommit}". Must be a valid git ref or commit SHA.`);
            }
            args = ['log', `${trimmedCommit}..HEAD`, '--oneline', '-n', '25', '--'];
        }
        else {
            args = ['log', '-n', '15', '--oneline', '--'];
        }
        commitLogs = execFileSync('git', args, {
            cwd: targetPath,
            encoding: 'utf-8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        if (commitLogs) {
            commitList = commitLogs.split('\n').filter(Boolean);
        }
    }
    catch (err) {
        if (err instanceof Error && err.message.startsWith('Input validation failed:')) {
            throw err;
        }
        commitLogs = '';
    }
    if (commitList.length === 0) {
        const emptyMsg = fromCommit
            ? `No commits found between ${fromCommit.trim()} and HEAD (or repository has no readable git history).`
            : 'No git commit history was found in this directory.';
        return {
            tone_applied: tone,
            changelog: `## 📋 Release Notes (0 commits found)\n\n${emptyMsg}`,
            commitsCount: 0,
            rawCommits: [],
        };
    }
    if (tone === 'marketing') {
        const highlights = commitList.slice(0, 5).map((c) => {
            const clean = c.replace(/^[a-f0-9]+\s+/i, '').replace(/^(feat|fix|refactor|chore|docs)(\(.*?\))?:\s*/i, '');
            return `- **${clean.charAt(0).toUpperCase() + clean.slice(1)}**`;
        });
        const changelog = `## Product Update Highlights (${commitList.length} commits parsed)

### Summary of Recent Changes
${highlights.join('\n')}`;
        return {
            tone_applied: 'marketing',
            changelog,
            commitsCount: commitList.length,
            rawCommits: commitList,
        };
    }
    // Developer tone (default)
    const features = [];
    const fixes = [];
    const refactors = [];
    for (const c of commitList) {
        const line = c.replace(/^[a-f0-9]+\s+/i, '');
        if (line.startsWith('feat')) {
            features.push(`- 🚀 **Feature**: ${line}`);
        }
        else if (line.startsWith('fix')) {
            fixes.push(`- 🐛 **Fix**: ${line}`);
        }
        else {
            refactors.push(`- 🛠️ **Refactor / Chore**: ${line}`);
        }
    }
    const sections = [`## 📋 Release Notes (${commitList.length} commits parsed)`];
    if (features.length > 0)
        sections.push(`\n### Features & Capabilities\n${features.join('\n')}`);
    if (fixes.length > 0)
        sections.push(`\n### Bug Fixes & Maintenance\n${fixes.join('\n')}`);
    if (refactors.length > 0)
        sections.push(`\n### Internal Refactoring & Chores\n${refactors.join('\n')}`);
    return {
        tone_applied: 'developer',
        changelog: sections.join('\n'),
        commitsCount: commitList.length,
        rawCommits: commitList,
    };
}
