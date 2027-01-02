#!/usr/bin/env node
/**
 * Clean isolated OpenNext Cloudflare production build helper (fail-closed).
 *
 * Prevents @opennextjs/cloudflare compileEnvFiles() from embedding local
 * .env / .env.local private runtime secrets into .open-next/cloudflare/next-env.mjs.
 *
 * Strategy:
 *   1. Extract exact committed Git ref (via `git archive`) into a fresh temporary
 *      workspace outside the repository (zero .env*, .wrangler, scratch, or dirty files).
 *   2. Install exact pinned dependencies via `npm ci` inside the temporary
 *      workspace using `shell: false` (never touches repo node_modules, never creates
 *      outside symlinks/junctions).
 *   3. Build with an explicit allowlisted child environment containing only:
 *      NEXT_PUBLIC_APP_URL, NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY
 *      (from process.env or .env.production — never .env.local unless explicitly allowed),
 *      PAYMENTS_ENABLED=false, CHANGELOG_ENABLED=false (+ minimal OS vars).
 *   4. Verify fail-closed across the ENTIRE generated .open-next/ tree:
 *      - zero .env* files (except .env.example) outside node_modules in temp workspace
 *      - next-env.mjs matches the EXACT 3-line empty export contract (no extra exports)
 *      - zero secret-pattern hits, zero TypeSafe refs, zero private env values
 *        (from .env* files AND KNOWN_PRIVATE_KEYS in parent process.env, checked purely
 *        in memory — NEVER prints values, hashes, prefixes, or snippets)
 *      - baked public Supabase URL / APP_URL / anon key present without placeholders,
 *        and anon key JWT payload (if JWT) is verified NOT to carry role="service_role"
 *      - middleware test-header DCE confirmed and /api/analyze 405 + CSP + founder gate present
 *
 * Usage:
 *   node scripts/build-clean-worker.mjs [--ref HEAD] [--allow-local-public-env] [--cleanup]
 *   node scripts/build-clean-worker.mjs --scan-only <existingTempWorkspace> [--ref HEAD] [--cleanup]
 *
 * Does NOT deploy, modify Cloudflare, or alter local .env* files.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = process.cwd();
const args = process.argv.slice(2);
const refIdx = args.indexOf('--ref');
const TARGET_REF = refIdx !== -1 && args[refIdx + 1] ? args[refIdx + 1] : 'HEAD';
const ALLOW_LOCAL_PUBLIC_ENV = args.includes('--allow-local-public-env');
const CLEANUP_AFTER = args.includes('--cleanup');
const scanOnlyIdx = args.indexOf('--scan-only');
const SCAN_ONLY_DIR = scanOnlyIdx !== -1 && args[scanOnlyIdx + 1] ? path.resolve(args[scanOnlyIdx + 1]) : null;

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
    else out.push(full);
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
  const candidates = [];
  if (process.env.npm_execpath && process.env.npm_execpath.endsWith('.js')) {
    candidates.push(process.env.npm_execpath);
  }
  const nodeDir = path.dirname(process.execPath);
  candidates.push(
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.resolve(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  );
  return candidates.find((p) => fs.existsSync(p)) || null;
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
  const seen = new Set();

  for (const rel of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    const envMap = parseEnvFileMap(path.join(REPO_ROOT, rel));
    for (const [key, val] of envMap.entries()) {
      if (NON_SECRET_ALLOWLIST.has(key)) continue;
      if (!val || val.length < 10) continue;
      if (isExactPlaceholder(val)) {
        skippedPlaceholders.push(`${rel}:${key}`);
        continue;
      }
      const dedupeKey = `${key}\0${val}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      entries.push({ source: rel, key, val });
    }
  }

  for (const key of KNOWN_PRIVATE_KEYS) {
    const val = process.env[key];
    if (!val || val.length < 10) continue;
    if (isExactPlaceholder(val)) {
      skippedPlaceholders.push(`process.env:${key}`);
      continue;
    }
    const dedupeKey = `${key}\0${val}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    entries.push({ source: 'process.env', key, val });
  }

  return { entries, skippedPlaceholders };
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
  const commitSha = execFileSync('git', ['rev-parse', TARGET_REF], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();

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

  if (SCAN_ONLY_DIR) {
    if (!fs.existsSync(path.join(SCAN_ONLY_DIR, '.open-next'))) {
      console.error('FAIL: --scan-only directory is missing .open-next:', SCAN_ONLY_DIR);
      process.exit(1);
    }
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
    const npmCliJs = resolveNpmCliJs();
    if (!npmCliJs) {
      console.error('FAIL: Could not locate npm-cli.js next to current Node binary (refusing shell: true fallback).');
      process.exit(1);
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    tempRoot = path.join(os.tmpdir(), `gcg-clean-build-${commitSha.slice(0, 7)}-${stamp}`);
    fs.mkdirSync(tempRoot, { recursive: true });

    console.log(JSON.stringify({
      event: 'clean_build_start',
      targetRef: TARGET_REF,
      commitSha,
      tempWorkspace: tempRoot,
      nodeModulesMode: 'npm_ci_shell_false',
      allowlistedVarSources: publicSources,
      explicitFlags: { PAYMENTS_ENABLED: 'false', CHANGELOG_ENABLED: 'false' },
    }));

    // 1. Extract exact committed files via git archive (never copies .env*, .wrangler, scratch, dirty files)
    const archiveTar = path.join(os.tmpdir(), `gcg-src-${commitSha.slice(0, 7)}-${stamp}.tar`);
    try {
      execFileSync('git', ['archive', '--format=tar', '-o', archiveTar, commitSha], { cwd: REPO_ROOT });
      execFileSync('tar', ['-xf', archiveTar, '-C', tempRoot]);
    } finally {
      if (fs.existsSync(archiveTar)) fs.unlinkSync(archiveTar);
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

    // 3. Strictly allowlisted child environment (drops all private secrets from parent env)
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

    // 4. Install exact pinned dependencies inside clean workspace via npm-cli.js (shell: false, zero outside symlinks)
    const ciEnv = { ...cleanChildEnv };
    delete ciEnv.NODE_ENV; // ensure devDependencies (@opennextjs/cloudflare, tailwindcss, typescript) install
    const ciRes = spawnSync(process.execPath, [npmCliJs, 'ci', '--no-audit', '--no-fund', '--prefer-offline'], {
      cwd: tempRoot,
      env: ciEnv,
      shell: false,
      stdio: 'inherit',
    });
    if (ciRes.status !== 0) process.exit(ciRes.status ?? 1);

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
  }

  // 5. Fail-closed verification across COMPLETE generated .open-next/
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

  const allFiles = walkFiles(openNextDir).filter((f) => TEXT_SCAN_EXT_RE.test(f));
  const pubFiles = walkFiles(path.join(openNextDir, 'assets')).filter((f) => TEXT_SCAN_EXT_RE.test(f));

  const { entries: privateScanEntries, skippedPlaceholders } = loadPrivateValuesForMemoryScanOnly();
  const privateValHits = [];
  const pubPrivateValHits = [];
  const regexHits = [];
  const pubRegexHits = [];
  const privateKeyNameHitsInAll = new Set();
  const privateKeyNameHitsInPub = new Set();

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
  const pubSet = new Set(pubFiles);

  for (const file of allFiles) {
    const rel = path.relative(tempRoot, file);
    const content = fs.readFileSync(file, 'utf8');
    const isPub = pubSet.has(file);

    for (const [label, rx] of SECRET_REGEXES) {
      if (rx.test(content)) {
        regexHits.push({ label, file: rel });
        if (isPub) pubRegexHits.push({ label, file: rel });
      }
    }

    // In-memory exact secret value match (NEVER print value, hash, prefix, or snippet!)
    for (const entry of privateScanEntries) {
      if (content.includes(entry.val)) {
        privateValHits.push({ keyName: entry.key, file: rel });
        if (isPub) pubPrivateValHits.push({ keyName: entry.key, file: rel });
      }
    }

    // Track private key-name occurrences (distinguishes expected process.env.<NAME> / sanitizer labels)
    for (const keyName of KNOWN_PRIVATE_KEYS) {
      if (content.includes(keyName)) {
        privateKeyNameHitsInAll.add(keyName);
        if (isPub) privateKeyNameHitsInPub.add(keyName);
      }
    }

    if (isPub) {
      if (content.includes('placeholder.supabase.co')) hasPlaceholderSb = true;
      if (/https:\/\/[a-z0-9]{15,25}\.supabase\.co/.test(content)) hasRealSbUrlPattern = true;
      if (content.includes(publicVars.NEXT_PUBLIC_APP_URL)) hasAppUrl = true;
      if (anonKeyVal && anonKeyVal.length >= 10 && content.includes(anonKeyVal)) hasAnonKeyBaked = true;
      if (content.includes('http://localhost:3000')) hasLocalhost3000 = true;
    }

    if (content.includes('Content-Security-Policy')) hasCspHeader = true;
    if (content.includes('FOUNDER_TEST_USER_IDS')) hasFounderGate = true;
    if (content.includes('deepseek-flash')) hasDeepSeekFlash = true;
    if (content.includes('Method Not Allowed. Use POST /api/analyze.')) hasAnalyze405 = true;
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

  const assets = walkFiles(path.join(openNextDir, 'assets'));
  let maxAssetBytes = 0;
  let over25MiB = 0;
  for (const f of assets) {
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

  let cleanedUp = false;
  if (CLEANUP_AFTER && !failed) {
    cleanedUp = removeTempWorkspaceSafely(tempRoot);
  }

  const summary = {
    event: SCAN_ONLY_DIR ? 'clean_build_scan_only_verification' : 'clean_build_verification',
    status: failed ? 'FAIL' : 'PASS',
    commitSha,
    tempWorkspace: tempRoot,
    buildId,
    tempEnvFilesCount: tempEnvFiles.length,
    nextEnvExactEmpty,
    nextEnvKeyCounts: nextEnvCounts,
    nextEnvKeys,
    allFilesScanned: allFiles.length,
    pubFilesScanned: pubFiles.length,
    privateEnvValuesCheckedCount: privateScanEntries.length,
    privateEnvKeysChecked: privateScanEntries.map((e) => `${e.source}:${e.key}`),
    privateEnvKeysSkippedPlaceholder: skippedPlaceholders,
    privateValMatchCount: privateValHits.length,
    privateValMatchKeys: [...new Set(privateValHits.map((x) => x.keyName))],
    pubPrivateValMatchCount: pubPrivateValHits.length,
    regexHitCount: regexHits.length,
    regexHitLabels: [...new Set(regexHits.map((x) => x.label))],
    pubRegexHitCount: pubRegexHits.length,
    privateKeyNamesReferencedInServer: [...privateKeyNameHitsInAll].sort(),
    privateKeyNamesReferencedInPublic: [...privateKeyNameHitsInPub].sort(),
    publicConfigChecks: {
      anonKeyJwtIsServiceRole: anonJwtCheck.isServiceRole,
      hasPlaceholderSb,
      hasRealSbUrlPattern,
      hasAppUrl,
      hasAnonKeyBaked,
      hasLocalhost3000,
      assetFileCount: assets.length,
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
    keyTimestamps: {
      middlewareMtime: fs.statSync(path.join(openNextDir, 'middleware', 'handler.mjs')).mtime.toISOString(),
      serverMtime: fs.statSync(path.join(openNextDir, 'server-functions', 'default', 'handler.mjs')).mtime.toISOString(),
      buildIdMtime: fs.existsSync(buildIdPath) ? fs.statSync(buildIdPath).mtime.toISOString() : null,
      workerJsMtime: fs.statSync(path.join(openNextDir, 'worker.js')).mtime.toISOString(),
    },
    cleanedUp,
    note: cleanedUp
      ? 'Clean build passed and tempWorkspace was removed (--cleanup).'
      : 'Clean build retained in tempWorkspace for inspection/separate deploy phase; NOT copied into repo .open-next/.',
  };

  console.log(JSON.stringify(summary, null, 2));
  if (failed) process.exit(1);
}

main();
