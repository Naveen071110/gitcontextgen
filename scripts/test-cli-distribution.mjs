import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const mcpDir = path.join(repoRoot, 'mcp-server');
const mcpPkg = JSON.parse(fs.readFileSync(path.join(mcpDir, 'package.json'), 'utf8'));

const EXPECTED_PKG_NAME = mcpPkg.name;
const EXPECTED_PKG_VERSION = mcpPkg.version;
const EXPECTED_TOOLS = [
  'gitcontextgen_analyze',
  'gitcontextgen_get_rules',
  'gitcontextgen_get_architecture',
  'gitcontextgen_get_changelog',
  'gitcontextgen_remember',
  'gitcontextgen_recall',
  'gitcontextgen_get_context',
  'gitcontextgen_get_topology',
  'gitcontextgen_get_client_handoff',
  'gitcontextgen_export_data',
  'gitcontextgen_list_memories',
];

const IS_WIN = process.platform === 'win32';
const REQUEST_TIMEOUT_MS = 10_000;
const SHUTDOWN_WAIT_MS = 2_000;
const CLEANUP_RETRIES = 10;
const CLEANUP_DELAY_MS = 150;
const RETRYABLE_FS_CODES = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES']);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isInsideDir(childPath, parentDir) {
  const rel = path.relative(parentDir, childPath);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function normalizeForCompare(p) {
  const resolved = path.resolve(p);
  return IS_WIN ? resolved.toLowerCase() : resolved;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function resolveTarballOutputPath(rawValue) {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) return null;
  if (!trimmed.toLowerCase().endsWith('.tgz')) {
    throw new Error('GCG_CLI_TARBALL_OUTPUT must point to a .tgz file path.');
  }
  const resolved = path.resolve(trimmed);
  const parentDir = path.dirname(resolved);
  if (!fs.existsSync(parentDir) || !fs.statSync(parentDir).isDirectory()) {
    throw new Error(`GCG_CLI_TARBALL_OUTPUT parent directory does not exist: ${parentDir}`);
  }
  return resolved;
}

async function removeDirWithRetry(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return;
  let lastError;
  for (let attempt = 1; attempt <= CLEANUP_RETRIES; attempt++) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      if (!fs.existsSync(dirPath)) return;
      lastError = new Error(`Directory still exists after rmSync: ${dirPath}`);
    } catch (err) {
      lastError = err;
      if (!RETRYABLE_FS_CODES.has(err?.code) || attempt === CLEANUP_RETRIES) {
        throw err;
      }
    }
    await sleep(CLEANUP_DELAY_MS);
  }
  if (fs.existsSync(dirPath)) {
    throw new Error(
      `Cleanup failed after ${CLEANUP_RETRIES} attempts for ${dirPath}: ${lastError?.message || lastError}`
    );
  }
}

function buildIsolatedEnv(dirs, realGlobalPrefix) {
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') || 'PATH';
  const existingPath = process.env[pathKey] || '';
  const shimDir = IS_WIN ? dirs.prefix : path.join(dirs.prefix, 'bin');
  const normRealPrefix = realGlobalPrefix ? normalizeForCompare(realGlobalPrefix) : '';
  const filteredParts = existingPath
    .split(path.delimiter)
    .filter((entry) => {
      if (!entry.trim()) return false;
      if (!normRealPrefix) return true;
      const normEntry = normalizeForCompare(entry);
      return normEntry !== normRealPrefix && !normEntry.startsWith(normRealPrefix + path.sep);
    });
  const nodeDir = path.dirname(process.execPath);
  const newPath = [shimDir, nodeDir, ...filteredParts].join(path.delimiter);

  const env = {
    ...process.env,
    [pathKey]: newPath,
    HOME: dirs.home,
    USERPROFILE: dirs.home,
    APPDATA: dirs.appData,
    LOCALAPPDATA: dirs.localAppData,
    XDG_CONFIG_HOME: dirs.xdgConfig,
    XDG_CACHE_HOME: dirs.xdgCache,
    npm_config_prefix: dirs.prefix,
    npm_config_cache: dirs.npmCache,
    npm_config_userconfig: dirs.npmUserConfig,
    npm_config_globalconfig: dirs.npmGlobalConfig,
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_update_notifier: 'false',
    GITCONTEXTGEN_LICENSE_KEY: '',
  };
  delete env.GCG_CLI_TARBALL_OUTPUT;
  return env;
}

