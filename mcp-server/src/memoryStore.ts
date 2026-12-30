import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { sanitizeMcpText } from './sanitizer.js';

export type MemoryCategory = 'architecture' | 'bug_fix' | 'convention' | 'env_config';

export interface AgentMemory {
  id: string;
  repo_id: string;
  session_id?: string;
  category: MemoryCategory | string;
  memory_type?: string;
  topic: string;
  content: string;
  tags?: string;
  created_at: string;
  updated_at: string;
  commit_sha?: string;
  source_agent: string;
}

export interface RememberInput {
  repo_id?: string;
  session_id?: string;
  topic?: string;
  key?: string;
  decision_summary?: string;
  code_rationale?: string;
  content?: string;
  category?: MemoryCategory | string;
  memory_type?: string;
  tags?: string[];
  commit_sha?: string;
  source_agent?: string;
}

export interface RecallInput {
  repo_id?: string;
  query?: string;
  category?: string;
  limit?: number;
}

export interface MemoryStats {
  totalMemories: number;
  categories: Record<string, number>;
  lastUpdated?: string;
  dbPath: string;
  engine: 'node:sqlite' | 'fallback_json';
}

/**
 * Normalizes a repository path or identifier into a canonical repo_id
 */
export function normalizeRepoId(targetPath?: string): string {
  if (!targetPath || targetPath === '.' || targetPath === './') {
    return path.basename(process.cwd()).toLowerCase();
  }
  const cleaned = targetPath.trim().replace(/[\\/]+$/, '');

  // Explicit GitHub URL
  const ghUrlMatch = cleaned.match(/^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/i);
  if (ghUrlMatch) {
    return `${ghUrlMatch[1]}/${ghUrlMatch[2]}`.toLowerCase();
  }

  // Bare owner/repo identifier (only if not a local path / drive path / existing dir)
  const isLocalLike =
    cleaned.startsWith('/') ||
    cleaned.startsWith('./') ||
    cleaned.startsWith('../') ||
    cleaned.startsWith('~') ||
    /^[A-Za-z]:[\\/]/.test(cleaned) ||
    cleaned.includes('\\') ||
    fs.existsSync(cleaned);

  if (!isLocalLike) {
    const bareMatch = cleaned.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
    if (bareMatch) {
      return `${bareMatch[1]}/${bareMatch[2]}`.toLowerCase();
    }
  }

  return path.basename(path.resolve(cleaned)).toLowerCase();
}

/**
 * Returns the resolved directory for storing the local repository SQLite database
 */
export function getLocalMemoryDirectory(repoPath: string = process.cwd()): string {
  const dir = path.join(path.resolve(repoPath), '.gitcontextgen');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {}
  }
  return dir;
}

/**
 * Returns the resolved directory for global memory mirroring (~/.gitcontextgen)
 */
export function getGlobalMemoryDirectory(): string {
  const dir = path.join(os.homedir(), '.gitcontextgen');
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {}
  }
  return dir;
}

/**
 * Resolves the primary memory.db path
 */
export function getMemoryDbPath(repoPath: string = process.cwd()): string {
  try {
    const localDir = getLocalMemoryDirectory(repoPath);
    return path.join(localDir, 'memory.db');
  } catch {
    return path.join(getGlobalMemoryDirectory(), 'memory.db');
  }
}

// ============================================================================
// Driver Abstraction (node:sqlite -> JSON fallback)
// ============================================================================

interface DatabaseDriver {
  engine: 'node:sqlite' | 'fallback_json';
  exec(sql: string): void;
  run(sql: string, params: any[]): void;
  query<T = any>(sql: string, params: any[]): T[];
  close?(): void;
}

// Bounded per-dbPath driver & schema-initialization caches so long-lived
// multi-repo processes never cross-write repositories, never repeat DDL on
// steady-state queries, and never grow caches without bound.
interface InFlightInit {
  promise: Promise<DatabaseDriver>;
  cancelled: boolean;
}

const MAX_CACHED_STORES = 64;
const cachedDrivers = new Map<string, DatabaseDriver>();
const initializedPaths = new Set<string>();
const inFlightInitializations = new Map<string, InFlightInit>();

