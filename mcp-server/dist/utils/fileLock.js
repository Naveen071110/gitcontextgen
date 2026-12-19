import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { execFileSync } from 'child_process';
export class GitStateConflictError extends Error {
    verification;
    constructor(message, verification) {
        super(message);
        this.name = 'GitStateConflictError';
        this.verification = verification;
    }
}
/**
 * Returns the directory used for GitContextGen lockfiles
 */
export function getLocksDirectory() {
    const locksDir = path.join(os.homedir(), '.gitcontextgen', 'locks');
    if (!fs.existsSync(locksDir)) {
        fs.mkdirSync(locksDir, { recursive: true });
    }
    return locksDir;
}
/**
 * Generates a deterministic lockfile path for a target file
 */
export function getLockFilePath(targetFilePath) {
    const resolved = path.resolve(targetFilePath);
    const hash = crypto.createHash('sha256').update(resolved).digest('hex').slice(0, 16);
    const safeName = path.basename(resolved).replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(getLocksDirectory(), `${safeName}.${hash}.lock`);
}
/**
 * Checks whether a given PID is still actively running on the operating system
 */
function isPidRunning(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (e) {
        return e.code === 'EPERM'; // Running under another user
    }
}
/**
 * Attempts to acquire an exclusive lock on a file with retries and stale lock reclamation
 */
export async function acquireFileLock(targetFilePath, options = {}) {
    const { timeoutMs = 5000, staleMs = 30000, agentId = `agent-${process.pid}-${Math.random().toString(36).slice(2, 8)}`, retryIntervalMs = 75, } = options;
    const resolved = path.resolve(targetFilePath);
    const lockPath = getLockFilePath(resolved);
    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
        try {
            const now = Date.now();
            const metadata = {
                pid: process.pid,
                agentId,
                targetFile: resolved,
                lockPath,
                acquiredAt: now,
                expiresAt: now + staleMs,
            };
            // Atomic exclusive creation ('wx' fails if file already exists)
            const fd = fs.openSync(lockPath, 'wx');
            try {
                fs.writeFileSync(fd, JSON.stringify(metadata, null, 2), 'utf-8');
            }
            finally {
                fs.closeSync(fd);
            }
            return metadata;
        }
        catch (err) {
            if (err.code === 'EEXIST') {
                // Lock exists: check if it is stale
                try {
                    const raw = fs.readFileSync(lockPath, 'utf-8');
                    const existingLock = JSON.parse(raw);
                    const isExpired = Date.now() > existingLock.expiresAt;
                    const isDead = !isPidRunning(existingLock.pid);
                    if (isExpired || isDead) {
                        // Reclaim stale lock safely
                        try {
                            fs.unlinkSync(lockPath);
                        }
                        catch {
                            // Concurrently reclaimed by another thread/process
                        }
                        continue;
                    }
                }
                catch {
                    // Lockfile corrupted or deleted in race
                    try {
                        fs.unlinkSync(lockPath);
                    }
                    catch { }
                    continue;
                }
                // Wait before next retry
                await new Promise((r) => setTimeout(r, retryIntervalMs));
            }
            else {
                throw err;
            }
        }
    }
    throw new Error(`[FileLock Timeout] Could not acquire exclusive lock on "${path.basename(resolved)}" within ${timeoutMs}ms. Another active agent session holds the lock.`);
}
/**
 * Releases an exclusive lockfile
 */
export function releaseFileLock(lock) {
    try {
        if (fs.existsSync(lock.lockPath)) {
            const raw = fs.readFileSync(lock.lockPath, 'utf-8');
            const existing = JSON.parse(raw);
            // Only delete if held by this process and agent
            if (existing.pid === process.pid && existing.agentId === lock.agentId) {
                fs.unlinkSync(lock.lockPath);
            }
        }
    }
    catch (err) {
        // Already removed or unlinked
    }
}
/**
 * Scoped helper to execute an operation inside an exclusive file lock
 */