function runCommand(executable, args, options = {}) {
  if (IS_WIN && /\.(cmd|bat)$/i.test(executable)) {
    const comspec = process.env.ComSpec || 'cmd.exe';
    return execFileSync(comspec, ['/d', '/c', executable, ...args], {
      encoding: 'utf-8',
      ...options,
    });
  }
  return execFileSync(executable, args, {
    encoding: 'utf-8',
    ...options,
  });
}

function runNpm(args, options = {}) {
  if (IS_WIN) {
    const comspec = process.env.ComSpec || 'cmd.exe';
    return execFileSync(comspec, ['/d', '/c', 'npm.cmd', ...args], {
      encoding: 'utf-8',
      ...options,
    });
  }
  return execFileSync('npm', args, {
    encoding: 'utf-8',
    ...options,
  });
}

function waitForExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve(false);
    }, timeoutMs);
    timer.unref();
    const onDone = () => {
      cleanup();
      resolve(true);
    };
    const cleanup = () => {
      clearTimeout(timer);
      child.off('close', onDone);
      child.off('exit', onDone);
    };
    child.once('close', onDone);
    child.once('exit', onDone);
  });
}

function spawnShim(shimPath, args, options) {
  if (IS_WIN && /\.(cmd|bat)$/i.test(shimPath)) {
    const comspec = process.env.ComSpec || 'cmd.exe';
    return spawn(comspec, ['/d', '/c', shimPath, ...args], options);
  }
  return spawn(shimPath, args, options);
}

async function stopChildSafely(child) {
  if (!child) return;
  try {
    if (child.stdin && !child.stdin.destroyed) {
      child.stdin.end();
    }
  } catch {}
  let exited = await waitForExit(child, SHUTDOWN_WAIT_MS);
  if (!exited) {
    try {
      if (IS_WIN && child.pid) {
        execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        child.kill('SIGTERM');
      }
    } catch {}
    exited = await waitForExit(child, SHUTDOWN_WAIT_MS);
  }
  if (!exited) {
    try {
      child.kill('SIGKILL');
    } catch {}
    await waitForExit(child, SHUTDOWN_WAIT_MS);
  }
}

console.log('='.repeat(72));
console.log('🚀 GitContextGen Isolated npm-Pack CLI Distribution Test');
console.log('='.repeat(72));

let tempRoot = '';
let realGlobalPrefix = '';
let mcpChild = null;
let testError = null;
let cleanupError = null;

