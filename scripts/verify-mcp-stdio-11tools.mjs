/**
 * Persistent Standalone Regression Test: Complete 11-Tool MCP Stdio Interface
 *
 * Verifies the built standalone @gitcontextgen/core MCP server over real stdio:
 *  - Zod 4.x compatibility via @modelcontextprotocol/sdk zod-compat helpers
 *  - Stdio boot, initialize handshake, and exact 11-tool tools/list contract
 *  - Safe invocation of all 11 MCP tools against an isolated temp fixture/home
 *  - Negative validation checks (missing path, invalid format, unknown tool)
 *  - Resilience checks (200,000-char oversized content, malformed JSON + ping)
 *  - Graceful shutdown, confirmed child exit, and bounded Windows EBUSY cleanup
 *
 * Usage (from repository root):
 *   node scripts/verify-mcp-stdio-11tools.mjs
 *
 * Note: Standalone script — NOT automatically discovered by `npm test`.
 * Requires `mcp-server/dist/index.js` to be built (`cd mcp-server && npm run build`).
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const mcpServerPath = path.join(repoRoot, 'mcp-server', 'dist', 'index.js');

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

const REQUEST_TIMEOUT_MS = 10_000;
const OVERALL_TIMEOUT_MS = 60_000;
const SHUTDOWN_WAIT_MS = 2_000;
const CLEANUP_RETRIES = 10;
const CLEANUP_DELAY_MS = 150;

const RETRYABLE_FS_CODES = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES']);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

class StdioMcpClient {
  constructor(entryPath, env) {
    this.entryPath = entryPath;
    this.env = env;
    this.child = null;
    this.buffer = '';
    this.stderr = '';
    this.nextId = 1;
    this.pending = new Map();
    this.exitedUnexpectedly = null;
    this.intentionalStop = false;
  }

  start() {
    this.child = spawn(process.execPath, [this.entryPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: this.env,
    });

    this.child.stderr.on('data', (chunk) => {
      this.stderr += chunk.toString();
    });

    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk.toString();
      const lines = this.buffer.split('\n');
      this.buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch (err) {
          this.rejectAll(new Error(`Non-JSON output received on stdio stdout: ${trimmed} (${err.message})`));
          return;
        }
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          entry.resolve(msg);
        }
      }
    });

    this.child.on('error', (err) => {
      this.rejectAll(new Error(`MCP child process error: ${err.message}`));
    });

    this.child.on('exit', (code, signal) => {
      if (!this.intentionalStop) {
        this.exitedUnexpectedly = { code, signal };
        this.rejectAll(
          new Error(`MCP server exited unexpectedly (code=${code}, signal=${signal}). stderr: ${this.stderr.slice(-500)}`)
        );
      }
    });
  }

  rejectAll(error) {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  request(method, params = {}) {
    if (!this.child || this.exitedUnexpectedly || this.child.exitCode !== null) {
      return Promise.reject(new Error(`Cannot send "${method}": MCP child is not running`));
    }
    const id = this.nextId++;
    const payload = { jsonrpc: '2.0', id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out after ${REQUEST_TIMEOUT_MS}ms waiting for "${method}" (id=${id})`));
      }, REQUEST_TIMEOUT_MS);
      timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify(payload) + '\n', (err) => {
        if (err) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(new Error(`Failed writing "${method}" to stdin: ${err.message}`));
        }
      });
    });
  }

  notify(method, params = {}) {
    if (!this.child || !this.child.stdin.writable) {
      throw new Error(`Cannot send notification "${method}": stdin not writable`);
    }
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  writeRaw(text) {
    if (!this.child || !this.child.stdin.writable) {
      throw new Error('Cannot write raw data: stdin not writable');
    }
    this.child.stdin.write(text);
  }

  async stop() {
    if (!this.child) return;
    this.intentionalStop = true;
    const child = this.child;
    this.rejectAll(new Error('MCP client shutting down'));

    // 1. Prefer graceful EOF on stdio
    try {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.end();
      }
    } catch {}
    let exited = await waitForExit(child, SHUTDOWN_WAIT_MS);

    // 2. SIGTERM fallback
    if (!exited) {
      try {
        child.kill('SIGTERM');
      } catch {}
      exited = await waitForExit(child, SHUTDOWN_WAIT_MS);
    }

    // 3. SIGKILL fallback
    if (!exited) {
      try {
        child.kill('SIGKILL');
      } catch {}
      exited = await waitForExit(child, SHUTDOWN_WAIT_MS);
    }

    if (!exited) {
      throw new Error(`MCP child process (pid=${child.pid}) failed to exit before cleanup`);
    }
    this.child = null;
  }
}

async function runZod4CompatibilityCheck() {
  const zodPath = path.join(repoRoot, 'mcp-server', 'node_modules', 'zod', 'index.js');
  const compatPath = path.join(
    repoRoot,
    'mcp-server',
    'node_modules',
    '@modelcontextprotocol',
    'sdk',
    'dist',
    'esm',
    'server',
    'zod-compat.js'
  );
  const jsonCompatPath = path.join(
    repoRoot,
    'mcp-server',
    'node_modules',
    '@modelcontextprotocol',
    'sdk',
    'dist',
    'esm',
    'server',
    'zod-json-schema-compat.js'
  );

  const zMod = await import(pathToFileURL(zodPath).href);
  const zCompat = await import(pathToFileURL(compatPath).href);
  const zJson = await import(pathToFileURL(jsonCompatPath).href);

  const schema = zMod.z.object({
    repo: zMod.z.string().min(1),
    count: zMod.z.number().int().optional(),
  });

  assert.equal(zCompat.isZ4Schema(schema), true, 'Expected SDK isZ4Schema() to recognize Zod 4 schema');

  const valid = zCompat.safeParse(schema, { repo: 'acme/demo', count: 3 });
  assert.equal(valid.success, true, `Expected valid Zod 4 input to pass safeParse: ${JSON.stringify(valid)}`);
  assert.deepEqual(valid.data, { repo: 'acme/demo', count: 3 });

  const invalid = zCompat.safeParse(schema, { repo: '', count: 'not-a-number' });
  assert.equal(invalid.success, false, 'Expected invalid Zod 4 input to fail safeParse');

  const jsonSchema = zJson.toJsonSchemaCompat(schema, { target: 'draft-7' });
  assert.equal(jsonSchema.$schema, 'http://json-schema.org/draft-07/schema#', 'Expected Draft-07 JSON Schema output');
  assert.equal(jsonSchema.type, 'object', 'Expected object JSON Schema');
  assert.deepEqual(jsonSchema.required, ['repo'], 'Expected required:["repo"] in generated JSON Schema');
}

function assertToolOk(response, toolName) {
  assert.ok(response && typeof response === 'object', `[${toolName}] Missing JSON-RPC response`);
  assert.equal(response.jsonrpc, '2.0', `[${toolName}] Invalid jsonrpc version`);
  assert.equal(response.error, undefined, `[${toolName}] Unexpected JSON-RPC error: ${JSON.stringify(response.error)}`);
  assert.ok(response.result, `[${toolName}] Missing result object`);
  assert.notEqual(
    response.result.isError,
    true,
    `[${toolName}] Returned isError=true: ${JSON.stringify(response.result.content)}`
  );
  assert.ok(
    Array.isArray(response.result.content) && response.result.content.length > 0,
    `[${toolName}] Missing result content array`
  );
  const text = response.result.content[0]?.text;
  assert.equal(typeof text, 'string', `[${toolName}] Expected text content string`);
  assert.ok(text.length > 0, `[${toolName}] Expected non-empty response text`);
  return text;
}

function assertToolError(response, label) {
  assert.ok(response && response.result, `[${label}] Missing JSON-RPC result`);
  assert.equal(
    response.result.isError,
    true,
    `[${label}] Expected isError=true, got: ${JSON.stringify(response.result)}`
  );
  const text = response.result.content?.[0]?.text || '';
  assert.ok(text.length > 0, `[${label}] Expected non-empty error message`);
}

async function main() {
  console.log('='.repeat(76));
  console.log('🧪 Persistent 11-Tool MCP Stdio Regression Test Suite');
  console.log('='.repeat(76));

  if (!fs.existsSync(mcpServerPath)) {
    throw new Error(`Built MCP server missing at ${mcpServerPath}. Run "cd mcp-server && npm run build" first.`);
  }

  let overallTimer;
  const overallPromise = new Promise((_, reject) => {
    overallTimer = setTimeout(() => {
      reject(new Error(`Overall test timeout exceeded (${OVERALL_TIMEOUT_MS}ms)`));
    }, OVERALL_TIMEOUT_MS);
    overallTimer.unref();
  });

  const tempRepoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcg-mcp-11tools-repo-'));
  const tempDepRepoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcg-mcp-11tools-dep-'));
  const tempHomeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcg-mcp-11tools-home-'));
  const results = [];
  let client = null;
  let testError = null;
  let cleanupError = null;

  const run = async (label, fn) => {
    await fn();
    results.push({ label, status: 'PASS' });
    console.log(`  ✅ PASS: ${label}`);
  };

  try {
    await Promise.race([
      (async () => {
        // Fixture setup (isolated temp repo — no git creds, no network, no personal files)
        fs.writeFileSync(
          path.join(tempRepoDir, 'package.json'),
          JSON.stringify(
            {
              name: 'mcp-11tools-fixture',
              version: '1.0.0',
              scripts: { build: 'echo build', test: 'echo test' },
              dependencies: { react: '19.0.0' },
            },
            null,
            2
          ),
          'utf-8'
        );
        fs.mkdirSync(path.join(tempRepoDir, 'src'), { recursive: true });
        fs.writeFileSync(path.join(tempRepoDir, 'src', 'index.ts'), 'export const fixture = true;\n', 'utf-8');

        // Separate isolated fixture for dependency auto-capture regression (6 deps to verify max-5 cap)
        const depFixtureNames = ['react', 'next', 'zod', 'lodash', 'express', 'chalk'];
        fs.writeFileSync(
          path.join(tempDepRepoDir, 'package.json'),
          JSON.stringify(
            {
              name: 'mcp-dep-capture-fixture',
              version: '1.0.0',
              dependencies: {
                react: '^19.0.0',
                next: '^16.0.0',
                zod: '^4.6.7',
                lodash: '^4.17.21',
                express: '^5.0.0',
                chalk: '^5.0.0',
              },
            },
            null,
            2
          ),
          'utf-8'
        );
        fs.mkdirSync(path.join(tempDepRepoDir, 'src'), { recursive: true });
        fs.writeFileSync(path.join(tempDepRepoDir, 'src', 'index.ts'), 'export const depFixture = true;\n', 'utf-8');

        // 1. Zod 4 SDK runtime compatibility
        await run('Zod 4 SDK runtime compatibility (isZ4Schema / safeParse / Draft-07 JSON Schema)', runZod4CompatibilityCheck);

        // 2. Spawn MCP stdio server with isolated HOME/USERPROFILE (free local stdio mode)
        const isolatedEnv = {
          ...process.env,
          NODE_ENV: 'production',
          HOME: tempHomeDir,
          USERPROFILE: tempHomeDir,
          GITCONTEXTGEN_LICENSE_KEY: '',
        };
        client = new StdioMcpClient(mcpServerPath, isolatedEnv);
        client.start();

        await run('Stdio boot & initialize handshake', async () => {
          const initRes = await client.request('initialize', {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'verify-mcp-stdio-11tools', version: '1.0.0' },
          });
          assert.equal(initRes.jsonrpc, '2.0', 'Invalid initialize jsonrpc version');
          assert.equal(initRes.error, undefined, `Initialize error: ${JSON.stringify(initRes.error)}`);
          assert.ok(initRes.result?.serverInfo?.name, 'Missing serverInfo.name');
          client.notify('notifications/initialized');
        });

        await run('tools/list exposes exact 11 expected tools', async () => {
          const listRes = await client.request('tools/list', {});
          assert.equal(listRes.error, undefined, `tools/list error: ${JSON.stringify(listRes.error)}`);
          const names = (listRes.result?.tools || []).map((t) => t.name);
          assert.equal(names.length, EXPECTED_TOOLS.length, `Expected ${EXPECTED_TOOLS.length} tools, got ${names.length}: ${names.join(', ')}`);
          for (const expected of EXPECTED_TOOLS) {
            assert.ok(names.includes(expected), `Missing tool in tools/list: ${expected}`);
          }
        });

        // 3. Exercise all 11 tools over stdio
        await run('Tool 1/11: gitcontextgen_analyze', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_analyze',
            arguments: { path: tempRepoDir },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_analyze'));
          assert.equal(data.status, 'success', 'analyze status should be success');
        });

        await run('Tool 2/11: gitcontextgen_get_rules', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_get_rules',
            arguments: { path: tempRepoDir, format: 'claude' },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_get_rules'));
          assert.equal(data.format_applied, 'claude', 'rules format_applied mismatch');
          assert.ok(typeof data.content === 'string' && data.content.length > 0, 'rules content empty');
        });

        await run('Tool 3/11: gitcontextgen_get_architecture', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_get_architecture',
            arguments: { path: tempRepoDir },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_get_architecture'));
          assert.ok(data.diagram, 'architecture diagram missing');
        });

        await run('Tool 4/11: gitcontextgen_get_changelog', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_get_changelog',
            arguments: { path: tempRepoDir },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_get_changelog'));
          assert.ok(typeof data.changelog === 'string', 'changelog string missing');
        });

        await run('Tool 5/11: gitcontextgen_remember', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_remember',
            arguments: {
              path: tempRepoDir,
              topic: 'Zod 4 Regression Probe',
              category: 'architecture',
              content: 'Verified stdio persistence with isolated memory DB.',
            },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_remember'));
          assert.equal(data.status, 'saved', 'remember status should be saved');
          assert.ok(data.memory?.id, 'remember returned memory without id');
          const dbPath = path.join(tempRepoDir, '.gitcontextgen', 'memory.db');
          const jsonPath = path.join(tempRepoDir, '.gitcontextgen', 'memory.json');
          assert.ok(fs.existsSync(dbPath) || fs.existsSync(jsonPath), 'Expected temp memory store file to exist');
        });

        await run('Tool 6/11: gitcontextgen_recall', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_recall',
            arguments: { path: tempRepoDir, query: 'Zod 4 Regression' },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_recall'));
          assert.equal(data.status, 'success', 'recall status should be success');
          assert.ok(data.total_results >= 1, 'recall should retrieve previously saved memory');
        });

        await run('Tool 7/11: gitcontextgen_get_context', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_get_context',
            arguments: { path: tempRepoDir },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_get_context'));
          assert.equal(data.status, 'success', 'get_context status should be success');
          assert.ok(data.active_rules?.content, 'get_context active_rules.content missing');
        });

        await run('Tool 8/11: gitcontextgen_get_topology', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_get_topology',
            arguments: { path: tempRepoDir },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_get_topology'));
          assert.ok(data.diagram, 'get_topology diagram missing');
        });

        await run('Tool 9/11: gitcontextgen_get_client_handoff', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_get_client_handoff',
            arguments: { path: tempRepoDir },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_get_client_handoff'));
          assert.ok(typeof data.changelog === 'string', 'get_client_handoff changelog string missing');
        });

        await run('Tool 10/11: gitcontextgen_export_data', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_export_data',
            arguments: { path: tempRepoDir, format: 'json' },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_export_data'));
          assert.ok(data.repository && Array.isArray(data.memories), 'export_data missing repository or memories');
        });

        await run('Tool 11/11: gitcontextgen_list_memories', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_list_memories',
            arguments: { path: tempRepoDir },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_list_memories'));
          assert.equal(data.status, 'success', 'list_memories status should be success');
          assert.ok(data.total >= 1, 'list_memories should include saved memory');
        });

        // 4. Negative & validation cases
        await run('Negative: missing required path on gitcontextgen_analyze', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_analyze',
            arguments: {},
          });
          assertToolError(res, 'missing required path');
        });

        await run('Negative: invalid format "bogus" on gitcontextgen_get_rules', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_get_rules',
            arguments: { path: tempRepoDir, format: 'bogus' },
          });
          assertToolError(res, 'gitcontextgen_get_rules invalid format');
        });

        await run('Negative/contract: invalid format "bogus" on gitcontextgen_export_data (safe non-crash)', async () => {
          // NOTE: Protected mcp-server/src/index.ts currently defaults non-"markdown" formats to JSON
          // rather than rejecting them. Assert current server behavior honestly without modifying index.ts.
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_export_data',
            arguments: { path: tempRepoDir, format: 'bogus' },
          });
          assert.ok(res && res.result, '[export_data bogus] Missing JSON-RPC result');
          if (res.result.isError === true) {
            assertToolError(res, 'export_data bogus format');
          } else {
            const parsed = JSON.parse(assertToolOk(res, 'export_data bogus fallback-to-json'));
            assert.ok(parsed.repository, '[export_data bogus] Fallback JSON missing repository field');
            console.log('     ℹ️  Observed current index.ts behavior: export_data format="bogus" safely falls back to JSON (no crash).');
          }
        });

        await run('Negative: unknown tool name rejected safely', async () => {
          const res = await client.request('tools/call', {
            name: 'nonexistent_tool_10e5',
            arguments: {},
          });
          assertToolError(res, 'unknown tool name');
        });

        // 5. Resilience cases
        await run('Resilience: oversized 200,000-char content handled cleanly', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_remember',
            arguments: {
              path: tempRepoDir,
              topic: 'Oversized Content Probe',
              category: 'convention',
              content: 'A'.repeat(200_000),
            },
          });
          assert.ok(res && res.result, '[oversized 200k] Missing JSON-RPC result');
          assert.ok(Array.isArray(res.result.content) && res.result.content.length > 0, '[oversized 200k] Missing content');
        });

        await run('Resilience: malformed JSON input followed by valid ping stays responsive', async () => {
          client.writeRaw('{not valid json\n');
          const pingRes = await client.request('ping', {});
          assert.equal(pingRes.jsonrpc, '2.0', '[ping] Invalid jsonrpc version');
          assert.equal(pingRes.error, undefined, `[ping] Unexpected error after malformed JSON: ${JSON.stringify(pingRes.error)}`);
          assert.ok(pingRes.result && typeof pingRes.result === 'object', '[ping] Missing result object');
        });

        await run('Stderr contains zero Zod runtime errors', async () => {
          assert.equal(
            /\bzod\b|ZodError/i.test(client.stderr),
            false,
            `Unexpected Zod error on stderr: ${client.stderr}`
          );
        });

        // 6. Phase 10E.8B regression: dependency auto-capture uses string[] package names + "declared"
        await run('Regression: gitcontextgen_analyze returns dependency names intact', async () => {
          const res = await client.request('tools/call', {
            name: 'gitcontextgen_analyze',
            arguments: { path: tempDepRepoDir },
          });
          const data = JSON.parse(assertToolOk(res, 'gitcontextgen_analyze (dep regression)'));
          assert.equal(data.status, 'success', 'dep regression analyze status should be success');
          assert.ok(Array.isArray(data.manifest?.dependencies), 'dependencies should be an array');
          assert.deepEqual(
            data.manifest.dependencies,
            depFixtureNames,
            'analyze response must preserve exact dependency names'
          );
        });

        await run('Regression: auto-captured dependency memories use package names with "declared" placeholder (max 5, no numeric indices)', async () => {
          const expectedTopics = depFixtureNames.slice(0, 5).map((dep) => `Dependency Tracked: ${dep}@declared`);
          const forbiddenCorruptTopics = depFixtureNames.slice(0, 5).map((dep, idx) => `Dependency Tracked: ${idx}@${dep}`);
          const maxPolls = 30;
          const pollDelayMs = 100;
          let depMemories = [];

          for (let attempt = 1; attempt <= maxPolls; attempt++) {
            const listRes = await client.request('tools/call', {
              name: 'gitcontextgen_list_memories',
              arguments: { path: tempDepRepoDir, category: 'env_config', limit: 50 },
            });
            const listData = JSON.parse(assertToolOk(listRes, 'gitcontextgen_list_memories (dep regression)'));
            depMemories = (listData.memories || []).filter(
              (m) => typeof m.topic === 'string' && m.topic.startsWith('Dependency Tracked:')
            );
            if (depMemories.length >= 5) {
              break;
            }
            if (attempt < maxPolls) {
              await sleep(pollDelayMs);
            }
          }

          // Brief settle poll to catch any unexpected 6th auto-captured dependency write
          await sleep(150);
          const finalListRes = await client.request('tools/call', {
            name: 'gitcontextgen_list_memories',
            arguments: { path: tempDepRepoDir, category: 'env_config', limit: 50 },
          });
          const finalListData = JSON.parse(assertToolOk(finalListRes, 'gitcontextgen_list_memories (dep settle)'));
          depMemories = (finalListData.memories || []).filter(
            (m) => typeof m.topic === 'string' && m.topic.startsWith('Dependency Tracked:')
          );

          const topics = depMemories.map((m) => m.topic);
          assert.ok(
            depMemories.length === 5,
            `Expected exactly 5 auto-captured dependency memories, got ${depMemories.length}: ${JSON.stringify(topics)}`
          );
          for (const badTopic of forbiddenCorruptTopics) {
            assert.equal(
              topics.includes(badTopic),
              false,
              `Corrupted numeric-index topic detected: "${badTopic}" in ${JSON.stringify(topics)}`
            );
          }
          for (const topic of topics) {
            assert.equal(
              /^Dependency Tracked:\s*\d+@/.test(topic),
              false,
              `Corrupted numeric-index topic pattern detected: "${topic}"`
            );
          }
          for (const expectedTopic of expectedTopics) {
            assert.equal(
              topics.includes(expectedTopic),
              true,
              `Missing expected topic "${expectedTopic}" in ${JSON.stringify(topics)}`
            );
          }
          assert.equal(
            topics.includes('Dependency Tracked: chalk@declared'),
            false,
            'Expected max-5 cap to exclude 6th dependency "chalk"'
          );
          for (const mem of depMemories) {
            assert.equal(mem.category, 'env_config', `Expected env_config category, got ${mem.category}`);
            assert.equal(mem.source_agent, 'auto_manifest_observer', `Expected auto_manifest_observer, got ${mem.source_agent}`);
          }
        });
      })(),
      overallPromise,
    ]);
  } catch (err) {
    testError = err;
  } finally {
    clearTimeout(overallTimer);
    if (client) {
      try {
        await client.stop();
        console.log('  ✅ SHUTDOWN: MCP child exited cleanly before cleanup.');
      } catch (stopErr) {
        cleanupError = stopErr;
        console.error('  ❌ SHUTDOWN ERROR:', stopErr);
      }
    }
    for (const dir of [tempRepoDir, tempDepRepoDir, tempHomeDir]) {
      try {
        await removeDirWithRetry(dir);
      } catch (rmErr) {
        cleanupError = cleanupError || rmErr;
        console.error(`  ❌ CLEANUP ERROR (${dir}):`, rmErr);
      }
    }
    const repoExists = fs.existsSync(tempRepoDir);
    const depRepoExists = fs.existsSync(tempDepRepoDir);
    const homeExists = fs.existsSync(tempHomeDir);
    if (!repoExists && !depRepoExists && !homeExists) {
      console.log('  ✅ CLEANUP: All temporary directories verified deleted.');
    } else {
      cleanupError = cleanupError || new Error(`Temp directories still exist (repo=${repoExists}, depRepo=${depRepoExists}, home=${homeExists})`);
    }
  }

  console.log('\n' + '='.repeat(76));
  if (testError || cleanupError) {
    if (testError) console.error('❌ TEST FAILURE:', testError);
    if (cleanupError) console.error('❌ CLEANUP FAILURE:', cleanupError);
    console.log(`📊 RESULT: FAILED (${results.length} checks passed before failure)`);
    console.log('='.repeat(76));
    process.exit(1);
  }

  console.log(`🎉 RESULT: ALL ${results.length}/${results.length} CHECKS PASSED (Exit code 0)`);
  console.log('='.repeat(76));
}

main().catch((err) => {
  console.error('❌ UNHANDLED FAILURE:', err);
  process.exit(1);
});