export async function withFileLock(targetFilePath, operation, options = {}) {
    const lock = await acquireFileLock(targetFilePath, options);
    try {
        return await operation(lock);
    }
    finally {
        releaseFileLock(lock);
    }
}
/**
 * Computes a SHA-256 hash of a file's content, or null if the file does not exist
 */
export function computeFileContentHash(filePath) {
    try {
        if (!fs.existsSync(filePath))
            return null;
        const content = fs.readFileSync(filePath);
        return crypto.createHash('sha256').update(content).digest('hex');
    }
    catch {
        return null;
    }
}
/**
 * Captures a snapshot of the Git working tree state for intent verification
 */
export function recordGitWorkingState(targetFilePath, cwd = process.cwd()) {
    const resolved = path.resolve(cwd, targetFilePath);
    const fileHash = computeFileContentHash(resolved);
    let headCommit = 'unknown';
    let gitStatus = 'clean';
    try {
        headCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
            cwd,
            encoding: 'utf-8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
    }
    catch {
        headCommit = 'no-git-head';
    }
    try {
        const rel = path.relative(cwd, resolved).replace(/\\/g, '/');
        gitStatus = execFileSync('git', ['status', '--porcelain', '--', rel], {
            cwd,
            encoding: 'utf-8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
    }
    catch {
        gitStatus = 'untracked';
    }
    return {
        targetFile: resolved,
        headCommit,
        fileHash,
        gitStatus,
        timestamp: Date.now(),
    };
}
/**
 * Compares current working state against initial session state before finalizing writes
 */
export function verifyGitStateIntent(initialSnapshot, targetFilePath, cwd = process.cwd()) {
    const target = targetFilePath ? path.resolve(cwd, targetFilePath) : initialSnapshot.targetFile;
    const currentHash = computeFileContentHash(target);
    // 1. Check if the file was modified since session initiation
    if (initialSnapshot.fileHash !== currentHash) {
        let diffSummary = 'External modification detected between initial snapshot and write execution.';
        try {
            const rel = path.relative(cwd, target).replace(/\\/g, '/');
            const diffOutput = execFileSync('git', ['diff', '--', rel], {
                cwd,
                encoding: 'utf-8',
                stdio: ['ignore', 'pipe', 'ignore'],
            }).trim();
            if (diffOutput) {
                diffSummary = diffOutput.slice(0, 1000);
            }
        }
        catch { }
        return {
            clean: false,
            conflictReason: `Concurrent modification conflict: "${path.basename(target)}" was modified by another agent or external process after session start.`,
            currentHash,
            expectedHash: initialSnapshot.fileHash,
            diffSummary,
        };
    }
    return {
        clean: true,
        currentHash,
        expectedHash: initialSnapshot.fileHash,
    };
}
/**
 * Safely writes file content with exclusive locking, git-state intent verification, and atomic commit
 */
export async function safeWriteWithVerification(targetFilePath, newContent, initialSnapshot, options = {}) {
    return withFileLock(targetFilePath, async () => {
        const verification = verifyGitStateIntent(initialSnapshot, targetFilePath);
        if (!verification.clean && !options.force) {
            const warning = `[GitContextGen Merge Guard] Aborted write to "${path.basename(targetFilePath)}": ${verification.conflictReason}\nReconciliation required. Pass --force to override.`;
            throw new GitStateConflictError(warning, verification);
        }
        // Ensure directory exists
        const dir = path.dirname(targetFilePath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        // Atomic write: write to temp file then rename
        const tempPath = `${targetFilePath}.tmp.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
        fs.writeFileSync(tempPath, newContent, 'utf-8');
        try {
            fs.renameSync(tempPath, targetFilePath);
        }
        catch {
            // Fallback for filesystems that do not support atomic cross-rename
            fs.writeFileSync(targetFilePath, newContent, 'utf-8');
            try {
                fs.unlinkSync(tempPath);
            }
            catch { }
        }
        return {
            success: true,
            written: true,
            warning: verification.clean ? undefined : 'Written with --force override despite external modifications.',
        };
    }, {
        timeoutMs: options.lockTimeoutMs,
        agentId: options.agentId,
    });
}
/**
 * Reclaims orphaned or stale locks by inspecting active OS process IDs
 */
export function reclaimOrphanedLocks() {
    let reclaimed = 0;
    try {
        const dir = getLocksDirectory();
        if (!fs.existsSync(dir))
            return 0;
        const files = fs.readdirSync(dir);
        const now = Date.now();
        for (const file of files) {
            if (!file.endsWith('.lock'))
                continue;
            const fullPath = path.join(dir, file);
            try {
                const raw = fs.readFileSync(fullPath, 'utf-8');
                const meta = JSON.parse(raw);
                const isExpired = typeof meta.expiresAt === 'number' && now > meta.expiresAt;
                const isDead = typeof meta.pid === 'number' && !isPidRunning(meta.pid);
                if (isExpired || isDead) {
                    try {
                        fs.unlinkSync(fullPath);
                        reclaimed++;
                    }
                    catch { }
                }
            }
            catch {
                try {
                    fs.unlinkSync(fullPath);
                    reclaimed++;
                }
                catch { }
            }
        }
    }
    catch { }
    return reclaimed;
}
/**
 * Acquires an exclusive lock on a named resource using atomic fs.openSync(..., 'wx')
 */
export function acquireLock(lockName, optionsOrPid, timeoutMs) {
    let pid = process.pid;
    let timeout = 3000;
    let agentId = `agent-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    let staleMs = 30000;
    if (typeof optionsOrPid === 'number') {
        pid = optionsOrPid;
        if (typeof timeoutMs === 'number') {
            timeout = timeoutMs;
        }
    }
    else if (optionsOrPid && typeof optionsOrPid === 'object') {
        if (typeof optionsOrPid.pid === 'number')
            pid = optionsOrPid.pid;
        if (typeof optionsOrPid.agent === 'string')
            agentId = optionsOrPid.agent;
        if (typeof optionsOrPid.ttlMs === 'number')
            staleMs = optionsOrPid.ttlMs;
        if (typeof optionsOrPid.maxWaitMs === 'number')
            timeout = optionsOrPid.maxWaitMs;
    }
    const lockPath = getLockFilePath(lockName);
    const startTime = Date.now();
    reclaimOrphanedLocks();
    while (Date.now() - startTime <= timeout) {
        try {
            const now = Date.now();
            const metadata = {
                pid,
                agentId,
                targetFile: lockName,
                lockPath,
                acquiredAt: now,
                expiresAt: now + staleMs,
            };
            const fd = fs.openSync(lockPath, 'wx');
            try {
                fs.writeFileSync(fd, JSON.stringify(metadata, null, 2), 'utf-8');
            }
            finally {
                fs.closeSync(fd);
            }
            return true;
        }
        catch (err) {
            if (err.code === 'EEXIST') {
                try {
                    const raw = fs.readFileSync(lockPath, 'utf-8');
                    const existing = JSON.parse(raw);
                    const isExpired = typeof existing.expiresAt === 'number' && Date.now() > existing.expiresAt;
                    const isDead = typeof existing.pid === 'number' && !isPidRunning(existing.pid);
                    if (isExpired || isDead) {
                        try {
                            fs.unlinkSync(lockPath);
                            continue;
                        }
                        catch { }
                    }
                }
                catch {
                    try {
                        fs.unlinkSync(lockPath);
                        continue;
                    }
                    catch { }
                }
                const waitMs = 25;
                const endWait = Date.now() + waitMs;
                while (Date.now() < endWait) { }
            }
            else {
                return false;
            }
        }
    }
    return false;
}
/**
 * Releases an exclusive lock on a named resource
 */
export function releaseLock(lockName) {
    try {
        const lockPath = getLockFilePath(lockName);
        if (fs.existsSync(lockPath)) {
            fs.unlinkSync(lockPath);
            return true;
        }
        return false;
    }
    catch {
        return false;
    }
}
