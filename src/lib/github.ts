import { GitHubFile } from './types';
import {
  sanitizeSecrets,
  safeSanitizeSecrets,
  safeSanitizeSecretsWithAudit,
  MAX_SCAN_FILE_SIZE_BYTES,
} from './sanitizer/engine';

export { sanitizeSecrets, safeSanitizeSecrets, MAX_SCAN_FILE_SIZE_BYTES };

export interface ParsedRepoUrl {
  owner: string;
  repo: string;
}

export const GITHUB_OWNER_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
export const GITHUB_REPO_REGEX = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const DEFAULT_FETCH_TIMEOUT_MS = 10000;

export function isValidGitHubOwner(owner: unknown): owner is string {
  return typeof owner === 'string' && GITHUB_OWNER_REGEX.test(owner);
}

export function isValidGitHubRepo(repo: unknown): repo is string {
  return (
    typeof repo === 'string' &&
    repo !== '.' &&
    repo !== '..' &&
    GITHUB_REPO_REGEX.test(repo)
  );
}

export function sanitizeRedirectPath(rawNext: string | null | undefined, fallback = '/dashboard'): string {
  if (!rawNext || typeof rawNext !== 'string') return fallback;
  const trimmed = rawNext.trim();
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  if (trimmed.includes(':') || trimmed.includes('\\') || /[\x00-\x1f\x7f]/.test(trimmed)) return fallback;
  try {
    const parsed = new URL(trimmed, 'https://example.invalid');
    if (parsed.origin !== 'https://example.invalid') return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number = 20000,
  errorMessage: string = 'Operation timed out'
): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err: any = new Error(errorMessage);
      err.status = 504;
      err.name = 'TimeoutError';
      reject(err);
    }, timeoutMs);
  });

  return Promise.race([
    promise.then((res) => {
      clearTimeout(timer);
      return res;
    }),
    timeoutPromise,
  ]);
}


export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS
): Promise<Response> {
  const signal = options.signal || AbortSignal.timeout(timeoutMs);
  return fetch(url, { ...options, signal });
}

export function parseGitHubUrl(url: string): ParsedRepoUrl | null {
  try {
    const cleaned = url.trim().replace(/\/$/, '');
    const regex = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^\/]+)\/([^\/]+)$|^([^\/]+)\/([^\/]+)$/i;
    const match = cleaned.match(regex);

    if (!match) return null;

    const owner = match[1] || match[3];
    let repo = match[2] || match[4];
    if (repo && repo.endsWith('.git')) {
      repo = repo.slice(0, -4);
    }

    if (owner && repo && isValidGitHubOwner(owner) && isValidGitHubRepo(repo)) {
      return { owner, repo };
    }
    return null;
  } catch {
    return null;
  }
}

export interface FetchRepoDetailsResult {
  owner: string;
  repo: string;
  defaultBranch: string;
  description: string;
  language: string;
  stars: number;
  fileTreeSummary: string;
  readmeContent: string;
  manifestContent: string;
  totalFiles: number;
  skippedFilesCount: number;
  sanitizedSecretsCount: number;
  sanitizedSecretTypes: string[];
  licenseSpdx: string | null;
  parsedDependencies: Record<string, string>;
  ecosystem: 'npm' | 'PyPI' | 'crates.io' | 'Go';
  recentCommits?: Array<{ message: string; author?: string; sha?: string; date?: string }>;
}

