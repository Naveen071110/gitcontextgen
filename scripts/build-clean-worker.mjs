#!/usr/bin/env node
/**
 * Clean isolated OpenNext Cloudflare production build helper (fail-closed).
 *
 * Prevents @opennextjs/cloudflare compileEnvFiles() from embedding local
 * .env / .env.local private runtime secrets into .open-next/cloudflare/next-env.mjs.
 *
 * Guarantees:
 *   1. Extracts exact committed Git commit (`git archive`, flag-injection safe) into a
 *      fresh temporary workspace outside the repository (zero .env*, .wrangler, scratch,
 *      or dirty files), using an explicit OS `tar` path with `shell: false`.
 *   2. Installs exact pinned dependencies via `npm ci` inside the temporary workspace
 *      using direct Node-tree `npm-cli.js` with `shell: false` (zero outside symlinks).
 *   3. Builds with an explicit allowlisted child environment containing only:
 *      NEXT_PUBLIC_APP_URL, NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY
 *      (from process.env or .env.production — never .env.local unless explicitly allowed),
 *      PAYMENTS_ENABLED=false, CHANGELOG_ENABLED=false, NODE_ENV=production,
 *      NEXT_TELEMETRY_DISABLED=1 (+ minimal OS vars).
 *   4. Writes deterministic `<tempWorkspace>/build-provenance.json` (outside `.open-next/`)
 *      binding commitSha, targetRef, sourceBranch, buildHelperSha256, lockfileSha256,
 *      packageJsonSha256, toolVersions, buildId, sorted per-file SHA-256 manifest, and
 *      manifestSha256.
 *   5. Verifies fail-closed across ALL files inside `.open-next/` (text, maps, compressed
 *      .gz/.br decompressed in memory, and raw binary files):
 *      - zero .env* files (except .env.example) outside node_modules in temp workspace
 *      - next-env.mjs matches exact 3-line empty export contract
 *      - zero secret-regex hits, zero TypeSafe refs, zero private env values (raw, base64,
 *        URL-encoded, and hex forms) checked purely in memory — NEVER prints values,
 *        hashes of secrets, prefixes, or snippets
 *      - zero FOUNDER_TEST_USER_IDS token leaks (when configured in env)
 *      - zero local user/repo/temp path exposure in public assets (server trace paths reported)
 *      - baked public Supabase URL / APP_URL / anon key present without placeholders,
 *        and anon key JWT payload (if JWT) verified NOT to carry role="service_role"
 *      - middleware test-header DCE confirmed and /api/analyze 405 + CSP + founder gate present
 *   6. `--scan-only <dir>` refuses any unprovenanced, stale, mismatched-ref, mismatched-helper,
 *      mismatched-lockfile, or byte-altered directory before re-running full scans.
 *
 * Usage:
 *   node scripts/build-clean-worker.mjs [--ref HEAD] [--expected-sha <sha40>] [--allow-local-public-env] [--cleanup]
 *   node scripts/build-clean-worker.mjs --scan-only <existingTempWorkspace> [--ref HEAD] [--expected-sha <sha40>] [--cleanup]
 *
 * Does NOT deploy, modify Cloudflare, or alter local .env* files.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = process.cwd();
const PROVENANCE_FILENAME = 'build-provenance.json';
const PROVENANCE_SCHEMA_VERSION = 1;
const MAX_DECOMPRESS_BYTES = 64 * 1024 * 1024;

const args = process.argv.slice(2);
function getFlagValue(name) {
  const idx = args.indexOf(name);
  if (idx === -1) return null;
  const val = args[idx + 1];
  if (!val || val.startsWith('--')) {
    console.error(`FAIL: Flag ${name} requires a value.`);
    process.exit(1);
  }
  return val;
}

const TARGET_REF = getFlagValue('--ref') || 'HEAD';
const EXPECTED_SHA = getFlagValue('--expected-sha');
const ALLOW_LOCAL_PUBLIC_ENV = args.includes('--allow-local-public-env');
const CLEANUP_AFTER = args.includes('--cleanup');
const scanOnlyArg = getFlagValue('--scan-only');
const SCAN_ONLY_DIR = scanOnlyArg ? path.resolve(scanOnlyArg) : null;

if (TARGET_REF.startsWith('-')) {
  console.error('FAIL: --ref must not begin with "-".');
  process.exit(1);
}
if (EXPECTED_SHA && !/^[0-9a-f]{40}$/i.test(EXPECTED_SHA)) {
  console.error('FAIL: --expected-sha must be a 40-character hexadecimal Git commit SHA.');
  process.exit(1);
}

// Exact sentinel matching only (never unanchored substrings that could skip real secrets)
const EXACT_PLACEHOLDER_VALUES = new Set([
  'i will add these later',
  'your_dodo_webhook_secret_here',
  'your_dodo_api_key_here',
  'placeholder',
]);

const ALLOWED_PUBLIC_KEYS = [
  'NEXT_PUBLIC_APP_URL',
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
];

const NON_SECRET_ALLOWLIST = new Set([
  ...ALLOWED_PUBLIC_KEYS,
  'NODE_ENV',
  'PAYMENTS_ENABLED',
  'CHANGELOG_ENABLED',
  'DODO_PAYMENTS_ENVIRONMENT',
  'DODO_PAYMENTS_RETURN_URL',
  'NEXT_PUBLIC_DODO_MODE',
  'RESEND_FROM_EMAIL',
  'EMAIL_FROM',
]);

const KNOWN_PRIVATE_KEYS = [
  'DEEPSEEK_API_KEY',
  'GITHUB_TOKEN',
  'RESEND_API_KEY',
  'DODO_PAYMENTS_API_KEY',
  'DODO_PAYMENTS_WEBHOOK_KEY',
  'DODO_PAYMENTS_WEBHOOK_SECRET',
  'DODO_WEBHOOK_SECRET',
  'SUPABASE_SERVICE_ROLE_KEY',
  'FOUNDER_TEST_USER_IDS',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'CLOUDFLARE_TURNSTILE_SECRET_KEY',
  'GITHUB_WEBHOOK_SECRET',
  'GEMINI_API_KEY',
  'TYPESAFE_API_KEY',
];

const SECRET_REGEXES = [
  ['private_key_block', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['sk_key', /sk-(?:ant-|proj-)?[0-9a-zA-Z]{32,}/],
  ['github_token', /(?:ghp|gho|ghu|ghs|ghr)_[0-9a-zA-Z]{36}|github_pat_[0-9a-zA-Z]{22}_[0-9a-zA-Z]{59}/],
  ['aws_access_key', /AKIA[0-9A-Z]{16}/],
  ['google_api_key', /AIza[0-9A-Za-z_-]{35}/],
  ['slack_token', /xox[baprs]-[0-9A-Za-z-]{10,}/],
  ['resend_key', /\bre_[0-9A-Za-z_]{20,}/],
  ['dodo_live_key', /dodo_live_[0-9A-Za-z_-]{16,}/],
  ['service_role_claim', /"role"\s*:\s*"service_role"/],
  ['typesafe_ref', /typesafe|TYPESAFE_API_KEY|\.env\.typesafe/i],
];

const EXACT_EMPTY_NEXT_ENV_RE =
  /^export const production = \{\};\r?\nexport const development = \{\};\r?\nexport const test = \{\};\r?\n?$/;

const TEXT_SCAN_EXT_RE = /\.(js|mjs|cjs|ts|mts|cts|json|map|css|html|txt|rsc|xml|svg)$/i;
const COMPRESSED_EXT_RE = /\.(gz|br)$/i;
const SOURCE_MAP_EXT_RE = /\.map$/i;

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

function toPosixRel(rootDir, filePath) {
  return path.relative(rootDir, filePath).split(path.sep).join('/');
}

function parseEnvFileMap(filePath) {
  const map = new Map();
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return map;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    let trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('export ')) trimmed = trimmed.slice('export '.length).trim();
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (/^[A-Z][A-Z0-9_]*$/.test(key)) {
      map.set(key, val);
    }
  }
  return map;
}

function isExactPlaceholder(val) {
  return EXACT_PLACEHOLDER_VALUES.has(val.trim().toLowerCase());
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function checkAnonKeyNotServiceRole(anonKey) {
  const parts = anonKey.split('.');
  if (parts.length !== 3) return { isJwt: false, isServiceRole: false };
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    return { isJwt: true, isServiceRole: payload?.role === 'service_role' };
  } catch {
    return { isJwt: false, isServiceRole: false };
  }
}

function resolveNpmCliJs() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.resolve(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  const fromNodeTree = candidates.find((p) => fs.existsSync(p));
  if (fromNodeTree) return { path: fromNodeTree, source: 'node_install_tree' };
  if (process.env.npm_execpath && path.basename(process.env.npm_execpath) === 'npm-cli.js' && fs.existsSync(process.env.npm_execpath)) {
    return { path: process.env.npm_execpath, source: 'npm_execpath' };
  }
  return null;
}

function resolveTarExecutable() {
  const candidates = process.platform === 'win32'
    ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')]
    : ['/usr/bin/tar', '/bin/tar'];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function readPackageVersionSafe(pkgJsonPath) {
  try {
    return JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')).version || null;
  } catch {
    return null;
  }
}

function buildNeedleVariants(val) {
  const variants = [{ encoding: 'raw', text: val, buf: Buffer.from(val, 'utf8') }];
  const b64 = Buffer.from(val, 'utf8').toString('base64');
  if (b64.length >= 16) {
    variants.push({ encoding: 'base64', text: b64, buf: Buffer.from(b64, 'utf8') });
    const b64NoPad = b64.replace(/=+$/, '');
    if (b64NoPad !== b64 && b64NoPad.length >= 16) {
      variants.push({ encoding: 'base64_nopad', text: b64NoPad, buf: Buffer.from(b64NoPad, 'utf8') });
    }
  }
  const urlEnc = encodeURIComponent(val);
  if (urlEnc !== val && urlEnc.length >= 12) {
    variants.push({ encoding: 'url_encoded', text: urlEnc, buf: Buffer.from(urlEnc, 'utf8') });
  }
  const hex = Buffer.from(val, 'utf8').toString('hex');
  if (val.length >= 12 && hex.length >= 24) {
    variants.push({ encoding: 'hex', text: hex, buf: Buffer.from(hex, 'utf8') });
  }
  return variants;
}

function loadAllowlistedPublicVars() {
  const prodEnv = parseEnvFileMap(path.join(REPO_ROOT, '.env.production'));
  const localEnv = ALLOW_LOCAL_PUBLIC_ENV
    ? parseEnvFileMap(path.join(REPO_ROOT, '.env.local'))
    : new Map();
  const resolved = {};
  const sources = {};
  for (const key of ALLOWED_PUBLIC_KEYS) {
    if (process.env[key] && process.env[key].trim()) {
      resolved[key] = process.env[key].trim();
      sources[key] = 'process.env';
    } else if (prodEnv.get(key)) {
      resolved[key] = prodEnv.get(key);
      sources[key] = '.env.production (key-allowlisted in memory)';
    } else if (ALLOW_LOCAL_PUBLIC_ENV && localEnv.get(key)) {
      resolved[key] = localEnv.get(key);
      sources[key] = '.env.local (explicit --allow-local-public-env, key-allowlisted in memory)';
    }
  }
  return { resolved, sources };
}

function loadPrivateValuesForMemoryScanOnly() {
  const entries = [];
  const skippedPlaceholders = [];
  const founderIdTokens = [];
  const seen = new Set();

  function addEntry(source, key, val) {
    if (!val || val.length < 10) return;
    if (isExactPlaceholder(val)) {
      skippedPlaceholders.push(`${source}:${key}`);
      return;
    }
    const dedupeKey = `${key}\0${val}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    entries.push({ source, key, val, needles: buildNeedleVariants(val) });
    if (key === 'FOUNDER_TEST_USER_IDS') {
      for (const tok of val.split(',').map((s) => s.trim()).filter((s) => s.length >= 10)) {
        if (!founderIdTokens.includes(tok)) founderIdTokens.push(tok);
      }
    }
  }

  for (const rel of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    const envMap = parseEnvFileMap(path.join(REPO_ROOT, rel));
    for (const [key, val] of envMap.entries()) {
      if (NON_SECRET_ALLOWLIST.has(key)) continue;
      addEntry(rel, key, val);
    }
  }

  for (const key of KNOWN_PRIVATE_KEYS) {
    if (process.env[key]) addEntry('process.env', key, process.env[key]);
  }

  return { entries, skippedPlaceholders, founderIdTokens };
}

function buildLocalPathNeedles(tempRoot) {
  const rawPaths = new Set([
    REPO_ROOT,
    path.resolve(REPO_ROOT),
    os.homedir(),
    path.resolve(tempRoot),
  ]);
  const needles = new Set();
  for (const p of rawPaths) {
    if (!p || p.length < 6) continue;
    needles.add(p);
    needles.add(p.replace(/\\/g, '\\\\'));
    needles.add(p.replace(/\\/g, '/'));
  }
  return [...needles].map((s) => s.toLowerCase());
}

function buildArtifactManifest(openNextDir) {
  const files = walkFiles(openNextDir)
    .map((full) => {
      const rel = toPosixRel(openNextDir, full);
      const buf = fs.readFileSync(full);
      return { path: rel, size: buf.length, sha256: sha256Buffer(buf) };
    })
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifestSha256 = sha256Buffer(Buffer.from(JSON.stringify(files), 'utf8'));
  return { files, manifestSha256 };
}

function getCommittedFileSha256(commitSha, repoRelPath) {
  const buf = execFileSync('git', ['show', `${commitSha}:${repoRelPath}`], {
    cwd: REPO_ROOT,
    maxBuffer: 20 * 1024 * 1024,
  });
  return sha256Buffer(buf);
}

function removeTempWorkspaceSafely(dirPath) {
  const tmpPrefix = path.resolve(os.tmpdir()) + path.sep;
  const resolved = path.resolve(dirPath);
  if (!resolved.startsWith(tmpPrefix) || !path.basename(resolved).startsWith('gcg-clean-build-')) {
    throw new Error(`Refusing to remove unexpected path: ${resolved}`);
  }
  fs.rmSync(resolved, { recursive: true, force: true });
  return !fs.existsSync(resolved);
}

function main() {
  const buildHelperSha256 = sha256File(SCRIPT_PATH);
  const commitSha = execFileSync('git', ['rev-parse', '--verify', `${TARGET_REF}^{commit}`], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();
  const sourceBranch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();

  if (EXPECTED_SHA && commitSha.toLowerCase() !== EXPECTED_SHA.toLowerCase()) {
    console.error(`FAIL: Resolved commit ${commitSha} does not match --expected-sha ${EXPECTED_SHA}`);
    process.exit(1);
  }

  const repoCommitLockfileSha256 = getCommittedFileSha256(commitSha, 'package-lock.json');
  const repoCommitPackageJsonSha256 = getCommittedFileSha256(commitSha, 'package.json');

  const { resolved: publicVars, sources: publicSources } = loadAllowlistedPublicVars();
  const missingPublic = ALLOWED_PUBLIC_KEYS.filter((k) => !publicVars[k]);
  if (missingPublic.length > 0) {
    console.error('FAIL: Missing required allowlisted public build vars:', missingPublic.join(', '));
    process.exit(1);
  }
  if (/placeholder\.supabase\.co/i.test(publicVars.NEXT_PUBLIC_SUPABASE_URL)) {
    console.error('FAIL: NEXT_PUBLIC_SUPABASE_URL points to placeholder.');
    process.exit(1);
  }
  const anonJwtCheck = checkAnonKeyNotServiceRole(publicVars.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  if (anonJwtCheck.isServiceRole) {
    console.error('FAIL: NEXT_PUBLIC_SUPABASE_ANON_KEY carries role="service_role" — refusing build.');
    process.exit(1);
  }

  let tempRoot = SCAN_ONLY_DIR;
  let tempEnvFiles = [];
  let provenance = null;
  let provenanceErrors = [];
  let npmCliInfo = null;
  let tarExe = null;
  let toolVersions = {
    node: process.version,
    npm: null,
    next: null,
    openNextCloudflare: null,
    platform: process.platform,
    arch: process.arch,
  };
  let buildCompletedAtUtc = null;

  if (SCAN_ONLY_DIR) {
    const openNextCheckDir = path.join(SCAN_ONLY_DIR, '.open-next');
    const provPath = path.join(SCAN_ONLY_DIR, PROVENANCE_FILENAME);
    if (!fs.existsSync(openNextCheckDir)) {
      console.error('FAIL: --scan-only directory is missing .open-next:', SCAN_ONLY_DIR);
      process.exit(1);
    }
    if (!fs.existsSync(provPath)) {
      console.error(`FAIL: --scan-only refused — missing ${PROVENANCE_FILENAME} (unprovenanced or stale directory).`);
      process.exit(1);
    }
    try {
      provenance = JSON.parse(fs.readFileSync(provPath, 'utf8'));
    } catch {
      console.error(`FAIL: --scan-only refused — invalid JSON in ${PROVENANCE_FILENAME}.`);
      process.exit(1);
    }

    if (provenance.schemaVersion !== PROVENANCE_SCHEMA_VERSION) provenanceErrors.push('schema_version_mismatch');
    if (provenance.commitSha !== commitSha) provenanceErrors.push('commit_sha_mismatch');
    if (provenance.buildHelperSha256 !== buildHelperSha256) provenanceErrors.push('build_helper_sha256_mismatch');
    if (provenance.lockfileSha256 !== repoCommitLockfileSha256) provenanceErrors.push('lockfile_sha256_mismatch');
    if (provenance.packageJsonSha256 !== repoCommitPackageJsonSha256) provenanceErrors.push('package_json_sha256_mismatch');

    const diskBuildIdPath = path.join(openNextCheckDir, 'assets', 'BUILD_ID');
    const diskBuildId = fs.existsSync(diskBuildIdPath) ? fs.readFileSync(diskBuildIdPath, 'utf8').trim() : null;
    if (!diskBuildId || provenance.buildId !== diskBuildId) provenanceErrors.push('build_id_mismatch');

    const currentManifest = buildArtifactManifest(openNextCheckDir);
    if (!Array.isArray(provenance.artifactFiles) || currentManifest.files.length !== provenance.artifactFiles.length) {
      provenanceErrors.push('artifact_file_count_mismatch');
    } else if (currentManifest.manifestSha256 !== provenance.manifestSha256) {
      provenanceErrors.push('artifact_manifest_sha256_mismatch');
    }

    if (provenanceErrors.length > 0) {
      console.error(JSON.stringify({
        event: 'scan_only_provenance_rejected',
        status: 'FAIL',
        tempWorkspace: SCAN_ONLY_DIR,
        expectedCommitSha: commitSha,
        recordedCommitSha: provenance.commitSha ?? null,
        provenanceErrors,
      }, null, 2));
      process.exit(1);
    }

    toolVersions = provenance.toolVersions || toolVersions;
    buildCompletedAtUtc = provenance.buildCompletedAtUtc || null;

    tempEnvFiles = walkFiles(tempRoot).filter((f) => {
      if (f.includes(`${path.sep}node_modules${path.sep}`)) return false;
      const base = path.basename(f);
      return base.startsWith('.env') && base !== '.env.example';
    });
    if (tempEnvFiles.length > 0) {
      console.error('FAIL: Unexpected .env* files found in clean workspace:', tempEnvFiles.map((f) => path.relative(tempRoot, f)));
      process.exit(1);
    }
  } else {
    npmCliInfo = resolveNpmCliJs();
    if (!npmCliInfo) {
      console.error('FAIL: Could not locate npm-cli.js (refusing shell: true fallback).');
      process.exit(1);
    }
    tarExe = resolveTarExecutable();
    if (!tarExe) {
      console.error('FAIL: Could not locate explicit OS tar executable (refusing PATH lookup).');
      process.exit(1);
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    tempRoot = path.join(os.tmpdir(), `gcg-clean-build-${commitSha.slice(0, 7)}-${stamp}`);
    fs.mkdirSync(tempRoot, { recursive: true });

    console.log(JSON.stringify({
      event: 'clean_build_start',
      targetRef: TARGET_REF,
      commitSha,
      sourceBranch,
      buildHelperSha256,
      lockfileSha256: repoCommitLockfileSha256,
      tempWorkspace: tempRoot,
      npmCliSource: npmCliInfo.source,
      tarExecutable: tarExe,
      nodeModulesMode: 'npm_ci_shell_false',
      allowlistedVarSources: publicSources,
      explicitFlags: { PAYMENTS_ENABLED: 'false', CHANGELOG_ENABLED: 'false' },
    }));

    // 1. Extract exact committed files via git archive + explicit OS tar (shell: false)
    const archiveTar = path.join(os.tmpdir(), `gcg-src-${commitSha.slice(0, 7)}-${stamp}.tar`);
    try {
      execFileSync('git', ['-c', 'core.autocrlf=false', 'archive', '--format=tar', '-o', archiveTar, commitSha], { cwd: REPO_ROOT });
      execFileSync(tarExe, ['-xf', archiveTar, '-C', tempRoot], { shell: false });
    } catch (err) {
      removeTempWorkspaceSafely(tempRoot);
      throw err;
    } finally {
      if (fs.existsSync(archiveTar)) fs.unlinkSync(archiveTar);
    }

    // Verify extracted lockfile and package.json match committed Git objects byte-for-byte
    if (sha256File(path.join(tempRoot, 'package-lock.json')) !== repoCommitLockfileSha256) {
      removeTempWorkspaceSafely(tempRoot);
      console.error('FAIL: Extracted package-lock.json SHA-256 does not match committed object.');
      process.exit(1);
    }
    if (sha256File(path.join(tempRoot, 'package.json')) !== repoCommitPackageJsonSha256) {
      removeTempWorkspaceSafely(tempRoot);
      console.error('FAIL: Extracted package.json SHA-256 does not match committed object.');
      process.exit(1);
    }

    // 2. Verify zero .env* files (except .env.example) exist anywhere in temp workspace
    tempEnvFiles = walkFiles(tempRoot).filter((f) => {
      const base = path.basename(f);
      return base.startsWith('.env') && base !== '.env.example';
    });
    if (tempEnvFiles.length > 0) {
      console.error('FAIL: Unexpected .env* files found in clean workspace:', tempEnvFiles.map((f) => path.relative(tempRoot, f)));
      process.exit(1);
    }

    // 3. Strictly allowlisted child environment (drops all private secrets, NODE_OPTIONS, NPM_CONFIG_*, proxies)
    const cleanChildEnv = {};
    for (const osKey of ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'COMSPEC', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'WINDIR', 'windir']) {
      if (process.env[osKey] !== undefined) cleanChildEnv[osKey] = process.env[osKey];
    }
    cleanChildEnv.NODE_ENV = 'production';
    cleanChildEnv.NEXT_TELEMETRY_DISABLED = '1';
    cleanChildEnv.NEXT_PUBLIC_APP_URL = publicVars.NEXT_PUBLIC_APP_URL;
    cleanChildEnv.NEXT_PUBLIC_SUPABASE_URL = publicVars.NEXT_PUBLIC_SUPABASE_URL;
    cleanChildEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY = publicVars.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    cleanChildEnv.PAYMENTS_ENABLED = 'false';
    cleanChildEnv.CHANGELOG_ENABLED = 'false';

    // 4. Install exact pinned dependencies via direct npm-cli.js (shell: false, zero outside symlinks)
    const ciEnv = { ...cleanChildEnv };
    delete ciEnv.NODE_ENV; // ensure devDependencies (@opennextjs/cloudflare, tailwindcss, typescript) install
    const ciRes = spawnSync(process.execPath, [npmCliInfo.path, 'ci', '--no-audit', '--no-fund', '--prefer-offline'], {
      cwd: tempRoot,
      env: ciEnv,
      shell: false,
      stdio: 'inherit',
    });
    if (ciRes.status !== 0) process.exit(ciRes.status ?? 1);

    toolVersions = {
      node: process.version,
      npm: readPackageVersionSafe(path.resolve(path.dirname(npmCliInfo.path), '..', 'package.json')),
      next: readPackageVersionSafe(path.join(tempRoot, 'node_modules', 'next', 'package.json')),
      openNextCloudflare: readPackageVersionSafe(path.join(tempRoot, 'node_modules', '@opennextjs', 'cloudflare', 'package.json')),
      platform: process.platform,
      arch: process.arch,
    };

    // Run local installed opennextjs-cloudflare CLI directly (avoids npx downloading anything)
    const openNextBin = path.join(tempRoot, 'node_modules', '@opennextjs', 'cloudflare', 'dist', 'cli', 'index.js');
    const buildRes = spawnSync(process.execPath, [openNextBin, 'build'], {
      cwd: tempRoot,
      env: cleanChildEnv,
      shell: false,
      stdio: 'inherit',
    });
    if (buildRes.status !== 0) {
      console.error(`FAIL: clean OpenNext build exited with status ${buildRes.status}`);
      process.exit(buildRes.status ?? 1);
    }
    buildCompletedAtUtc = new Date().toISOString();
  }

  // 5. Fail-closed verification across COMPLETE generated .open-next/ (text, maps, compressed, binary)
  const openNextDir = path.join(tempRoot, '.open-next');
  const nextEnvPath = path.join(openNextDir, 'cloudflare', 'next-env.mjs');
  if (!fs.existsSync(nextEnvPath)) {
    console.error('FAIL: Missing .open-next/cloudflare/next-env.mjs');
    process.exit(1);
  }
  const nextEnvSrc = fs.readFileSync(nextEnvPath, 'utf8');
  const nextEnvExactEmpty = EXACT_EMPTY_NEXT_ENV_RE.test(nextEnvSrc);
  const nextEnvCounts = {};
  const nextEnvKeys = {};
  for (const line of nextEnvSrc.split(/\r?\n/)) {
    const m = line.match(/^export const (production|development|test) = (\{.*\});$/);
    if (!m) continue;
    const obj = JSON.parse(m[2]);
    const keys = Object.keys(obj).sort();
    nextEnvCounts[m[1]] = keys.length;
    nextEnvKeys[m[1]] = keys;
  }

  const allArtifactFiles = walkFiles(openNextDir);
  const pubAllFiles = walkFiles(path.join(openNextDir, 'assets'));
  const pubSet = new Set(pubAllFiles);
  const { entries: privateScanEntries, skippedPlaceholders, founderIdTokens } = loadPrivateValuesForMemoryScanOnly();
  const localPathNeedles = buildLocalPathNeedles(tempRoot);

  const privateValHits = [];
  const pubPrivateValHits = [];
  const regexHits = [];
  const pubRegexHits = [];
  const founderIdHits = [];
  const pubLocalPathHits = [];
  const serverLocalPathFiles = [];
  const privateKeyNameHitsInAll = new Set();
  const privateKeyNameHitsInPub = new Set();

  let textFilesScanned = 0;
  let binaryFilesScanned = 0;
  let compressedFilesDecompressed = 0;
  let compressedDecompressFailures = 0;
  let sourceMapCount = 0;
  let pubSourceMapCount = 0;

  let hasPlaceholderSb = false;
  let hasRealSbUrlPattern = false;
  let hasAppUrl = false;
  let hasAnonKeyBaked = false;
  let hasLocalhost3000 = false;
  let hasCspHeader = false;
  let hasFounderGate = false;
  let hasDeepSeekFlash = false;
  let hasAnalyze405 = false;

  const anonKeyVal = publicVars.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  function scanTextContent(content, rel, isPub, kind) {
    const lower = content.toLowerCase();

    for (const [label, rx] of SECRET_REGEXES) {
      if (rx.test(content)) {
        regexHits.push({ label, file: rel, kind });
        if (isPub) pubRegexHits.push({ label, file: rel, kind });
      }
    }

    for (const entry of privateScanEntries) {
      for (const needle of entry.needles) {
        const matched = needle.encoding === 'hex'
          ? lower.includes(needle.text)
          : content.includes(needle.text);
        if (matched) {
          privateValHits.push({ keyName: entry.key, encoding: needle.encoding, file: rel, kind });
          if (isPub) pubPrivateValHits.push({ keyName: entry.key, encoding: needle.encoding, file: rel, kind });
        }
      }
    }

    for (const tok of founderIdTokens) {
      if (lower.includes(tok.toLowerCase())) founderIdHits.push({ file: rel, isPub, kind });
    }

    for (const keyName of KNOWN_PRIVATE_KEYS) {
      if (content.includes(keyName)) {
        privateKeyNameHitsInAll.add(keyName);
        if (isPub) privateKeyNameHitsInPub.add(keyName);
      }
    }

    const matchedLocalPath = localPathNeedles.some((lp) => lower.includes(lp));
    if (matchedLocalPath) {
      if (isPub) pubLocalPathHits.push(rel);
      else if (!serverLocalPathFiles.includes(rel)) serverLocalPathFiles.push(rel);
    }

    if (isPub && kind === 'text') {
      if (content.includes('placeholder.supabase.co')) hasPlaceholderSb = true;
      if (/https:\/\/[a-z0-9]{15,25}\.supabase\.co/.test(content)) hasRealSbUrlPattern = true;
      if (content.includes(publicVars.NEXT_PUBLIC_APP_URL)) hasAppUrl = true;
      if (anonKeyVal && anonKeyVal.length >= 10 && content.includes(anonKeyVal)) hasAnonKeyBaked = true;
      if (content.includes('http://localhost:3000')) hasLocalhost3000 = true;
    }

    if (kind === 'text') {
      if (content.includes('Content-Security-Policy')) hasCspHeader = true;
      if (content.includes('FOUNDER_TEST_USER_IDS')) hasFounderGate = true;
      if (content.includes('deepseek-flash')) hasDeepSeekFlash = true;
      if (content.includes('Method Not Allowed. Use POST /api/analyze.')) hasAnalyze405 = true;
    }
  }

  for (const file of allArtifactFiles) {
    const rel = toPosixRel(openNextDir, file);
    const isPub = pubSet.has(file);
    if (SOURCE_MAP_EXT_RE.test(file)) {
      sourceMapCount++;
      if (isPub) pubSourceMapCount++;
    }

    if (TEXT_SCAN_EXT_RE.test(file)) {
      textFilesScanned++;
      scanTextContent(fs.readFileSync(file, 'utf8'), rel, isPub, 'text');
    } else if (COMPRESSED_EXT_RE.test(file)) {
      const rawBuf = fs.readFileSync(file);
      try {
        const decomp = file.toLowerCase().endsWith('.gz')
          ? zlib.gunzipSync(rawBuf, { maxOutputLength: MAX_DECOMPRESS_BYTES })
          : zlib.brotliDecompressSync(rawBuf, { maxOutputLength: MAX_DECOMPRESS_BYTES });
        compressedFilesDecompressed++;
        scanTextContent(decomp.toString('utf8'), rel, isPub, 'compressed');
      } catch {
        compressedDecompressFailures++;
      }
      binaryFilesScanned++;
      for (const entry of privateScanEntries) {
        for (const needle of entry.needles) {
          if (rawBuf.includes(needle.buf)) {
            privateValHits.push({ keyName: entry.key, encoding: needle.encoding, file: rel, kind: 'compressed_raw' });
            if (isPub) pubPrivateValHits.push({ keyName: entry.key, encoding: needle.encoding, file: rel, kind: 'compressed_raw' });
          }
        }
      }
    } else {
      binaryFilesScanned++;
      const buf = fs.readFileSync(file);
      for (const entry of privateScanEntries) {
        for (const needle of entry.needles) {
          if (buf.includes(needle.buf)) {
            privateValHits.push({ keyName: entry.key, encoding: needle.encoding, file: rel, kind: 'binary' });
            if (isPub) pubPrivateValHits.push({ keyName: entry.key, encoding: needle.encoding, file: rel, kind: 'binary' });
          }
        }
      }
      for (const tok of founderIdTokens) {
        if (buf.includes(Buffer.from(tok, 'utf8'))) founderIdHits.push({ file: rel, isPub, kind: 'binary' });
      }
      if (/typesafe|\.env\.typesafe/i.test(buf.toString('latin1'))) {
        regexHits.push({ label: 'typesafe_ref', file: rel, kind: 'binary' });
        if (isPub) pubRegexHits.push({ label: 'typesafe_ref', file: rel, kind: 'binary' });
      }
    }
  }

  const mwSrc = fs.readFileSync(path.join(openNextDir, 'middleware', 'handler.mjs'), 'utf8');
  const middlewareChecks = {
    hasTestUserHeader: mwSrc.includes('x-test-user-id'),
    hasMockUserHeader: mwSrc.includes('x-mock-user-id'),
    hasAllowTestHeaders: mwSrc.includes('ALLOW_TEST_HEADERS'),
    hasApiProjects: mwSrc.includes('/api/projects'),
    hasDashboard: mwSrc.includes('/dashboard'),
    hasUnauthorized: mwSrc.includes('Unauthorized: Authentication required'),
  };

  let maxAssetBytes = 0;
  let over25MiB = 0;
  for (const f of pubAllFiles) {
    const s = fs.statSync(f).size;
    if (s > maxAssetBytes) maxAssetBytes = s;
    if (s > 25 * 1024 * 1024) over25MiB++;
  }

  const buildIdPath = path.join(openNextDir, 'assets', 'BUILD_ID');
  const buildId = fs.existsSync(buildIdPath) ? fs.readFileSync(buildIdPath, 'utf8').trim() : null;

  const failed =
    tempEnvFiles.length > 0 ||
    !nextEnvExactEmpty ||
    nextEnvCounts.production !== 0 ||
    nextEnvCounts.development !== 0 ||
    nextEnvCounts.test !== 0 ||
    privateValHits.length > 0 ||
    pubPrivateValHits.length > 0 ||
    regexHits.length > 0 ||
    pubRegexHits.length > 0 ||
    founderIdHits.length > 0 ||
    pubLocalPathHits.length > 0 ||
    compressedDecompressFailures > 0 ||
    hasPlaceholderSb ||
    !hasRealSbUrlPattern ||
    !hasAppUrl ||
    !hasAnonKeyBaked ||
    hasLocalhost3000 ||
    over25MiB > 0 ||
    !hasCspHeader ||
    !hasFounderGate ||
    !hasDeepSeekFlash ||
    !hasAnalyze405 ||
    middlewareChecks.hasTestUserHeader ||
    middlewareChecks.hasMockUserHeader ||
    middlewareChecks.hasAllowTestHeaders ||
    !middlewareChecks.hasApiProjects ||
    !middlewareChecks.hasDashboard ||
    !middlewareChecks.hasUnauthorized;

  // Compute deterministic artifact manifest and persist provenance sibling (outside .open-next/)
  const manifest = buildArtifactManifest(openNextDir);
  const provPath = path.join(tempRoot, PROVENANCE_FILENAME);
  let provenanceSha256 = null;
  if (!SCAN_ONLY_DIR) {
    provenance = {
      schemaVersion: PROVENANCE_SCHEMA_VERSION,
      commitSha,
      targetRef: TARGET_REF,
      sourceBranch,
      buildHelperPath: 'scripts/build-clean-worker.mjs',
      buildHelperSha256,
      lockfileSha256: repoCommitLockfileSha256,
      packageJsonSha256: repoCommitPackageJsonSha256,
      toolVersions,
      allowlistedPublicVarNames: [...ALLOWED_PUBLIC_KEYS].sort(),
      explicitFlags: {
        PAYMENTS_ENABLED: 'false',
        CHANGELOG_ENABLED: 'false',
        NODE_ENV: 'production',
        NEXT_TELEMETRY_DISABLED: '1',
      },
      buildId,
      buildCompletedAtUtc,
      buildStatus: failed ? 'FAIL' : 'PASS',
      artifactFileCount: manifest.files.length,
      publicAssetFileCount: pubAllFiles.length,
      manifestSha256: manifest.manifestSha256,
      secretScanResult: {
        status: failed ? 'FAIL' : 'PASS',
        textFilesScanned,
        binaryFilesScanned,
        compressedFilesDecompressed,
        compressedDecompressFailures,
        sourceMapCount,
        pubSourceMapCount,
        privateEnvKeysChecked: privateScanEntries.map((e) => `${e.source}:${e.key}`),
        privateEnvKeysSkippedPlaceholder: skippedPlaceholders,
        privateValMatchCount: privateValHits.length,
        pubPrivateValMatchCount: pubPrivateValHits.length,
        regexHitCount: regexHits.length,
        pubRegexHitCount: pubRegexHits.length,
        founderIdHitCount: founderIdHits.length,
        pubLocalPathHitCount: pubLocalPathHits.length,
        serverLocalPathFileCount: serverLocalPathFiles.length,
      },
      artifactFiles: manifest.files,
    };
    const provJson = JSON.stringify(provenance, null, 2);
    fs.writeFileSync(provPath, provJson);
    provenanceSha256 = sha256Buffer(Buffer.from(provJson, 'utf8'));
  } else {
    provenanceSha256 = sha256File(provPath);
  }

  const keyTimestamps = {
    middlewareMtime: fs.statSync(path.join(openNextDir, 'middleware', 'handler.mjs')).mtime.toISOString(),
    serverMtime: fs.statSync(path.join(openNextDir, 'server-functions', 'default', 'handler.mjs')).mtime.toISOString(),
    buildIdMtime: fs.existsSync(buildIdPath) ? fs.statSync(buildIdPath).mtime.toISOString() : null,
    workerJsMtime: fs.statSync(path.join(openNextDir, 'worker.js')).mtime.toISOString(),
  };

  let cleanedUp = false;
  if (CLEANUP_AFTER && !failed) {
    cleanedUp = removeTempWorkspaceSafely(tempRoot);
  }

  const summary = {
    event: SCAN_ONLY_DIR ? 'clean_build_scan_only_verification' : 'clean_build_verification',
    status: failed ? 'FAIL' : 'PASS',
    provenance: {
      verified: true,
      provenancePath: provPath,
      provenanceSha256,
      commitSha,
      targetRef: TARGET_REF,
      sourceBranch,
      buildHelperSha256,
      lockfileSha256: repoCommitLockfileSha256,
      packageJsonSha256: repoCommitPackageJsonSha256,
      toolVersions,
      buildId,
      buildCompletedAtUtc,
      artifactFileCount: manifest.files.length,
      publicAssetFileCount: pubAllFiles.length,
      manifestSha256: manifest.manifestSha256,
    },
    tempWorkspace: tempRoot,
    tempEnvFilesCount: tempEnvFiles.length,
    nextEnvExactEmpty,
    nextEnvKeyCounts: nextEnvCounts,
    nextEnvKeys,
    scanCoverage: {
      totalArtifactFiles: allArtifactFiles.length,
      textFilesScanned,
      binaryFilesScanned,
      compressedFilesDecompressed,
      compressedDecompressFailures,
      sourceMapCount,
      pubSourceMapCount,
      encodingsChecked: ['raw', 'base64', 'base64_nopad', 'url_encoded', 'hex'],
      founderIdTokensConfiguredCount: founderIdTokens.length,
    },
    privateEnvValuesCheckedCount: privateScanEntries.length,
    privateEnvKeysChecked: privateScanEntries.map((e) => `${e.source}:${e.key}`),
    privateEnvKeysSkippedPlaceholder: skippedPlaceholders,
    privateValMatchCount: privateValHits.length,
    privateValMatchDetails: privateValHits.map((x) => ({ keyName: x.keyName, encoding: x.encoding, kind: x.kind, file: x.file })),
    pubPrivateValMatchCount: pubPrivateValHits.length,
    regexHitCount: regexHits.length,
    regexHitLabels: [...new Set(regexHits.map((x) => x.label))],
    pubRegexHitCount: pubRegexHits.length,
    founderIdHitCount: founderIdHits.length,
    pubLocalPathHitCount: pubLocalPathHits.length,
    pubLocalPathHits,
    serverLocalPathFileCount: serverLocalPathFiles.length,
    serverLocalPathFiles: serverLocalPathFiles.slice(0, 20),
    privateKeyNamesReferencedInServer: [...privateKeyNameHitsInAll].sort(),
    privateKeyNamesReferencedInPublic: [...privateKeyNameHitsInPub].sort(),
    publicConfigChecks: {
      anonKeyJwtIsServiceRole: anonJwtCheck.isServiceRole,
      hasPlaceholderSb,
      hasRealSbUrlPattern,
      hasAppUrl,
      hasAnonKeyBaked,
      hasLocalhost3000,
      assetFileCount: pubAllFiles.length,
      maxAssetBytes,
      over25MiB,
    },
    securityInvariants: {
      hasCspHeader,
      hasFounderGate,
      hasDeepSeekFlash,
      hasAnalyze405,
      middlewareChecks,
    },
    keyTimestamps,
    cleanedUp,
    note: cleanedUp
      ? 'Clean build passed and tempWorkspace was removed (--cleanup).'
      : 'Clean build retained in tempWorkspace for inspection/separate deploy phase; NOT copied into repo .open-next/.',
  };

  console.log(JSON.stringify(summary, null, 2));
  if (failed) process.exit(1);
}

main();
