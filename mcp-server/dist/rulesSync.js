import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
const fileHashes = new Map();
const writeLocks = new Set();
function getHash(content) {
    return crypto.createHash('sha256').update(content.trim()).digest('hex');
}
function stripSyncPreamble(text) {
    return text
        .replace(/^# .*\r?\n/, '')
        .replace(/^<!-- Synchronized from .* -->\r?\n?/gm, '')
        .replace(/^> \*\*Single Source of Truth\*\*:.*\r?\n?/gm, '')
        .replace(/^> Cursor agent rules are enforced globally.*\r?\n?/gm, '')
        .replace(/^> \*\*Cursor & Claude Interoperability\*\*:.*\r?\n?/gm, '')
        .trim();
}
function atomicWrite(filePath, content) {
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, content, 'utf-8');
    fs.renameSync(tmpPath, filePath);
}
/**
 * Extracts and preserves YAML frontmatter from a Cursor .mdc rule file
 */
export function parseMdcFrontmatter(content) {
    const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (!match) {
        return {
            frontmatter: '---\ndescription: Synchronized Project Rules & Architectural Guardrails\nglobs: *\nalwaysApply: true\n---',
            body: content.trim(),
            alwaysApply: true,
        };
    }
    const rawFrontmatter = match[1];
    const body = match[2].trim();
    // Replace any existing alwaysApply line cleanly instead of duplicating the YAML key
    let adjustedFrontmatter = rawFrontmatter;
    if (/^\s*alwaysApply\s*:/im.test(rawFrontmatter)) {
        adjustedFrontmatter = rawFrontmatter.replace(/^\s*alwaysApply\s*:.*$/im, 'alwaysApply: true');
    }
    else {
        adjustedFrontmatter = `${rawFrontmatter.trim()}\nalwaysApply: true`;
    }
    return {
        frontmatter: `---\n${adjustedFrontmatter.trim()}\n---`,
        body,
        alwaysApply: true,
    };
}
/**
 * Synchronizes rule specifications bidirectionally between CLAUDE.md and .cursor/rules/*.mdc
 */
export function synchronizeRules(workspaceDir, options) {
    const results = [];
    const claudePath = path.join(workspaceDir, 'CLAUDE.md');
    const cursorRulesDir = path.join(workspaceDir, '.cursor', 'rules');
    const mdcPath = path.join(cursorRulesDir, 'project-rules.mdc');
    const claudeExists = fs.existsSync(claudePath);
    const mdcExists = fs.existsSync(mdcPath);
    if (!claudeExists && !mdcExists) {
        return results;
    }
    const claudeContent = claudeExists ? fs.readFileSync(claudePath, 'utf-8') : '';
    const mdcContent = mdcExists ? fs.readFileSync(mdcPath, 'utf-8') : '';
    const claudeHash = claudeContent ? getHash(claudeContent) : '';
    const mdcHash = mdcContent ? getHash(mdcContent) : '';
    const prevClaudeHash = fileHashes.get(claudePath);
    const prevMdcHash = fileHashes.get(mdcPath);
    // When watching starts, record current hashes without overwriting user files
    if (options?.hydrateOnly) {
        if (claudeExists)
            fileHashes.set(claudePath, claudeHash);
        if (mdcExists)
            fileHashes.set(mdcPath, mdcHash);
        return results;
    }
    const writeClaudeToCursor = () => {
        if (!fs.existsSync(cursorRulesDir)) {
            fs.mkdirSync(cursorRulesDir, { recursive: true });
        }
        const currentMdc = mdcExists ? fs.readFileSync(mdcPath, 'utf-8') : '';
        const { frontmatter } = parseMdcFrontmatter(currentMdc);
        const cleanedBody = stripSyncPreamble(claudeContent);
        const updatedMdcContent = `${frontmatter}

# .cursor/rules/project-rules.mdc — Synchronized AI Guidelines

> **Single Source of Truth**: Synchronized bidirectionally with [CLAUDE.md](../../CLAUDE.md).
> Cursor agent rules are enforced globally via \`alwaysApply: true\`.

${cleanedBody}
`.trim();
        try {
            writeLocks.add(mdcPath);
            atomicWrite(mdcPath, updatedMdcContent);
            fileHashes.set(mdcPath, getHash(updatedMdcContent));
            fileHashes.set(claudePath, claudeHash);
            results.push({
                synchronized: true,
                sourceFile: claudePath,
                targetFile: mdcPath,
                direction: 'claude-to-cursor',
                timestamp: Date.now(),
            });
        }
        finally {
            setTimeout(() => writeLocks.delete(mdcPath), 250);
        }
    };
    const writeCursorToClaude = () => {
        const { body } = parseMdcFrontmatter(mdcContent);
        const cleanedBody = stripSyncPreamble(body);
        const updatedClaudeContent = `# CLAUDE.md - Development Guide & Invariants
<!-- Synchronized from .cursor/rules/project-rules.mdc with alwaysApply: true -->

> **Cursor & Claude Interoperability**: Synchronized with .cursor/rules/project-rules.mdc.

${cleanedBody}
`.trim();
        try {
            writeLocks.add(claudePath);
            atomicWrite(claudePath, updatedClaudeContent);
            fileHashes.set(claudePath, getHash(updatedClaudeContent));
            fileHashes.set(mdcPath, mdcHash);
            results.push({
                synchronized: true,
                sourceFile: mdcPath,
                targetFile: claudePath,
                direction: 'cursor-to-claude',
                timestamp: Date.now(),
            });
        }
        finally {
            setTimeout(() => writeLocks.delete(claudePath), 250);
        }
    };
    // On first run with both files present, respect the newer file by mtime
    if (prevClaudeHash === undefined && prevMdcHash === undefined && claudeExists && mdcExists) {
        const claudeMtime = fs.statSync(claudePath).mtimeMs;
        const mdcMtime = fs.statSync(mdcPath).mtimeMs;
        if (mdcMtime > claudeMtime && !writeLocks.has(claudePath)) {
            writeCursorToClaude();
        }
        else if (!writeLocks.has(mdcPath)) {
            writeClaudeToCursor();
        }
        return results;
    }
    if (claudeExists && claudeHash !== prevClaudeHash && !writeLocks.has(mdcPath)) {
        writeClaudeToCursor();
    }
    else if (mdcExists && mdcHash !== prevMdcHash && !writeLocks.has(claudePath)) {
        writeCursorToClaude();
    }
    return results;
}
/**
 * Starts an active file watcher monitoring CLAUDE.md and Cursor rules
 */
export function watchRules(workspaceDir, onSync) {
    // Record initial hashes without overwriting either file on startup
    synchronizeRules(workspaceDir, { hydrateOnly: true });
    const interval = setInterval(() => {
        try {
            const results = synchronizeRules(workspaceDir);
            if (results.length > 0 && onSync) {
                onSync(results);
            }
        }
        catch (err) {
            console.error('[Rules Sync Watcher Error]:', err);
        }
    }, 1000);
    return {
        stop: () => clearInterval(interval),
    };
}