export async function fetchGitHubRepoDetails(
  owner: string,
  repo: string,
  userToken?: string
): Promise<FetchRepoDetailsResult> {
  void userToken;
  if (!isValidGitHubOwner(owner) || !isValidGitHubRepo(repo)) {
    throw new Error('Invalid GitHub repository owner or name.');
  }

  const encodedOwner = encodeURIComponent(owner);
  const encodedRepo = encodeURIComponent(repo);

  const headers: Record<string, string> = {
    'User-Agent': 'RepoPulse-AI-App',
    'Accept': 'application/vnd.github.v3+json',
  };

  // Public repository data is fetched strictly with the server-side GITHUB_TOKEN
  const activeToken = process.env.GITHUB_TOKEN;
  if (activeToken) {
    headers['Authorization'] = `Bearer ${activeToken}`;
  }

  // 1. Fetch Repository Info
  const repoRes = await fetchWithTimeout(`https://api.github.com/repos/${encodedOwner}/${encodedRepo}`, {
    headers,
    next: { revalidate: 3600 },
  });

  if (!repoRes.ok) {
    if (repoRes.status === 404) {
      throw new Error(`Private repositories aren't supported yet, or "${owner}/${repo}" was not found.`);
    }
    if (repoRes.status === 403 || repoRes.status === 429) {
      throw new Error(`GitHub API rate limit exceeded (${repoRes.status}). Please retry in a few minutes.`);
    }
    throw new Error(`Failed to fetch repository information (HTTP ${repoRes.status}).`);
  }

  const repoData = await repoRes.json();
  const defaultBranch = repoData.default_branch || 'main';
  const licenseSpdx: string | null = repoData.license?.spdx_id && repoData.license?.spdx_id !== 'NOASSERTION'
    ? repoData.license.spdx_id
    : null;

  const encodedBranch = encodeURIComponent(defaultBranch);

  // 2. Fetch Recursive Git Tree
  const treeUrl = `https://api.github.com/repos/${encodedOwner}/${encodedRepo}/git/trees/${encodedBranch}?recursive=1`;
  const treeRes = await withTimeout(
    fetchWithTimeout(treeUrl, { headers, next: { revalidate: 3600 } }, 18000),
    20000,
    'GitHub tree request timed out'
  );

  let fileTree: GitHubFile[] = [];
  if (treeRes.ok) {
    const treeData = await treeRes.json();
    fileTree = (treeData.tree || []) as GitHubFile[];
  } else if (treeRes.status === 403 || treeRes.status === 429) {
    throw new Error(`GitHub API rate limit exceeded (${treeRes.status}). Please retry in a few minutes.`);
  }

  // Filter out noisy directories
  const filteredTree = fileTree.filter(item => {
    const p = item.path;
    return !p.includes('node_modules/') &&
           !p.includes('.git/') &&
           !p.includes('.next/') &&
           !p.includes('dist/') &&
           !p.includes('build/') &&
           !p.includes('vendor/') &&
           !p.startsWith('.idea/') &&
           !p.startsWith('.vscode/');
  });

  const treeSummaryLines = filteredTree
    .slice(0, 300)
    .map(f => `${f.type === 'tree' ? '[DIR]' : '[FILE]'} ${f.path}`);
  
  if (filteredTree.length > 300) {
    treeSummaryLines.push(`... and ${filteredTree.length - 300} more files`);
  }

  // 3, 4, 5. Fetch README, Manifest, and Commits in parallel
  let readmeContent = '';
  let manifestContent = '';
  let parsedDependencies: Record<string, string> = {};
  let ecosystem: 'npm' | 'PyPI' | 'crates.io' | 'Go' = 'npm';
  let recentCommits: Array<{ message: string; author?: string; sha?: string; date?: string }> = [];

  const hasPkgJson = filteredTree.some(item => item.path === 'package.json');
  const hasReqs = filteredTree.some(item => item.path === 'requirements.txt' || item.path === 'pyproject.toml');
  const hasCargo = filteredTree.some(item => item.path === 'Cargo.toml');
  const hasGoMod = filteredTree.some(item => item.path === 'go.mod');

  const [readmeResult, manifestResult, commitsResult] = await Promise.allSettled([
    // A: README
    (async () => {
      try {
        const readmeRes = await fetchWithTimeout(
          `https://api.github.com/repos/${encodedOwner}/${encodedRepo}/readme`,
          { headers: { ...headers, Accept: 'application/vnd.github.v3.raw' }, next: { revalidate: 3600 } },
          6000
        );
        if (readmeRes.ok) return await readmeRes.text();
      } catch {}
      return '';
    })(),

    // B: Manifest
    (async () => {
      let content = '';
      let deps: Record<string, string> = {};
      let eco: 'npm' | 'PyPI' | 'crates.io' | 'Go' = 'npm';

      try {
        if (hasPkgJson) {
          const pkgRes = await fetchWithTimeout(
            `https://api.github.com/repos/${encodedOwner}/${encodedRepo}/contents/package.json`,
            { headers: { ...headers, Accept: 'application/vnd.github.v3.raw' }, next: { revalidate: 3600 } },
            6000
          );
          if (pkgRes.ok) {
            content = await pkgRes.text();
            try {
              const pkgJson = JSON.parse(content);
              deps = {
                ...(pkgJson.dependencies || {}),
                ...(pkgJson.devDependencies || {}),
              };
              eco = 'npm';
            } catch {}
          }
        } else if (hasReqs) {
          eco = 'PyPI';
          const reqRes = await fetchWithTimeout(
            `https://api.github.com/repos/${encodedOwner}/${encodedRepo}/contents/requirements.txt`,
            { headers: { ...headers, Accept: 'application/vnd.github.v3.raw' }, next: { revalidate: 3600 } },
            6000
          );
          if (reqRes.ok) {
            content = await reqRes.text();
            const lines = content.split('\n');
            for (const line of lines) {
              const trimmed = line.trim();
              if (trimmed && !trimmed.startsWith('#')) {
                const depName = trimmed.split(/[=<>~]/)[0].trim();
                if (depName) deps[depName] = '*';
              }
            }
          }
        } else if (hasCargo) {
          eco = 'crates.io';
          const cargoRes = await fetchWithTimeout(
            `https://api.github.com/repos/${encodedOwner}/${encodedRepo}/contents/Cargo.toml`,
            { headers: { ...headers, Accept: 'application/vnd.github.v3.raw' }, next: { revalidate: 3600 } },
            6000
          );
          if (cargoRes.ok) {
            content = await cargoRes.text();
          }
        } else if (hasGoMod) {
          eco = 'Go';
          const goRes = await fetchWithTimeout(
            `https://api.github.com/repos/${encodedOwner}/${encodedRepo}/contents/go.mod`,
            { headers: { ...headers, Accept: 'application/vnd.github.v3.raw' }, next: { revalidate: 3600 } },
            6000
          );
          if (goRes.ok) {
            content = await goRes.text();
          }
        }
      } catch {}

      return { content, deps, eco };
    })(),

    // C: Recent Commits
    (async () => {
      try {
        const commitsRes = await fetchWithTimeout(
          `https://api.github.com/repos/${encodedOwner}/${encodedRepo}/commits?per_page=10`,
          { headers, next: { revalidate: 3600 } },
          5000
        );
        if (commitsRes.ok) {
          const commitsData = await commitsRes.json();
          if (Array.isArray(commitsData)) {
            return commitsData.map((c: any) => ({
              message: c.commit?.message || '',
              author: c.commit?.author?.name,
              sha: c.sha ? c.sha.slice(0, 7) : undefined,
              date: c.commit?.author?.date,
            }));
          }
        }
      } catch {}
      return [];
    })(),
  ]);

  if (readmeResult.status === 'fulfilled' && readmeResult.value) {
    readmeContent = readmeResult.value;
  }
  if (manifestResult.status === 'fulfilled' && manifestResult.value) {
    manifestContent = manifestResult.value.content;
    parsedDependencies = manifestResult.value.deps;
    ecosystem = manifestResult.value.eco;
  }
  if (commitsResult.status === 'fulfilled' && commitsResult.value) {
    recentCommits = commitsResult.value;
  }

  // Apply secret sanitization with non-sensitive redaction telemetry
  const readmeAudit = safeSanitizeSecretsWithAudit(readmeContent, 'README.md');
  const manifestAudit = safeSanitizeSecretsWithAudit(manifestContent, 'manifest');
  const sanitizedSecretTypes = Array.from(
    new Set([...readmeAudit.redactedClasses, ...manifestAudit.redactedClasses])
  );

  return {
    owner,
    repo,
    defaultBranch,
    description: repoData.description || 'No description provided.',
    language: repoData.language || 'TypeScript/JavaScript',
    stars: repoData.stargazers_count || 0,
    fileTreeSummary: treeSummaryLines.join('\n'),
    readmeContent: readmeAudit.sanitizedText.slice(0, 3000),
    manifestContent: manifestAudit.sanitizedText.slice(0, 2000),
    totalFiles: filteredTree.length,
    skippedFilesCount: Math.max(0, fileTree.length - filteredTree.length),
    sanitizedSecretsCount: readmeAudit.redactionsCount + manifestAudit.redactionsCount,
    sanitizedSecretTypes,
    licenseSpdx,
    parsedDependencies,
    ecosystem,
    recentCommits,
  };
}