/**
 * Normalizes a database path without touching the filesystem (safe for paths
 * that do not exist yet). Lowercases on Windows where NTFS paths are
 * case-insensitive. Known limitation: symlink/junction aliases are not
 * dereferenced via realpathSync.
 */
function resolveCanonicalDbPath(dbPath: string): string {
  const resolved = path.resolve(dbPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function touchDriver(resolvedPath: string, driver: DatabaseDriver): void {
  cachedDrivers.delete(resolvedPath);
  cachedDrivers.set(resolvedPath, driver);
}

function evictOldestStoreIfFull(incomingPath: string): void {
  if (cachedDrivers.has(incomingPath)) return;
  while (cachedDrivers.size >= MAX_CACHED_STORES) {
    let victim: string | undefined;
    for (const candidate of cachedDrivers.keys()) {
      if (candidate !== incomingPath && !inFlightInitializations.has(candidate)) {
        victim = candidate;
        break;
      }
    }
    if (!victim) break;
    const d = cachedDrivers.get(victim);
    try { d?.close?.(); } catch {}
    cachedDrivers.delete(victim);
    initializedPaths.delete(victim);
  }
}

export function closeMemoryStore(dbPath?: string): void {
  if (dbPath) {
    const resolvedPath = resolveCanonicalDbPath(dbPath);
    const inflight = inFlightInitializations.get(resolvedPath);
    if (inflight) {
      inflight.cancelled = true;
      inFlightInitializations.delete(resolvedPath);
    }
    const d = cachedDrivers.get(resolvedPath);
    if (d) {
      try { d.close?.(); } catch {}
      cachedDrivers.delete(resolvedPath);
    }
    initializedPaths.delete(resolvedPath);
    return;
  }
  for (const inflight of inFlightInitializations.values()) {
    inflight.cancelled = true;
  }
  inFlightInitializations.clear();
  for (const [k, d] of cachedDrivers.entries()) {
    try { d.close?.(); } catch {}
    cachedDrivers.delete(k);
  }
  initializedPaths.clear();
}

export function closeAllMemoryStores(): void {
  closeMemoryStore();
}

process.once('exit', () => {
  closeAllMemoryStores();
});

async function getDatabaseDriver(
  dbPath: string,
  isCancelled?: () => boolean
): Promise<{ driver: DatabaseDriver; created: boolean }> {
  const resolvedPath = resolveCanonicalDbPath(dbPath);
  const cached = cachedDrivers.get(resolvedPath);
  if (cached) {
    touchDriver(resolvedPath, cached);
    return { driver: cached, created: false };
  }

  let sqliteModule: { DatabaseSync: new (path: string) => any } | null = null;
  try {
    // Dynamically import node:sqlite for Node 22+ ESM
    // @ts-expect-error node:sqlite types are unavailable in this Node.js version's @types set
    sqliteModule = await import('node:sqlite');
  } catch {
    // node:sqlite not available
  }

  if (isCancelled?.()) {
    throw new Error('Memory store was closed during initialization.');
  }

  // Re-check cache after await in case another caller populated it synchronously
  const cachedAfterImport = cachedDrivers.get(resolvedPath);
  if (cachedAfterImport) {
    touchDriver(resolvedPath, cachedAfterImport);
    return { driver: cachedAfterImport, created: false };
  }

  if (sqliteModule?.DatabaseSync) {
    let db: any = null;
    try {
      db = new sqliteModule.DatabaseSync(resolvedPath);
      const driver: DatabaseDriver = {
        engine: 'node:sqlite',
        exec: (sql: string) => db.exec(sql),
        run: (sql: string, params: any[]) => {
          const stmt = db.prepare(sql);
          stmt.run(...params);
        },
        query: <T = any>(sql: string, params: any[]): T[] => {
          const stmt = db.prepare(sql);
          return stmt.all(...params) as T[];
        },
        close: () => {
          try { db.close(); } catch {}
        },
      };
      if (isCancelled?.()) {
        driver.close?.();
        throw new Error('Memory store was closed during initialization.');
      }
      return { driver, created: true };
    } catch (err) {
      if (isCancelled?.()) {
        try { db?.close?.(); } catch {}
        throw err;
      }
      try { db?.close?.(); } catch {}
      // Fall through to JSON fallback when DatabaseSync fails to open
    }
  }

  if (isCancelled?.()) {
    throw new Error('Memory store was closed during initialization.');
  }

  // Resilient atomic JSON store fallback
  const jsonPath = resolvedPath.replace(/\.db$/, '.json');
  const writeJsonAtomic = (memories: AgentMemory[]) => {
    const dir = path.dirname(jsonPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${jsonPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(memories, null, 2), 'utf-8');
    fs.renameSync(tmpPath, jsonPath);
  };
  const readJsonSafe = (): AgentMemory[] => {
    if (!fs.existsSync(jsonPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      console.warn(`[MemoryStore JSON fallback] Could not parse ${jsonPath}:`, err instanceof Error ? err.message : err);
      return [];
    }
  };

  const driver: DatabaseDriver = {
    engine: 'fallback_json',
    exec: () => {},
    run: (sql: string, params: any[]) => {
      const upper = sql.trim().toUpperCase();
      const memories = readJsonSafe();
      if (upper.startsWith('INSERT')) {
        const [id, repo_id, session_id, category, memory_type, topic, content, tags, commit_sha, source_agent] = params;
        const now = new Date().toISOString();
        memories.push({
          id,
          repo_id,
          session_id: session_id ?? undefined,
          category,
          memory_type: memory_type ?? undefined,
          topic,
          content,
          tags: tags ?? undefined,
          commit_sha: commit_sha ?? undefined,
          created_at: now,
          updated_at: now,
          source_agent: source_agent || 'mcp_client',
        });
        writeJsonAtomic(memories);
      } else if (upper.startsWith('UPDATE')) {
        const [topic, content, category, updated_at, id, repo_id] = params;
        const idx = memories.findIndex((m) => m.id === id && m.repo_id === repo_id);
        if (idx >= 0) {
          memories[idx] = { ...memories[idx], topic, content, category, updated_at };
          writeJsonAtomic(memories);
        }
      } else if (upper.startsWith('DELETE')) {
        const [id, repo_id] = params;
        const next = memories.filter((m) => !(m.id === id && m.repo_id === repo_id));
        if (next.length !== memories.length) {
          writeJsonAtomic(next);
        }
      }
    },
    query: <T = any>(_sql: string, _params: any[]): T[] => {
      return readJsonSafe() as unknown as T[];
    },
    close: () => {},
  };

  return { driver, created: true };
}

/**
 * Initializes the SQLite agent_memories table and indexes once per resolved dbPath
 */
export async function initMemoryStore(repoPath: string = process.cwd()): Promise<DatabaseDriver> {
  // Fast-path: skip fs.existsSync/mkdirSync and DDL when this dbPath is already initialized
  const candidatePath = resolveCanonicalDbPath(path.join(path.resolve(repoPath), '.gitcontextgen', 'memory.db'));
  if (initializedPaths.has(candidatePath)) {
    const existing = cachedDrivers.get(candidatePath);
    if (existing) {
      touchDriver(candidatePath, existing);
      return existing;
    }
    initializedPaths.delete(candidatePath);
  }

  const resolvedPath = resolveCanonicalDbPath(getMemoryDbPath(repoPath));
  if (initializedPaths.has(resolvedPath)) {
    const existing = cachedDrivers.get(resolvedPath);
    if (existing) {
      touchDriver(resolvedPath, existing);
      return existing;
    }
    initializedPaths.delete(resolvedPath);
  }

  const pending = inFlightInitializations.get(resolvedPath);
  if (pending && !pending.cancelled) return pending.promise;

  const entry: InFlightInit = { promise: undefined as unknown as Promise<DatabaseDriver>, cancelled: false };
  const initPromise = (async () => {
    let openedDriver: DatabaseDriver | null = null;
    let ownsDriver = false;
    try {
      const result = await getDatabaseDriver(resolvedPath, () => entry.cancelled);
      openedDriver = result.driver;
      ownsDriver = result.created;

      if (entry.cancelled) {
        if (ownsDriver) {
          try { openedDriver.close?.(); } catch {}
        }
        throw new Error('Memory store was closed during initialization.');
      }

      if (initializedPaths.has(resolvedPath)) {
        const current = cachedDrivers.get(resolvedPath);
        if (current && current !== openedDriver) {
          if (ownsDriver) {
            try { openedDriver.close?.(); } catch {}
          }
          touchDriver(resolvedPath, current);
          return current;
        }
        touchDriver(resolvedPath, openedDriver);
        return openedDriver;
      }

      // Single synchronous critical section: DDL -> cancel check -> evict -> cache -> mark initialized.
      // Guarantees cachedDrivers and initializedPaths stay identical and strictly <= MAX_CACHED_STORES
      // even across 65+ simultaneous cold opens resolving in the same microtask turn.
      openedDriver.exec(`
        CREATE TABLE IF NOT EXISTS agent_memories (
          id TEXT PRIMARY KEY,
          repo_id TEXT NOT NULL,
          session_id TEXT,
          category TEXT NOT NULL,
          memory_type TEXT,
          topic TEXT NOT NULL,
          content TEXT NOT NULL,
          tags TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          commit_sha TEXT,
          source_agent TEXT DEFAULT 'mcp_client'
        );

        CREATE INDEX IF NOT EXISTS idx_repo_category ON agent_memories(repo_id, category);
        CREATE INDEX IF NOT EXISTS idx_repo_topic ON agent_memories(repo_id, topic);
      `);

      try { openedDriver.exec('ALTER TABLE agent_memories ADD COLUMN session_id TEXT;'); } catch {}
      try { openedDriver.exec('ALTER TABLE agent_memories ADD COLUMN memory_type TEXT;'); } catch {}
      try { openedDriver.exec('ALTER TABLE agent_memories ADD COLUMN tags TEXT;'); } catch {}
      try { openedDriver.exec('ALTER TABLE agent_memories ADD COLUMN commit_sha TEXT;'); } catch {}

      if (entry.cancelled) {
        if (ownsDriver) {
          try { openedDriver.close?.(); } catch {}
        }
        throw new Error('Memory store was closed during initialization.');
      }

      evictOldestStoreIfFull(resolvedPath);
      cachedDrivers.set(resolvedPath, openedDriver);
      initializedPaths.add(resolvedPath);
      return openedDriver;
    } catch (err) {
      if (ownsDriver && openedDriver) {
        try { openedDriver.close?.(); } catch {}
        if (cachedDrivers.get(resolvedPath) === openedDriver) {
          cachedDrivers.delete(resolvedPath);
        }
      }
      if (!entry.cancelled) {
        initializedPaths.delete(resolvedPath);
      }
      throw err;
    } finally {
      if (inFlightInitializations.get(resolvedPath) === entry) {
        inFlightInitializations.delete(resolvedPath);
      }
    }
  })();

  entry.promise = initPromise;
  inFlightInitializations.set(resolvedPath, entry);
  return initPromise;
}

/**
 * Explicit Memory Capture: Stores an architectural decision or convention into .gitcontextgen/memory.db
 */
export async function rememberMemory(input: RememberInput, repoPath: string = process.cwd()): Promise<AgentMemory> {
  const driver = await initMemoryStore(repoPath);
  const repo_id = input.repo_id || normalizeRepoId(repoPath);
  const id = 'mem_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex');
  const source_agent = sanitizeMcpText(input.source_agent || 'mcp_client').slice(0, 64);

  let formattedContent = input.content || '';
  if (input.decision_summary || input.code_rationale) {
    formattedContent = [
      input.decision_summary ? `### Decision\n${input.decision_summary}` : '',
      input.code_rationale ? `### Rationale\n${input.code_rationale}` : '',
      input.content ? `### Details\n${input.content}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  }
  const safeTags = Array.isArray(input.tags)
    ? input.tags.slice(0, 20).map((t) => sanitizeMcpText(String(t)).slice(0, 64))
    : undefined;
  if (safeTags && safeTags.length > 0) {
    formattedContent = formattedContent
      ? `${formattedContent}\n\nTags: ${safeTags.join(', ')}`
      : `Tags: ${safeTags.join(', ')}`;
  }

  const sanitizedContent = sanitizeMcpText(formattedContent);
  const category = input.category || input.memory_type || 'architecture';
  const memory_type = input.memory_type || category;
  const topic = sanitizeMcpText((input.topic || input.key || 'Agent Memory').trim()).slice(0, 200);
  const tagsStr = safeTags ? JSON.stringify(safeTags) : null;
  const session_id = input.session_id ? sanitizeMcpText(input.session_id).slice(0, 128) : null;
  const commit_sha = input.commit_sha ? sanitizeMcpText(input.commit_sha).slice(0, 64) : null;

  driver.run(
    `INSERT INTO agent_memories (id, repo_id, session_id, category, memory_type, topic, content, tags, commit_sha, source_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, repo_id, session_id, category, memory_type, topic, sanitizedContent, tagsStr, commit_sha, source_agent]
  );

  return {
    id,
    repo_id,
    session_id: session_id || undefined,
    category,
    memory_type,
    topic,
    content: sanitizedContent,
    tags: tagsStr || undefined,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    commit_sha: commit_sha || undefined,
    source_agent,
  };
}

/**
 * Updates an existing memory record strictly scoped to repo_id
 */
export async function updateMemory(
  id: string,
  updates: { topic?: string; content?: string; category?: MemoryCategory | string },
  repoId?: string,
  repoPath: string = process.cwd()
): Promise<boolean> {
  const canonicalRepoId = repoId || normalizeRepoId(repoPath);
  const existing = (await recallMemories({ repo_id: canonicalRepoId, limit: 50 }, repoPath)).find((m) => m.id === id);
  if (!existing) return false;

  const nextTopic = sanitizeMcpText((updates.topic ?? existing.topic).trim()).slice(0, 200);
  const nextContent = sanitizeMcpText(updates.content ?? existing.content);
  const nextCategory = updates.category ?? existing.category;
  const updatedAt = new Date().toISOString();

  // Re-acquire driver immediately before the synchronous UPDATE so an eviction
  // or closeMemoryStore() during the preceding await cannot yield a closed handle.
  const driver = await initMemoryStore(repoPath);
  driver.run(
    'UPDATE agent_memories SET topic = ?, content = ?, category = ?, updated_at = ? WHERE id = ? AND repo_id = ?',
    [nextTopic, nextContent, nextCategory, updatedAt, id, canonicalRepoId]
  );
  return true;
}

/**
 * Deletes a memory record strictly scoped to repo_id
 */
export async function deleteMemory(
  id: string,
  repoId?: string,
  repoPath: string = process.cwd()
): Promise<boolean> {
  const driver = await initMemoryStore(repoPath);
  const canonicalRepoId = repoId || normalizeRepoId(repoPath);
  driver.run('DELETE FROM agent_memories WHERE id = ? AND repo_id = ?', [id, canonicalRepoId]);
  return true;
}

/**
 * Lists stored agent memories with optional category and limit filters
 */
export async function listMemories(
  input: { repo_id?: string; category?: string; limit?: number } = {},
  repoPath: string = process.cwd()
): Promise<AgentMemory[]> {
  return recallMemories(input, repoPath);
}

/**
 * Memory Retrieval: Searches agent memories with sub-millisecond SQLite index latency
 */
export async function recallMemories(input: RecallInput, repoPath: string = process.cwd()): Promise<AgentMemory[]> {
  const driver = await initMemoryStore(repoPath);
  const repo_id = input.repo_id || normalizeRepoId(repoPath);
  const limit = Math.min(Math.max(input.limit || 10, 1), 50);

  if (driver.engine === 'fallback_json') {
    const all = driver.query<AgentMemory>('', []);
    return all
      .filter((m) => {
        if (m.repo_id !== repo_id) return false;
        if (input.category && m.category !== input.category) return false;
        if (input.query) {
          const q = input.query.toLowerCase();
          return m.topic.toLowerCase().includes(q) || m.content.toLowerCase().includes(q);
        }
        return true;
      })
      .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
      .slice(0, limit);
  }

  let sql = 'SELECT * FROM agent_memories WHERE repo_id = ?';
  const params: any[] = [repo_id];

  if (input.category) {
    sql += ' AND category = ?';
    params.push(input.category);
  }

  if (input.query && input.query.trim().length > 0) {
    sql += ' AND (topic LIKE ? OR content LIKE ?)';
    const searchPattern = `%${input.query.trim()}%`;
    params.push(searchPattern, searchPattern);
  }

  sql += ' ORDER BY updated_at DESC LIMIT ?';
  params.push(limit);

  return driver.query<AgentMemory>(sql, params);
}

/**
 * Auto-Capture: Logs git commit message summaries automatically during tool executions
 */
export async function autoCaptureCommit(repoId: string, commitMsg: string, author?: string, repoPath: string = process.cwd()): Promise<boolean> {
  const shortLine = sanitizeMcpText(commitMsg.split('\n')[0].slice(0, 120));
  const fullTopic = `Git Commit: ${shortLine}`;
  const existing = await recallMemories({ repo_id: repoId, query: fullTopic, limit: 20 }, repoPath);
  if (existing.some((m) => m.topic === fullTopic)) return false;

  await rememberMemory({
    repo_id: repoId,
    category: commitMsg.includes('fix') ? 'bug_fix' : 'convention',
    topic: fullTopic,
    decision_summary: commitMsg,
    code_rationale: `Automated git commit capture by ${sanitizeMcpText(author || 'developer')}.`,
    source_agent: 'auto_git_observer',
  }, repoPath);
  return true;
}

/**
 * Auto-Capture: Logs dependency modifications (deduplicated by exact topic)
 */
export async function autoCaptureDependencyUpdate(repoId: string, depName: string, version: string, repoPath: string = process.cwd()): Promise<boolean> {
  const fullTopic = sanitizeMcpText(`Dependency Tracked: ${depName}@${version}`);
  const existing = await recallMemories({ repo_id: repoId, query: fullTopic, limit: 20 }, repoPath);
  if (existing.some((m) => m.topic === fullTopic)) return false;

  await rememberMemory({
    repo_id: repoId,
    category: 'env_config',
    topic: fullTopic,
    decision_summary: `Added or verified dependency package boundary.`,
    code_rationale: `Enforces locked manifest boundaries.`,
    source_agent: 'auto_manifest_observer',
  }, repoPath);
  return true;
}

/**
 * Auto-Capture: Logs AST rule modifications
 */
export async function autoCaptureRuleUpdate(repoId: string, ruleName: string, summary: string, repoPath: string = process.cwd()): Promise<void> {
  await rememberMemory({
    repo_id: repoId,
    category: 'architecture',
    topic: `Architecture Rule Enforced: ${ruleName}`,
    decision_summary: summary,
    code_rationale: `Generated via GitContextGen AST Scanner.`,
    source_agent: 'auto_rules_observer',
  }, repoPath);
}

/**
 * Computes memory statistics for UI badges and diagnostics
 */
export async function getMemoryStats(repoId?: string, repoPath: string = process.cwd()): Promise<MemoryStats> {
  const dbPath = getMemoryDbPath(repoPath);
  const driver = await initMemoryStore(repoPath);
  const canonicalRepoId = repoId || normalizeRepoId(repoPath);

  const categories: Record<string, number> = {
    architecture: 0,
    bug_fix: 0,
    convention: 0,
    env_config: 0,
  };

  if (driver.engine === 'fallback_json') {
    const all = driver
      .query<AgentMemory>('', [])
      .filter((m) => m.repo_id === canonicalRepoId)
      .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
    for (const m of all) {
      categories[m.category] = (categories[m.category] || 0) + 1;
    }
    return {
      totalMemories: all.length,
      categories,
      lastUpdated: all[0]?.updated_at,
      dbPath,
      engine: driver.engine,
    };
  }

  const rows = driver.query<{ category: string; cnt: number }>(
    'SELECT category, COUNT(*) AS cnt FROM agent_memories WHERE repo_id = ? GROUP BY category',
    [canonicalRepoId]
  );
  let totalMemories = 0;
  for (const r of rows) {
    const c = Number(r.cnt) || 0;
    categories[r.category] = c;
    totalMemories += c;
  }
  const latestRows = driver.query<{ latest: string | null }>(
    'SELECT MAX(updated_at) AS latest FROM agent_memories WHERE repo_id = ?',
    [canonicalRepoId]
  );

  return {
    totalMemories,
    categories,
    lastUpdated: latestRows[0]?.latest || undefined,
    dbPath,
    engine: driver.engine,
  };
}