try {
  // Capture real global npm prefix strictly to strip/avoid it and verify zero mutation
  try {
    realGlobalPrefix = runNpm(['prefix', '-g'], { cwd: repoRoot }).trim();
  } catch {
    realGlobalPrefix = '';
  }

  // 1. Create fully isolated temporary directories
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gcg-cli-dist-'));
  const dirs = {
    root: tempRoot,
    home: path.join(tempRoot, 'home'),
    appData: path.join(tempRoot, 'appdata'),
    localAppData: path.join(tempRoot, 'localappdata'),
    xdgConfig: path.join(tempRoot, 'xdg-config'),
    xdgCache: path.join(tempRoot, 'xdg-cache'),
    prefix: path.join(tempRoot, 'npm-prefix'),
    npmCache: path.join(tempRoot, 'npm-cache'),
    npmConfigDir: path.join(tempRoot, 'npm-config'),
    npmUserConfig: path.join(tempRoot, 'npm-config', 'user.npmrc'),
    npmGlobalConfig: path.join(tempRoot, 'npm-config', 'global.npmrc'),
    tarballDir: path.join(tempRoot, 'tarballs'),
    cwd: path.join(tempRoot, 'install-cwd'),
    workspace: path.join(tempRoot, 'mock-repo'),
    wpWorkspace: path.join(tempRoot, 'mock-wp-repo'),
  };

  for (const dir of [
    dirs.home,
    dirs.appData,
    dirs.localAppData,
    dirs.xdgConfig,
    dirs.xdgCache,
    dirs.prefix,
    dirs.npmCache,
    dirs.npmConfigDir,
    dirs.tarballDir,
    dirs.cwd,
    dirs.workspace,
    dirs.wpWorkspace,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(dirs.npmUserConfig, '', 'utf-8');
  fs.writeFileSync(dirs.npmGlobalConfig, '', 'utf-8');

  const isolatedEnv = buildIsolatedEnv(dirs, realGlobalPrefix);
  const realRepoRoot = fs.realpathSync(repoRoot);
  const realPrefix = fs.realpathSync(dirs.prefix);
  const realHome = fs.realpathSync(dirs.home);
  const requestedTarballOutput = resolveTarballOutputPath(process.env.GCG_CLI_TARBALL_OUTPUT);
  if (requestedTarballOutput) {
    assert.equal(
      isInsideDir(normalizeForCompare(requestedTarballOutput), normalizeForCompare(fs.realpathSync(tempRoot))),
      false,
      'GCG_CLI_TARBALL_OUTPUT must not reside inside the temporary test directory'
    );
  }

  console.log(`\n[STEP 1] Package metadata from mcp-server/package.json:`);
  console.log(`   - Name:    ${EXPECTED_PKG_NAME}`);
  console.log(`   - Version: ${EXPECTED_PKG_VERSION}`);
  console.log(`   - Engines: ${JSON.stringify(mcpPkg.engines)}`);
  console.log(`   - Bin:     ${JSON.stringify(mcpPkg.bin)}`);
  console.log(`   - Isolated root: ${tempRoot}`);

  // 2. Pack real npm tarball into isolated tarball directory
  console.log('\n[STEP 2] Running "npm pack" in mcp-server/ into isolated directory...');
  const packStdout = runNpm(['pack', '--pack-destination', dirs.tarballDir, '--json'], {
    cwd: mcpDir,
    env: isolatedEnv,
  });
  const packMetaList = JSON.parse(packStdout);
  assert.ok(Array.isArray(packMetaList) && packMetaList.length === 1, 'Expected single npm pack JSON entry');
  const packMeta = packMetaList[0];
  const tarballPath = path.join(dirs.tarballDir, packMeta.filename);
  assert.ok(fs.existsSync(tarballPath), `Packed tarball missing at ${tarballPath}`);
  assert.equal(packMeta.name, EXPECTED_PKG_NAME, 'Tarball package name mismatch');
  assert.equal(packMeta.version, EXPECTED_PKG_VERSION, 'Tarball package version mismatch');

  const packedPaths = (packMeta.files || []).map((f) => f.path);
  assert.ok(packedPaths.includes('package.json'), 'Tarball missing package.json');
  assert.ok(packedPaths.includes('README.md'), 'Tarball missing README.md');
  assert.ok(packedPaths.includes('LICENSE'), 'Tarball missing LICENSE');
  assert.ok(packedPaths.includes('dist/bin/cli.js'), 'Tarball missing dist/bin/cli.js');
  assert.ok(packedPaths.includes('dist/index.js'), 'Tarball missing dist/index.js');
  assert.ok(!packedPaths.some((p) => p.startsWith('src/')), 'Tarball must not include raw src/');
  const tarballSize = fs.statSync(tarballPath).size;
  assert.ok(tarballSize > 0, 'Packed tarball must be non-empty');
  const tarballSha256 = sha256File(tarballPath);
  console.log(
    `✅ Packed ${packMeta.filename}: ${packMeta.size} bytes (${packMeta.unpackedSize} bytes unpacked, ${packMeta.entryCount} files, sha256=${tarballSha256})`
  );

  // 3. Install exact tarball into isolated temporary npm prefix (no npm link, no repo path)
  const installArgs = ['install', '--global', '--prefix', dirs.prefix, '--no-audit', '--no-fund', tarballPath];
  console.log(`\n[STEP 3] Installing tarball into isolated prefix: npm ${installArgs.join(' ')}`);
  const installOut = runNpm(installArgs, {
    cwd: dirs.cwd,
    env: isolatedEnv,
  });
  if (installOut.trim()) {
    console.log(installOut.trim());
  }

  // 4. Verify installed package & executable shim strictly belong to isolated prefix
  console.log('\n[STEP 4] Verifying isolated package location, runtime deps, and executable shim...');
  const prefixNodeModules = IS_WIN
    ? path.join(dirs.prefix, 'node_modules')
    : path.join(dirs.prefix, 'lib', 'node_modules');
  const installedPkgDir = path.join(prefixNodeModules, ...EXPECTED_PKG_NAME.split('/'));
  assert.ok(fs.existsSync(installedPkgDir), `Installed package missing at ${installedPkgDir}`);
  assert.equal(fs.lstatSync(installedPkgDir).isSymbolicLink(), false, 'Installed package must not be a symlink');

  const realInstalledPkgDir = fs.realpathSync(installedPkgDir);
  assert.ok(
    isInsideDir(normalizeForCompare(realInstalledPkgDir), normalizeForCompare(realPrefix)),
    `Installed package escaped isolated prefix: ${realInstalledPkgDir}`
  );
  assert.equal(
    isInsideDir(normalizeForCompare(realInstalledPkgDir), normalizeForCompare(realRepoRoot)),
    false,
    `Installed package must not point inside repository: ${realInstalledPkgDir}`
  );

  // Verify runtime dependencies are physically installed inside isolated prefix
  for (const depName of Object.keys(mcpPkg.dependencies || {})) {
    const depCandidates = [
      path.join(installedPkgDir, 'node_modules', ...depName.split('/')),
      path.join(prefixNodeModules, ...depName.split('/')),
    ];
    const foundDep = depCandidates.find((p) => fs.existsSync(p));
    assert.ok(foundDep, `Runtime dependency "${depName}" missing from isolated installation`);
    const realDep = fs.realpathSync(foundDep);
    assert.ok(
      isInsideDir(normalizeForCompare(realDep), normalizeForCompare(realPrefix)),
      `Runtime dependency "${depName}" escaped isolated prefix: ${realDep}`
    );
  }

  const shimDir = IS_WIN ? dirs.prefix : path.join(dirs.prefix, 'bin');
  const primaryShim = path.join(shimDir, IS_WIN ? 'gitcontextgen.cmd' : 'gitcontextgen');
  const mcpShim = path.join(shimDir, IS_WIN ? 'gitcontextgen-mcp.cmd' : 'gitcontextgen-mcp');
  assert.ok(fs.existsSync(primaryShim), `Primary executable shim missing at ${primaryShim}`);
  assert.ok(fs.existsSync(mcpShim), `MCP executable shim missing at ${mcpShim}`);

  const shimContent = fs.readFileSync(primaryShim, 'utf-8');
  if (IS_WIN) {
    assert.ok(
      shimContent.includes('@gitcontextgen\\core\\dist\\bin\\cli.js'),
      `Windows shim does not point to @gitcontextgen/core: ${shimContent}`
    );
    assert.ok(
      !shimContent.includes('node_modules\\gitcontextgen-mcp\\'),
      `Windows shim references stale unscoped gitcontextgen-mcp package: ${shimContent}`
    );
  } else {
    const realShimTarget = fs.realpathSync(primaryShim);
    assert.ok(
      isInsideDir(normalizeForCompare(realShimTarget), normalizeForCompare(realInstalledPkgDir)),
      `POSIX shim resolves outside isolated package: ${realShimTarget}`
    );
  }
  const shimForCompare = IS_WIN ? shimContent.toLowerCase() : shimContent;
  assert.ok(
    !shimForCompare.includes(normalizeForCompare(realRepoRoot)),
    `Shim must not reference repository root: ${shimContent}`
  );
  console.log(`✅ Isolated install verified: ${realInstalledPkgDir}`);
  console.log(`✅ Executable shim verified: ${primaryShim}`);

  // 5. CLI checks: --help and --version via actual npm-created shim
  console.log('\n[STEP 5] Running installed shim "--help" and "--version"...');
  const helpOut = runCommand(primaryShim, ['--help'], { cwd: dirs.cwd, env: isolatedEnv });
  assert.ok(helpOut.includes('Usage: gitcontextgen'), `Unexpected --help output: ${helpOut}`);
  assert.ok(helpOut.includes('mcp') && helpOut.includes('analyze') && helpOut.includes('init'), '--help missing commands');
  console.log('✅ "--help" passed via isolated shim.');

  const verOut = runCommand(primaryShim, ['--version'], { cwd: dirs.cwd, env: isolatedEnv }).trim();
  assert.equal(verOut, EXPECTED_PKG_VERSION, `Expected --version "${EXPECTED_PKG_VERSION}", got "${verOut}"`);
  console.log(`✅ "--version" passed via isolated shim (${verOut}).`);

  // 6. CLI check: init --silent in isolated temp repo (valid UTF-8 without BOM)
  console.log('\n[STEP 6] Running installed shim "init --silent" in isolated workspace...');
  const dummyPkg = {
    name: 'sample-enterprise-app',
    version: '1.0.0',
    description: 'Sample workspace for CLI onboarding validation',
    scripts: { dev: 'next dev', build: 'next build', test: 'jest' },
    dependencies: { react: '^19.0.0', next: '^16.0.0' },
  };
  fs.writeFileSync(path.join(dirs.workspace, 'package.json'), JSON.stringify(dummyPkg, null, 2), { encoding: 'utf-8' });
  fs.mkdirSync(path.join(dirs.workspace, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dirs.workspace, 'src', 'index.ts'), 'export const demo = true;\n', { encoding: 'utf-8' });

  runCommand(primaryShim, ['init', '--silent'], { cwd: dirs.workspace, env: isolatedEnv, stdio: 'inherit' });

  const mdcFile = path.join(dirs.workspace, '.cursor', 'rules', 'project-rules.mdc');
  const claudeFile = path.join(dirs.workspace, 'CLAUDE.md');
  assert.ok(fs.existsSync(mdcFile), `project-rules.mdc not created at ${mdcFile}`);
  assert.ok(fs.existsSync(claudeFile), `CLAUDE.md not created at ${claudeFile}`);

  const mdcContent = fs.readFileSync(mdcFile, 'utf-8');
  const claudeContent = fs.readFileSync(claudeFile, 'utf-8');
  assert.ok(mdcContent.includes('alwaysApply: true'), 'project-rules.mdc missing "alwaysApply: true"');
  assert.ok(mdcContent.startsWith('---'), 'project-rules.mdc must start with YAML frontmatter delimiter');
  assert.ok(claudeContent.includes('project-rules.mdc'), 'CLAUDE.md missing cross-reference to project-rules.mdc');

  const isolatedClaudeJson = path.join(dirs.home, '.claude.json');
  assert.ok(fs.existsSync(isolatedClaudeJson), `Expected isolated ~/.claude.json at ${isolatedClaudeJson}`);
  assert.ok(isInsideDir(normalizeForCompare(fs.realpathSync(isolatedClaudeJson)), normalizeForCompare(realHome)), 'Claude config escaped isolated HOME');
  const parsedClaudeJson = JSON.parse(fs.readFileSync(isolatedClaudeJson, 'utf-8'));
  assert.ok(parsedClaudeJson?.mcpServers?.gitcontextgen, 'Isolated ~/.claude.json missing mcpServers.gitcontextgen');
  console.log(`✅ "init --silent" passed and wrote only isolated home config: ${isolatedClaudeJson}`);

  // 7. CLI check: analyze --json via installed shim
  console.log('\n[STEP 7] Running installed shim "analyze --json" in isolated workspace...');
  const analyzeOutput = runCommand(primaryShim, ['analyze', '--json'], {
    cwd: dirs.workspace,
    env: isolatedEnv,
  });
  const parsedAnalysis = JSON.parse(analyzeOutput);
  assert.equal(parsedAnalysis.manifest?.ecosystem, 'npm', 'Expected ecosystem npm');
  assert.ok(parsedAnalysis.manifest?.dependencies?.includes('react'), 'Expected react in analyzed dependencies');
  assert.ok(parsedAnalysis.manifest?.dependencies?.includes('next'), 'Expected next in analyzed dependencies');
  console.log('✅ "analyze --json" passed via isolated shim (dependencies verified: react, next).');

  // 8. CLI check: WordPress workspace detection & rules generation via installed shim
  console.log('\n[STEP 8] Validating WordPress detection & rules generation via installed shim...');
  const samplePluginPhp = `<?php
/*
Plugin Name: Enterprise Secure Gateway
Version: 3.2.0
Description: VIP-standard payment gateway for WordPress and WooCommerce.
Author: Enterprise Agency
Text Domain: enterprise-secure-gateway
*/

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}
`;
  fs.writeFileSync(path.join(dirs.wpWorkspace, 'enterprise-gateway.php'), samplePluginPhp, 'utf-8');
  fs.writeFileSync(path.join(dirs.wpWorkspace, 'block.json'), JSON.stringify({ name: 'enterprise/payment-box', title: 'Payment Box' }), 'utf-8');
  fs.writeFileSync(path.join(dirs.wpWorkspace, 'wp-cli.yml'), 'path: wp-core\n', 'utf-8');

  runCommand(primaryShim, ['init', '--silent'], { cwd: dirs.wpWorkspace, env: isolatedEnv, stdio: 'inherit' });

  const wpMdcFile = path.join(dirs.wpWorkspace, '.cursor', 'rules', 'wordpress.mdc');
  const wpClaudeFile = path.join(dirs.wpWorkspace, 'CLAUDE.md');
  assert.ok(fs.existsSync(wpMdcFile), 'wordpress.mdc not created');
  assert.ok(fs.existsSync(wpClaudeFile), 'WordPress CLAUDE.md not created');
  const wpMdcContent = fs.readFileSync(wpMdcFile, 'utf-8');
  const wpClaudeContent = fs.readFileSync(wpClaudeFile, 'utf-8');
  assert.ok(wpMdcContent.includes('alwaysApply: true'), 'wordpress.mdc missing alwaysApply: true');
  assert.ok(wpMdcContent.includes('sanitize_text_field') && wpMdcContent.includes('$wpdb->prepare'), 'wordpress.mdc missing WPCS rules');
  assert.ok(wpMdcContent.includes('wp plugin activate --all'), 'wordpress.mdc missing wp-cli commands');
  assert.ok(wpClaudeContent.includes('Enterprise Secure Gateway'), 'WordPress CLAUDE.md missing plugin name');

  const wpRulesOutput = runCommand(primaryShim, ['rules', '--format', 'wordpress'], {
    cwd: dirs.wpWorkspace,
    env: isolatedEnv,
  });
  assert.ok(wpRulesOutput.includes('WordPress Coding Standards') && wpRulesOutput.includes('$wpdb->prepare'), 'WordPress rules output invalid');

  const wpAnalyzeOutput = runCommand(primaryShim, ['analyze', '--json'], {
    cwd: dirs.wpWorkspace,
    env: isolatedEnv,
  });
  const wpParsed = JSON.parse(wpAnalyzeOutput);
  assert.equal(wpParsed.wordpress?.isWordPress, true, 'Expected WordPress detection');
  assert.equal(wpParsed.wordpress?.type, 'plugin', 'Expected WordPress plugin type');
  assert.equal(wpParsed.manifest?.ecosystem, 'wordpress', 'Expected wordpress ecosystem');
  console.log('✅ WordPress detection, rules, and analyze passed via isolated shim.');

  // 9. Real MCP stdio verification via installed shim + native node:sqlite check
  console.log('\n[STEP 9] Running installed shim "mcp" over real stdio & asserting native node:sqlite...');
  mcpChild = spawnShim(primaryShim, ['mcp'], {
    cwd: dirs.workspace,
    env: isolatedEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stderr = '';
  let stdoutBuffer = '';
  let nextId = 1;
  const pending = new Map();

  mcpChild.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  mcpChild.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk.toString();
    const lines = stdoutBuffer.split('\n');
    stdoutBuffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch (err) {
        for (const [, entry] of pending) {
          clearTimeout(entry.timer);
          entry.reject(new Error(`Non-JSON stdout from MCP shim: ${trimmed} (${err.message})`));
        }
        pending.clear();
        return;
      }
      if (msg.id !== undefined && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        entry.resolve(msg);
      }
    }
  });

  const mcpRequest = (method, params = {}) => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP request "${method}" timed out after ${REQUEST_TIMEOUT_MS}ms`));
      }, REQUEST_TIMEOUT_MS);
      timer.unref();
      pending.set(id, { resolve, reject, timer });
      mcpChild.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  };

  const initRes = await mcpRequest('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'test-cli-distribution', version: '1.0.0' },
  });
  assert.equal(initRes.error, undefined, `initialize error: ${JSON.stringify(initRes.error)}`);
  assert.equal(initRes.result?.serverInfo?.name, 'gitcontextgen-mcp', 'Unexpected MCP serverInfo.name');
  mcpChild.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
  console.log(`✅ initialize handshake passed (${initRes.result.serverInfo.name} v${initRes.result.serverInfo.version}).`);

  const listRes = await mcpRequest('tools/list', {});
  assert.equal(listRes.error, undefined, `tools/list error: ${JSON.stringify(listRes.error)}`);
  const toolNames = (listRes.result?.tools || []).map((t) => t.name);
  assert.equal(toolNames.length, EXPECTED_TOOLS.length, `Expected ${EXPECTED_TOOLS.length} tools, got ${toolNames.length}: ${toolNames.join(', ')}`);
  for (const expectedTool of EXPECTED_TOOLS) {
    assert.ok(toolNames.includes(expectedTool), `Missing tool in tools/list: ${expectedTool}`);
  }
  console.log(`✅ tools/list passed (${toolNames.length}/11 tools registered).`);

  const analyzeToolRes = await mcpRequest('tools/call', {
    name: 'gitcontextgen_analyze',
    arguments: { path: dirs.workspace },
  });
  assert.notEqual(analyzeToolRes.result?.isError, true, `analyze tool error: ${JSON.stringify(analyzeToolRes.result)}`);
  const analyzeToolData = JSON.parse(analyzeToolRes.result.content[0].text);
  assert.equal(analyzeToolData.status, 'success', 'analyze tool status mismatch');
  assert.deepEqual(analyzeToolData.manifest?.dependencies, ['react', 'next'], 'analyze tool dependencies mismatch');
  console.log('✅ gitcontextgen_analyze passed via installed shim stdio.');

  const rememberRes = await mcpRequest('tools/call', {
    name: 'gitcontextgen_remember',
    arguments: {
      path: dirs.workspace,
      topic: 'Isolated Distribution Probe',
      category: 'architecture',
      content: 'Verified packaged npm tarball over stdio with native node:sqlite.',
    },
  });
  assert.notEqual(rememberRes.result?.isError, true, `remember error: ${JSON.stringify(rememberRes.result)}`);
  const rememberData = JSON.parse(rememberRes.result.content[0].text);
  assert.equal(rememberData.status, 'saved', 'remember status mismatch');
  console.log('✅ gitcontextgen_remember passed.');

  const recallRes = await mcpRequest('tools/call', {
    name: 'gitcontextgen_recall',
    arguments: { path: dirs.workspace, query: 'Isolated Distribution Probe' },
  });
  assert.notEqual(recallRes.result?.isError, true, `recall error: ${JSON.stringify(recallRes.result)}`);
  const recallData = JSON.parse(recallRes.result.content[0].text);
  assert.ok(recallData.total_results >= 1, 'recall failed to return saved memory');
  console.log(`✅ gitcontextgen_recall passed (${recallData.total_results} match).`);

  const ctxRes = await mcpRequest('tools/call', {
    name: 'gitcontextgen_get_context',
    arguments: { path: dirs.workspace },
  });
  assert.notEqual(ctxRes.result?.isError, true, `get_context error: ${JSON.stringify(ctxRes.result)}`);
  const ctxData = JSON.parse(ctxRes.result.content[0].text);
  assert.equal(ctxData.status, 'success', 'get_context status mismatch');
  assert.equal(
    ctxData.agent_memory?.engine,
    'node:sqlite',
    `Expected native "node:sqlite" memory engine, got "${ctxData.agent_memory?.engine}"`
  );
  console.log(`✅ gitcontextgen_get_context passed (engine = ${ctxData.agent_memory.engine}).`);

  // Bounded poll to confirm async dependency auto-capture saved declared topics (no numeric indices)
  let listData;
  for (let attempt = 1; attempt <= 20; attempt++) {
    const listMemRes = await mcpRequest('tools/call', {
      name: 'gitcontextgen_list_memories',
      arguments: { path: dirs.workspace, limit: 50 },
    });
    assert.notEqual(listMemRes.result?.isError, true, `list_memories error: ${JSON.stringify(listMemRes.result)}`);
    listData = JSON.parse(listMemRes.result.content[0].text);
    const topics = (listData.memories || []).map((m) => m.topic);
    if (
      topics.includes('Isolated Distribution Probe') &&
      topics.includes('Dependency Tracked: react@declared') &&
      topics.includes('Dependency Tracked: next@declared')
    ) {
      break;
    }
    if (attempt < 20) await sleep(100);
  }
  const allTopics = (listData?.memories || []).map((m) => m.topic);
  assert.ok(allTopics.includes('Isolated Distribution Probe'), 'list_memories missing explicit probe memory');
  assert.ok(allTopics.includes('Dependency Tracked: react@declared'), `Missing react@declared in ${JSON.stringify(allTopics)}`);
  assert.ok(allTopics.includes('Dependency Tracked: next@declared'), `Missing next@declared in ${JSON.stringify(allTopics)}`);
  assert.ok(!allTopics.some((t) => /^Dependency Tracked:\s*\d+@/.test(t)), `Corrupted numeric dep topic in ${JSON.stringify(allTopics)}`);
  console.log(`✅ gitcontextgen_list_memories passed (${listData.total} memories; auto-captured react@declared, next@declared).`);

  // Verify SQLite artifact on disk (and confirm JSON fallback was NOT used)
  const sqliteDbPath = path.join(dirs.workspace, '.gitcontextgen', 'memory.db');
  const fallbackJsonPath = path.join(dirs.workspace, '.gitcontextgen', 'memory.json');
  assert.ok(fs.existsSync(sqliteDbPath), `Expected SQLite DB file at ${sqliteDbPath}`);
  assert.equal(fs.existsSync(fallbackJsonPath), false, `Unexpected JSON fallback file at ${fallbackJsonPath}`);
  console.log(`✅ Native SQLite DB artifact confirmed (${fs.statSync(sqliteDbPath).size} bytes; no memory.json fallback).`);

  // Verify zero Zod or module-resolution errors on stderr
  assert.equal(/\bzod\b|ZodError|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND/i.test(stderr), false, `Unexpected stderr error: ${stderr}`);
  console.log('✅ Stderr free of Zod and module-resolution errors.');

  await stopChildSafely(mcpChild);
  mcpChild = null;
  console.log('✅ MCP child process exited cleanly.');

  if (requestedTarballOutput) {
    fs.copyFileSync(tarballPath, requestedTarballOutput);
    const retainedStat = fs.statSync(requestedTarballOutput);
    assert.ok(retainedStat.size > 0, `Retained tarball is empty: ${requestedTarballOutput}`);
    assert.equal(retainedStat.size, tarballSize, 'Retained tarball size mismatch vs tested tarball');
    const retainedSha256 = sha256File(requestedTarballOutput);
    assert.equal(retainedSha256, tarballSha256, 'Retained tarball SHA-256 mismatch vs tested tarball');
    console.log(
      `✅ Retained verified tarball (${packMeta.name}@${packMeta.version}): ${path.basename(requestedTarballOutput)} (${retainedStat.size} bytes, sha256=${retainedSha256})`
    );
  }

  console.log('\n' + '='.repeat(72));
  console.log('🎉 ALL ISOLATED NPM-PACK CLI DISTRIBUTION TESTS PASSED (Exit code 0)');
  console.log('='.repeat(72) + '\n');
} catch (err) {
  testError = err;
  console.error('\n' + '='.repeat(72));
  console.error('❌ CLI DISTRIBUTION TEST FAILED:', err?.stack || err?.message || err);
  console.error('='.repeat(72) + '\n');
} finally {
  if (mcpChild) {
    try {
      await stopChildSafely(mcpChild);
    } catch (stopErr) {
      cleanupError = stopErr;
    }
    mcpChild = null;
  }
  if (tempRoot) {
    try {
      await removeDirWithRetry(tempRoot);
      if (!fs.existsSync(tempRoot)) {
        console.log(`✅ Cleanup verified: removed ${tempRoot}`);
      } else {
        throw new Error(`Temp directory still exists after cleanup: ${tempRoot}`);
      }
    } catch (rmErr) {
      cleanupError = cleanupError || rmErr;
      console.error(`❌ Cleanup failed for ${tempRoot}:`, rmErr?.message || rmErr);
    }
  }
}

if (testError || cleanupError) {
  process.exit(1);
}
process.exit(0);
