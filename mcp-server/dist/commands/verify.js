import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { sanitizeMcpTextWithAudit } from '../sanitizer.js';
const IGNORE_DIRS = new Set([
    'node_modules',
    '.git',
    '.next',
    '.open-next',
    '.wrangler',
    'dist',
    'build',
    'out',
    'coverage',
    '.turbo',
    '.cache',
    '.gitcontextgen',
]);
const SKIP_FILE_REGEX = /(\.test\.[jt]sx?$|\.spec\.[jt]sx?$|(?:^|\/)(?:tests?|__tests__|fixtures?|mocks?)\/|\.(?:png|jpg|jpeg|gif|webp|ico|woff2?|ttf|eot|pdf|zip|sqlite|db|lock)$|(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.(?:example|sample|template)$)/i;
function collectWorkspaceFiles(dir, repoRoot, out = [], limit = 400) {
    if (out.length >= limit)
        return out;
    try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
            if (out.length >= limit)
                break;
            const fullPath = path.join(dir, entry.name);
            const relPath = path.relative(repoRoot, fullPath).replace(/\\/g, '/');
            if (entry.isDirectory()) {
                if (!IGNORE_DIRS.has(entry.name)) {
                    collectWorkspaceFiles(fullPath, repoRoot, out, limit);
                }
            }
            else if (entry.isFile()) {
                if (!SKIP_FILE_REGEX.test(relPath)) {
                    out.push(relPath);
                }
            }
        }
    }
    catch {
        // Ignore unreadable directories
    }
    return out;
}
function isGitIgnored(relPath, repoRoot) {
    try {
        execFileSync('git', ['check-ignore', '-q', '--', relPath], {
            cwd: repoRoot,
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        return true;
    }
    catch {
        return false;
    }
}
function getTargetFiles(repoRoot, scanAll) {
    if (!scanAll) {
        try {
            const staged = execFileSync('git', ['diff', '--cached', '--name-only'], {
                cwd: repoRoot,
                encoding: 'utf-8',
                stdio: ['ignore', 'pipe', 'ignore'],
            })
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean);
            const modified = execFileSync('git', ['diff', '--name-only'], {
                cwd: repoRoot,
                encoding: 'utf-8',
                stdio: ['ignore', 'pipe', 'ignore'],
            })
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean);
            const combined = Array.from(new Set([...staged, ...modified])).filter((rel) => !SKIP_FILE_REGEX.test(rel.replace(/\\/g, '/')) && fs.existsSync(path.join(repoRoot, rel)));
            if (combined.length > 0) {
                return combined;
            }
        }
        catch {
            // Not a git repo or no diff — fall back to workspace file scan
        }
    }
    return collectWorkspaceFiles(repoRoot, repoRoot).filter((rel) => {
        // Skip local gitignored .env files so verify --all doesn't fail on a developer's ignored secrets
        const base = path.basename(rel);
        if (/^\.env(\..+)?$/i.test(base) && isGitIgnored(rel, repoRoot)) {
            return false;
        }
        return true;
    });
}
function findOrphanedReferences(repoRoot) {
    const orphans = [];
    const candidates = ['CLAUDE.md', 'AGENTS.md'];
    const pathRegex = /`((?:src|app|lib|mcp-server|supabase|tests|docs|scripts|public)\/[A-Za-z0-9._\-\[\]\/]+\.[a-zA-Z0-9]+)`/g;
    for (const docName of candidates) {
        const docPath = path.join(repoRoot, docName);
        if (!fs.existsSync(docPath))
            continue;
        let content = '';
        try {
            content = fs.readFileSync(docPath, 'utf-8');
        }
        catch {
            continue;
        }
        const seen = new Set();
        let match;
        while ((match = pathRegex.exec(content)) !== null) {
            const refPath = match[1];
            if (!refPath || refPath.includes('*') || seen.has(refPath))
                continue;
            seen.add(refPath);
            const targetFull = path.join(repoRoot, refPath);
            if (!fs.existsSync(targetFull)) {
                orphans.push({ source: docName, refPath });
            }
        }
    }
    return orphans;
}
export async function executeVerify(targetPath, options = {}) {
    const repoRoot = path.resolve(targetPath || process.cwd());
    const files = getTargetFiles(repoRoot, Boolean(options.all));
    const secretLeaks = [];
    const warnings = [];
    for (const relPath of files) {
        const fullPath = path.join(repoRoot, relPath);
        try {
            const stat = fs.statSync(fullPath);
            if (!stat.isFile() || stat.size > 500 * 1024)
                continue;
            const content = fs.readFileSync(fullPath, 'utf-8');
            const audit = sanitizeMcpTextWithAudit(content);
            if (audit.redactionsCount > 0) {
                secretLeaks.push({
                    file: relPath,
                    classes: audit.redactedClasses,
                    count: audit.redactionsCount,
                });
            }
        }
        catch {
            // Skip binary/unreadable files
        }
    }
    const orphanedRefs = findOrphanedReferences(repoRoot);
    const claudeExists = fs.existsSync(path.join(repoRoot, 'CLAUDE.md'));
    const cursorDir = path.join(repoRoot, '.cursor', 'rules');
    const hasMdcRules = fs.existsSync(cursorDir) &&
        fs.readdirSync(cursorDir).some((name) => name.endsWith('.mdc'));
    if (!claudeExists && !hasMdcRules) {
        warnings.push('No CLAUDE.md or .cursor/rules/*.mdc found. Run "gitcontextgen init" or "gitcontextgen sync".');
    }
    else if (claudeExists && !hasMdcRules) {
        warnings.push('CLAUDE.md exists without .cursor/rules/*.mdc. Run "gitcontextgen sync" to keep Cursor rules aligned.');
    }
    const passed = secretLeaks.length === 0;
    const report = {
        passed,
        repoRoot,
        scannedFilesCount: files.length,
        secretLeaks,
        orphanedRefs,
        warnings,
    };
    if (options.json) {
        console.log(JSON.stringify(report, null, 2));
    }
    else {
        console.log(`\n🛡️  GitContextGen AI Code Verification (${repoRoot})`);
        console.log(`   Scanned files: ${report.scannedFilesCount}`);
        if (secretLeaks.length > 0) {
            console.log(`   ❌ Secret leaks detected in ${secretLeaks.length} file(s):`);
            for (const leak of secretLeaks) {
                console.log(`      - ${leak.file} [${leak.classes.join(', ')}] (${leak.count} match(es))`);
            }
        }
        else {
            console.log('   ✅ Secret check passed: 0 credential leaks detected.');
        }
        if (orphanedRefs.length > 0) {
            console.log(`   ⚠️  Orphaned context path references (${orphanedRefs.length}):`);
            for (const orphan of orphanedRefs) {
                console.log(`      - ${orphan.source} references missing path "${orphan.refPath}"`);
            }
        }
        else {
            console.log('   ✅ Context path references verified clean.');
        }
        for (const warning of warnings) {
            console.log(`   ⚠️  ${warning}`);
        }
        console.log('');
    }
    return report;
}
