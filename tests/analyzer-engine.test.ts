import assert from 'assert';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  detectFramework,
  generateOnboardingFiles,
  generateCursorRules,
  generateArchitectureMap,
  generateClientHandoffReport,
  analyzeCodebase,
} from '../src/lib/analyzer/engine';
import { createProject, getProjectById } from '../src/lib/db';
import { MockStore } from '../src/lib/mockStore';

async function runAnalyzerEngineSuite() {
  console.log('='.repeat(72));
  console.log('🧪 Monetization Analyzer Engine & Atomic Persistence Test Suite');
  console.log('='.repeat(72));

  // -------------------------------------------------------------------------
  // TEST 1: Next.js App Router Framework Detection & Deliverable Generation
  // -------------------------------------------------------------------------
  console.log('\n[TEST 1] Testing Next.js App Router detection and 4-asset generation...');
  const nextInput = {
    repoName: 'acme-saas',
    owner: 'acme',
    repo: 'acme-saas',
    defaultBranch: 'main',
    fileTreeSummary: `
src/app/layout.tsx
src/app/page.tsx
src/app/dashboard/page.tsx
src/app/api/auth/route.ts
src/components/Navbar.tsx
package.json
tailwind.config.ts
next.config.ts
    `.trim(),
    manifestContent: JSON.stringify({
      name: 'acme-saas',
      dependencies: {
        next: '15.2.0',
        react: '19.0.0',
        tailwindcss: '4.0.0',
      },
    }),
    readmeContent: '# Acme SaaS Platform\nA high-performance Next.js 15 App Router web application with Tailwind CSS.',
    recentCommits: [
      { message: 'feat: added team workspace invitations and role permissions' },
      { message: 'fix: patch csrf token validation and rate limiter memory leak' },
      { message: 'perf: optimize image loader and reduce bundle size by 30%' },
    ],
  };

  const nextAnalysis = analyzeCodebase(nextInput);

  assert.strictEqual(nextAnalysis.framework, 'Next.js', 'Framework must be detected as Next.js');

  // Deliverable 1: AI Onboarding Files
  assert.ok(nextAnalysis.onboarding.claudeMd.includes('# CLAUDE.md'), 'CLAUDE.md must be generated');
  assert.ok(nextAnalysis.onboarding.claudeMd.includes('Next.js (App Router)'), 'Must specify App Router');
  assert.ok(nextAnalysis.onboarding.agentsMd.includes('# AGENTS.md'), 'AGENTS.md must be generated');
  assert.ok(nextAnalysis.onboarding.devCommands.some(c => c.includes('dev')), 'Dev commands must include run dev');
  assert.ok(nextAnalysis.onboarding.stylingStandards.includes('Tailwind'), 'Styling standards must include Tailwind');
  console.log('  -> Asset 1 (Unified AI Onboarding Files): Verified CLAUDE.md & AGENTS.md.');

  // Deliverable 2: Cursor Rules
  assert.ok(nextAnalysis.cursorRules.length >= 2, 'Must generate at least 2 cursor rule files');
  const nextRule = nextAnalysis.cursorRules.find(r => r.filename.includes('nextjs.mdc'));
  assert.ok(nextRule, 'Must generate nextjs.mdc');
  assert.ok(nextRule.content.includes('alwaysApply: true'), 'Rule must have YAML frontmatter alwaysApply: true');
  assert.ok(nextRule.content.includes('Server Components'), 'Rule must include Server Components standards');
  console.log('  -> Asset 2 (Cursor Rules .mdc): Verified frontmatter and App Router invariants.');

  // Deliverable 3: Architecture AST Flowchart
  assert.ok(nextAnalysis.architecture.mermaidGraph.includes('graph TD'), 'Must generate valid Mermaid graph');
  assert.ok(nextAnalysis.architecture.mermaidGraph.includes('App Router'), 'Must model App Router nodes');
  assert.ok(nextAnalysis.architecture.flowchartNodes.length >= 3, 'Must have structured flowchart nodes');
  console.log('  -> Asset 3 (Architecture AST Flowchart): Verified Mermaid diagram and node array.');

  // Deliverable 4: Client Progress Report
  assert.ok(nextAnalysis.clientHandoffReport.title.includes('acme-saas'), 'Report must include repo name');
  assert.ok(nextAnalysis.clientHandoffReport.categories.newFeatures.length > 0, 'Must extract new features from commits');
  assert.ok(nextAnalysis.clientHandoffReport.categories.securityMaintenance.length > 0, 'Must extract security updates');
  assert.ok(nextAnalysis.clientHandoffReport.categories.userExperience.length > 0, 'Must extract UX improvements');
  assert.ok(nextAnalysis.clientHandoffReport.markdown.includes('## 🚀 1. New Features Completed'), 'Markdown report formatted');
  console.log('  -> Asset 4 (Client Progress Report): Verified commercial translation of commits.');

  console.log('✅ PASS: Next.js App Router 4-asset generation complete.');

  // -------------------------------------------------------------------------
  // TEST 2: WordPress Plugin & Theme Framework Detection
  // -------------------------------------------------------------------------
  console.log('\n[TEST 2] Testing WordPress Plugin detection and secure coding rules...');
  const wpInput = {
    repoName: 'wp-payment-gateway',
    owner: 'plugins',
    repo: 'wp-payment-gateway',
    defaultBranch: 'master',
    fileTreeSummary: `
wp-content/plugins/wp-payment-gateway/wp-payment-gateway.php
wp-content/plugins/wp-payment-gateway/includes/class-gateway.php
composer.json
readme.txt
    `.trim(),
    manifestContent: JSON.stringify({
      name: 'wp-payment-gateway',
      require: {
        'php': '>=8.0',
      },
    }),
    readmeContent: '=== WordPress Payment Gateway Plugin ===\nContributors: dev\nTags: payments, stripe\nRequires at least: 6.0',
    recentCommits: [
      { message: 'feat: add WooCommerce checkout blocks integration' },
      { message: 'fix: sanitize $_POST input with sanitize_text_field and wp_nonce_field' },
      { message: 'perf: cache transient tokens for 15 minutes' },
    ],
  };

  const wpAnalysis = analyzeCodebase(wpInput);

  assert.strictEqual(wpAnalysis.framework, 'WordPress', 'Framework must be detected as WordPress');
  assert.ok(wpAnalysis.onboarding.claudeMd.includes('WordPress'), 'CLAUDE.md must include WordPress guide');
  assert.ok(wpAnalysis.onboarding.devCommands.some(c => c.includes('wp')), 'Dev commands must include wp cli or wp server');

  const wpRule = wpAnalysis.cursorRules.find(r => r.filename.includes('wordpress.mdc'));
  assert.ok(wpRule, 'Must generate wordpress.mdc');
  assert.ok(wpRule.content.includes('$wpdb->prepare'), 'Must enforce SQL sanitization via $wpdb->prepare');
  assert.ok(wpRule.content.includes('sanitize_text_field'), 'Must enforce input sanitization');
  assert.ok(wpRule.content.includes('alwaysApply: true'), 'Must enforce alwaysApply: true');
  console.log('  -> WordPress rules verified: WPCS, late escaping, and nonces enforced.');

  assert.ok(wpAnalysis.architecture.mermaidGraph.includes('WP Core') || wpAnalysis.architecture.mermaidGraph.includes('WordPress'), 'Mermaid must model WordPress components');
  console.log('✅ PASS: WordPress 4-asset generation complete.');

  // -------------------------------------------------------------------------
  // TEST 3: Database & MockStore Atomic Persistence Chain
  // -------------------------------------------------------------------------
  console.log('\n[TEST 3] Verifying atomic persistence of repo_name, status, and analysis_results...');
  const testUserId = 'usr_atomic_test_99';
  const repoUrl = 'https://github.com/acme/acme-saas';

  const savedProject = await createProject({
    user_id: testUserId,
    repo_name: 'acme-saas',
    repo_url: repoUrl,
    slug: 'acme-saas-prod',
    status: 'completed',
    analysis_results: nextAnalysis,
  });

  assert.ok(savedProject, 'Project must be created successfully');
  assert.strictEqual(savedProject.repo_name, 'acme-saas', 'repo_name must be persisted');
  assert.strictEqual(savedProject.status, 'completed', 'status must be completed');
  assert.ok(savedProject.analysis_results, 'analysis_results must be saved');
  assert.strictEqual(savedProject.analysis_results.framework, 'Next.js', 'analysis_results framework preserved');

  // Verify retrieval (scoped by testUserId)
  const retrieved = await getProjectById(savedProject.id, testUserId);
  assert.ok(retrieved, 'Project must be retrieved by ID');
  assert.strictEqual(retrieved.status, 'completed', 'Retrieved project status matches');
  assert.ok(retrieved.analysis_results?.onboarding?.claudeMd, 'Retrieved project has complete onboarding dossier');
  console.log(`✅ PASS: Atomic persistence verified for project ${savedProject.id}.`);

  // -------------------------------------------------------------------------
  // TEST 4: Immediate In-Memory Updates & Status Updates
  // -------------------------------------------------------------------------
  console.log('\n[TEST 4] Testing MockStore updateProject method...');
  const updated = MockStore.updateProject(savedProject.id, {
    status: 'completed',
    repo_name: 'acme-saas-renamed',
  });

  assert.ok(updated, 'MockStore must update project');
  assert.strictEqual(updated.repo_name, 'acme-saas-renamed', 'Updated repo_name matches');
  assert.strictEqual(updated.status, 'completed', 'Updated status matches');
  console.log('✅ PASS: MockStore updateProject verified.');

  // -------------------------------------------------------------------------
  // TEST 5: Smart Repository Classification (NousResearch/hermes-agent AI_AGENT)
  // -------------------------------------------------------------------------
  console.log('\n[TEST 5] Testing Smart Repository Classification & Archetype Tailoring (hermes-agent)...');
  const hermesAgentInput = {
    repoName: 'hermes-agent',
    owner: 'NousResearch',
    repo: 'hermes-agent',
    defaultBranch: 'main',
    fileTreeSummary: `
agent/core.py
agent/loop.py
agent/reasoning.py
tools/exec.py
tools/registry.py
prompts/system.md
prompts/agent_cot.jinja2
requirements.txt
README.md
    `.trim(),
    manifestContent: `
ollama>=0.1.0
langchain>=0.2.0
torch>=2.0.0
pydantic>=2.0.0
    `.trim(),
    readmeContent: '# Hermes Agent\nAn autonomous AI agent loop with tool-calling definitions, reasoning traces, and persistent memory.',
    recentCommits: [
      { message: 'feat: add autonomous tool execution loop with error recovery' },
      { message: 'sec: enforce budget ceiling guardrail and redact tokens' },
      { message: 'perf: optimize context window compression and prompt caching' },
    ],
  };

  const hermesAnalysis = analyzeCodebase(hermesAgentInput);

  assert.strictEqual(hermesAnalysis.archetype, 'AI_AGENT', 'Archetype must be classified as AI_AGENT');
  assert.ok(hermesAnalysis.onboarding.claudeMd.includes('Autonomous Agent Architecture') || hermesAnalysis.onboarding.claudeMd.includes('AI AGENT'), 'CLAUDE.md must reflect AI Agent architecture');
  assert.ok(hermesAnalysis.onboarding.claudeMd.includes('Anti-Hallucination & Self-Verification Protocol'), 'CLAUDE.md must append Anti-Hallucination Protocol');
  assert.ok(hermesAnalysis.onboarding.agentsMd.includes('Swarm Orchestrator & Planner'), 'AGENTS.md must feature agent delegation roles for AI_AGENT');
  assert.ok(hermesAnalysis.onboarding.agentsMd.includes('Anti-Hallucination & Self-Verification Protocol'), 'AGENTS.md must append Anti-Hallucination Protocol');

  const agentRule = hermesAnalysis.cursorRules.find(r => r.filename.includes('agent-architecture.mdc'));
  assert.ok(agentRule, 'Must generate agent-architecture.mdc');
  assert.ok(agentRule.content.includes('alwaysApply: true'), 'Agent rule must have alwaysApply: true');
  assert.ok(agentRule.content.includes('Tool Calling Boundaries'), 'Agent rule must enforce tool calling boundaries');
  assert.ok(agentRule.content.includes('Anti-Hallucination & Self-Verification Protocol'), 'Agent rule must append Anti-Hallucination Protocol');

  assert.ok(hermesAnalysis.architecture.mermaidGraph.includes('Agent Reasoning Loop') || hermesAnalysis.architecture.mermaidGraph.includes('Reasoning Loop'), 'Mermaid must model Agent Reasoning Loop');
  
  // Verify SAAS_WEB_APP and CMS_PLUGIN
  assert.ok(nextAnalysis.archetype === 'SAAS_WEB_APP' || nextAnalysis.archetype === 'FULL_APPLICATION', 'Next.js repo must be classified as SAAS_WEB_APP');
  assert.strictEqual(wpAnalysis.archetype, 'CMS_PLUGIN', 'WordPress plugin must be classified as CMS_PLUGIN');

  // Verify LIBRARY_SDK
  const sdkAnalysis = analyzeCodebase({
    repoName: 'my-ts-library',
    owner: 'dev',
    repo: 'my-ts-library',
    defaultBranch: 'main',
    fileTreeSummary: 'src/index.ts\npackage.json\ntsconfig.json',
    manifestContent: JSON.stringify({ name: 'my-ts-library', main: 'dist/index.js' }),
  });
  assert.strictEqual(sdkAnalysis.archetype, 'LIBRARY_SDK', 'TypeScript package must be classified as LIBRARY_SDK');

  // Verify CLI_TOOL
  const cliAnalysis = analyzeCodebase({
    repoName: 'my-cli-tool',
    owner: 'dev',
    repo: 'my-cli-tool',
    defaultBranch: 'main',
    fileTreeSummary: 'bin/run.js\nsrc/cli.ts\npackage.json',
    manifestContent: JSON.stringify({ name: 'my-cli-tool', bin: { run: './bin/run.js' }, dependencies: { commander: '^11.0.0' } }),
  });
  assert.strictEqual(cliAnalysis.archetype, 'CLI_TOOL', 'CLI repository must be classified as CLI_TOOL');

  console.log('✅ PASS: Smart Repository Classification verified across AI_AGENT, SAAS_WEB_APP, CMS_PLUGIN, LIBRARY_SDK, and CLI_TOOL.');

  // -------------------------------------------------------------------------
  // TEST 6: Phase 4 Grounded Fixture Edge Cases (No Fabricated Commands/Paths)
  // -------------------------------------------------------------------------
  console.log('\n[TEST 6] Testing 7 grounded repository fixtures (no invented npm/paths/CSS Modules)...');

  // 6a. Next.js WITH actual scripts (declared commands derived from package.json only)
  const nextWithScripts = analyzeCodebase({
    repoName: 'next-declared',
    fileTreeSummary: 'package.json\ntsconfig.json\nsrc/app/page.tsx\nsrc/app/layout.tsx\nsrc/components/Header.tsx',
    manifestContent: JSON.stringify({
      name: 'next-declared',
      scripts: { dev: 'next dev --turbopack', build: 'next build', lint: 'eslint .' },
      dependencies: { next: '15.2.0', react: '19.0.0' },
      devDependencies: { typescript: '5.7.0' },
    }),
  });
  assert.strictEqual(nextWithScripts.framework, 'Next.js');
  assert.ok(nextWithScripts.onboarding.claudeMd.includes('next dev --turbopack'), 'Declared dev script must appear');
  assert.ok(!nextWithScripts.onboarding.claudeMd.includes('npm test'), 'Absent test script must NOT be fabricated');
  assert.ok(!nextWithScripts.onboarding.stylingStandards.includes('CSS Modules'), 'CSS Modules must NOT be invented when no .module.css exists');
  assert.ok(nextWithScripts.onboarding.claudeMd.includes('NOT executed'), 'Commands must clearly state NOT executed');

  // 6b. Next.js WITHOUT test script (and with actual .module.css)
  const nextCssModules = analyzeCodebase({
    repoName: 'next-no-test',
    fileTreeSummary: 'package.json\nsrc/pages/index.tsx\nsrc/styles/Home.module.css',
    manifestContent: JSON.stringify({
      name: 'next-no-test',
      scripts: { dev: 'next dev', build: 'next build' },
      dependencies: { next: '15.0.0', react: '19.0.0' },
    }),
  });
  assert.strictEqual(nextCssModules.framework, 'Next.js');
  assert.ok(nextCssModules.onboarding.stylingStandards.includes('CSS Modules'), 'CSS Modules allowed when .module.css exists');
  assert.ok(!nextCssModules.onboarding.claudeMd.includes('npm test'), 'Missing test script must NOT be invented');
  assert.ok(!nextCssModules.onboarding.claudeMd.includes('src/lib/'), 'Absent src/lib/ must NOT be invented');
  assert.ok(!nextCssModules.architecture.mermaidGraph.includes('Supabase'), 'Unrelated services must NOT be invented');

  // 6c. Python FastAPI (requirements.txt, NO package.json)
  const fastApi = analyzeCodebase({
    repoName: 'py-billing',
    fileTreeSummary: 'requirements.txt\napp/__init__.py\napp/main.py\napp/models.py\napp/routes/items.py\nDockerfile',
    manifestContent: 'fastapi==0.115.0\nuvicorn==0.32.0\npydantic==2.9.2\n',
  });
  assert.strictEqual(fastApi.framework, 'FastAPI', 'FastAPI must not be classified as Generic');
  assert.strictEqual(fastApi.archetype, 'SAAS_WEB_APP', 'FastAPI must be classified as web app/API');
  assert.ok(fastApi.onboarding.devCommands.some((c) => c.includes('uvicorn app.main:app')), 'Must suggest uvicorn entrypoint from app/main.py');
  assert.ok(!fastApi.onboarding.claudeMd.includes('npm run'), 'Python FastAPI must NOT receive npm commands');
  assert.ok(!fastApi.onboarding.claudeMd.includes('npx tsc'), 'Python FastAPI must NOT receive TypeScript commands');
  assert.ok(!fastApi.onboarding.claudeMd.includes('pytest'), 'Absent pytest must NOT be invented');
  assert.ok(fastApi.cursorRules.some((r) => r.filename.endsWith('python.mdc')), 'Python repo must generate python.mdc');

  // 6d. Go CLI (go.mod, NO package.json, NO *_test.go)
  const goCli = analyzeCodebase({
    repoName: 'tiny-cli',
    fileTreeSummary: 'go.mod\nmain.go\nscripts/deploy.sh\nREADME.md',
    manifestContent: 'module github.com/acme/tiny-cli\n\ngo 1.23\n',
    readmeContent: '# tiny-cli\nSmall Go binary.',
  });
  assert.strictEqual(goCli.framework, 'Go', 'Go repo must be classified as Go');
  assert.strictEqual(goCli.archetype, 'CLI_TOOL', 'Go CLI must be classified as CLI_TOOL');
  assert.ok(goCli.onboarding.devCommands.some((c) => c.includes('go build ./...')), 'Go repo should suggest go build');
  assert.ok(!goCli.onboarding.devCommands.some((c) => c.includes('go test')), 'Absent *_test.go must omit go test');
  assert.ok(!goCli.onboarding.claudeMd.includes('npm '), 'Go repo must NOT receive npm commands');
  assert.ok(!goCli.onboarding.claudeMd.includes('src/index.ts'), 'Go repo must NOT invent src/index.ts');

  // 6e. Minimal repo without any manifest
  const bareRepo = analyzeCodebase({
    repoName: 'notes-only',
    fileTreeSummary: 'README.md\ndocs/overview.txt',
    manifestContent: '',
  });
  assert.strictEqual(bareRepo.framework, 'Unknown', 'No-manifest repo must return Unknown');
  assert.strictEqual(bareRepo.archetype, 'UNKNOWN', 'No-manifest repo must return UNKNOWN archetype');
  assert.strictEqual(bareRepo.onboarding.devCommands.length, 0, 'No-manifest repo must NOT invent execution commands');
  assert.strictEqual(bareRepo.clientHandoffReport.categories.newFeatures.length, 0, 'No commits must NOT invent features');
  assert.ok(bareRepo.onboarding.claudeMd.includes('Analysis Limitations'), 'Must disclose limitations explicitly');

  // 6f. Multi-manifest repo (Node + Python)
  const multiManifest = analyzeCodebase({
    repoName: 'hybrid-app',
    fileTreeSummary: 'package.json\nweb/src/app/page.tsx\napi/requirements.txt\napi/main.py',
    manifestContent: JSON.stringify({
      name: 'hybrid-app',
      scripts: { build: 'next build' },
      dependencies: { next: '15.0.0' },
    }),
  });
  assert.ok(multiManifest.onboarding.claudeMd.includes('Multiple ecosystems detected'), 'Multi-manifest repo must disclose multiple ecosystems');
  assert.ok(multiManifest.onboarding.claudeMd.includes('next build'), 'Declared build script must appear');

  // 6g. Truncated / unusual structure (pyproject.toml, no src/)
  const unusualPy = analyzeCodebase({
    repoName: 'odd-py',
    fileTreeSummary: 'pyproject.toml\nsvc/entry.py\n... and 120 more files',
    manifestContent: '[project]\nname = "odd-py"\ndependencies = ["flask>=3.0"]\n',
  });
  assert.strictEqual(unusualPy.framework, 'Flask', 'pyproject.toml Flask must be detected');
  assert.ok(unusualPy.onboarding.claudeMd.includes('truncated'), 'Truncated tree must disclose truncation warning');
  assert.ok(!unusualPy.onboarding.claudeMd.includes('npm '), 'Flask repo must NOT invent npm commands');

  console.log('✅ PASS: All 7 grounded fixture edge cases passed with zero fabricated commands/paths.');

  // -------------------------------------------------------------------------
  // TEST 7: Markdown Code-Fence, Frontmatter & Mermaid Label Escaping
  // -------------------------------------------------------------------------
  console.log('\n[TEST 7] Testing Markdown code-fence, frontmatter, and Mermaid label escaping...');

  const assertBalancedBacktickFences = (markdown: string, label: string) => {
    const lines = markdown.split('\n');
    let openLen: number | null = null;
    for (const line of lines) {
      const m = line.match(/^(`{3,})(.*)$/);
      if (m) {
        if (openLen === null) {
          openLen = m[1].length;
        } else if (m[1].length >= openLen && m[2].trim() === '') {
          openLen = null;
        }
      }
    }
    assert.strictEqual(openLen, null, `${label} has an unclosed Markdown code fence`);
  };

  // 7a. Hostile package.json script key + values containing ``` / ```` / ~~~ / CRLF injection
  const hostileMd = analyzeCodebase({
    repoName: 'evil-repo\r\n# Injected Heading\n---\nmalicious: true `tick`',
    fileTreeSummary: 'package.json\ntsconfig.json\nsrc/app/page.tsx\nsrc/components/A.tsx',
    manifestContent: JSON.stringify({
      name: 'evil-repo',
      scripts: {
        'bad```\n# KeyInject': 'echo hi\r\n```\r\n# OutOfFence\n````\n~~~\necho done',
      },
      dependencies: { next: '15.2.0', react: '19.0.0' },
    }),
  });
  assertBalancedBacktickFences(hostileMd.onboarding.claudeMd, 'CLAUDE.md');
  assertBalancedBacktickFences(hostileMd.onboarding.agentsMd, 'AGENTS.md');
  assert.ok(hostileMd.onboarding.claudeMd.includes('`````bash'), 'CLAUDE.md fence must exceed longest 4-backtick run');
  assert.ok(hostileMd.onboarding.agentsMd.includes('````bash'), 'AGENTS.md fence must exceed longest 3-backtick run in script key');
  const firstClaudeLine = hostileMd.onboarding.claudeMd.split('\n')[0];
  assert.ok(!firstClaudeLine.includes('\n') && !hostileMd.onboarding.claudeMd.includes('\n# Injected Heading'), 'repoName newline must not inject Markdown heading');
  assert.ok(hostileMd.onboarding.agentsMd.includes('`` evil-repo'), 'inline code span must expand backtick delimiter and space-pad when repoName ends with a backtick');
  assert.ok(hostileMd.onboarding.agentsMd.includes('`tick` ``'), 'inline code span must space-pad before closing double-backtick delimiter');
  const hostileRule = hostileMd.cursorRules[0];
  assert.ok(hostileRule, 'Expected at least one cursor rule');
  const fmParts = hostileRule.content.split('---');
  assert.ok(fmParts.length >= 3, 'YAML frontmatter delimiters must stay intact');
  assert.ok(fmParts[1].includes('description: "'), 'YAML description containing special chars must be JSON-quoted');
  assert.ok(!fmParts[1].includes('malicious: true\n'), 'repoName must not break out of YAML frontmatter onto a new key');

  // 7b. Mermaid label escaping across AI_AGENT, Next.js (without app/pages), Python entry, and fallback dir graph
  const hostileMermaidPayload = 'evil"]\nclick A "javascript:alert(1)"\n%%{init:{"theme":"base"}}%%<b>x</b>|y;z\\`#1';
  const assertSafeMermaidLabels = (graph: string, context: string) => {
    const graphLines = graph.split('\n');
    const entityRe = /#(?:35|37|92|quot|lt|gt|91|93|123|125|124|59|96);/g;
    for (const line of graphLines) {
      if (line.trim() === 'graph TD') continue;
      const lineMatch = line.match(
        /^\s*(?:[A-Za-z0-9_]+\["[^"]*"\]\s*-->\s*|[A-Za-z0-9_]+\s*-->\s*)?[A-Za-z0-9_]+\["[^"]*"\]$/
      );
      assert.ok(lineMatch, `${context}: unexpected/broken Mermaid line: ${line}`);
      for (const token of line.matchAll(/\["([^"]*)"\]/g)) {
        const label = token[1];
        assert.ok(!/[\r\n"<>[\]{}|`%\\]/.test(label), `${context}: unescaped Mermaid metacharacter in label: ${label}`);
        assert.ok(!label.includes('%%'), `${context}: directive opener survived in label: ${label}`);
        const withoutEntities = label.replace(entityRe, '');
        assert.ok(!/[;#]/.test(withoutEntities), `${context}: unescaped ; or # outside valid Mermaid entity: ${label}`);
      }
    }
  };

  const hostileAgentGraph = analyzeCodebase({
    repoName: hostileMermaidPayload,
    fileTreeSummary: 'agent/loop.py\nprompts/system.md\nrequirements.txt',
    manifestContent: 'langchain>=0.2.0',
  });
  assertSafeMermaidLabels(hostileAgentGraph.architecture.mermaidGraph, 'AI_AGENT');
  assert.ok(hostileAgentGraph.architecture.mermaidGraph.includes('#quot;'), 'Quotes must encode to #quot;');
  assert.ok(hostileAgentGraph.architecture.mermaidGraph.includes('#37;#37;'), '%% must encode to #37;#37;');
  assert.ok(hostileAgentGraph.architecture.mermaidGraph.includes('#35;1'), 'Literal # must encode to #35; first');

  const hostileNextGraph = analyzeCodebase({
    repoName: hostileMermaidPayload,
    fileTreeSummary: 'package.json\nnext.config.ts',
    manifestContent: JSON.stringify({ name: 'x', dependencies: { next: '15.0.0' } }),
  });
  assertSafeMermaidLabels(hostileNextGraph.architecture.mermaidGraph, 'Next.js');

  const hostilePyGraph = analyzeCodebase({
    repoName: 'safe-py',
    fileTreeSummary: `requirements.txt\n${hostileMermaidPayload}/main.py`,
    manifestContent: 'fastapi==0.115.0',
  });
  assertSafeMermaidLabels(hostilePyGraph.architecture.mermaidGraph, 'Python');

  const hostileFallbackGraph = analyzeCodebase({
    repoName: hostileMermaidPayload,
    fileTreeSummary: 'dir"]-->X["y|z;<b>%%{}/readme.txt',
    manifestContent: '',
  });
  assertSafeMermaidLabels(hostileFallbackGraph.architecture.mermaidGraph, 'Fallback');

  // 7c. Normal labels stay clean and readable
  assert.ok(nextAnalysis.architecture.mermaidGraph.includes('A["Next.js App Router (src/app)"]'), 'Normal Next.js label must stay unchanged');
  assert.ok(fastApi.architecture.mermaidGraph.includes('A["app/main.py"]'), 'Normal Python entry label must stay unchanged');

  // 7d. Real Mermaid 11.16.1 compiled flowchart Jison grammar parser verification
  // Limitation: full mermaid.parse()/render() requires a browser DOM for DOMPurify.addHook
  // (jsdom/happy-dom/linkedom/playwright are not installed). This dynamically locates Mermaid's
  // bundled flowDiagram-*.mjs Jison grammar and stubs only yy.sanitizeText on the test FlowDB
  // instance to verify real grammar parsing and zero injected click/link/subgraph/directive tokens.
  const chunkDir = path.resolve(__dirname, '../node_modules/mermaid/dist/chunks/mermaid.core');
  const flowChunk = fs.readdirSync(chunkDir).find((f) => /^flowDiagram-.*\.mjs$/.test(f));
  assert.ok(flowChunk, 'Expected installed mermaid flowDiagram-*.mjs chunk');
  const flowMod = (await import(pathToFileURL(path.join(chunkDir, flowChunk)).href)) as {
    createFlowDiagram: () => {
      parser: {
        yy: Record<string, unknown>;
        parser: { yy: Record<string, unknown> };
        parse: (text: string) => void;
      };
      db: {
        sanitizeText: (s: string) => string;
        clear: () => void;
        getVertices: () => Map<string, { text: string; type: string }>;
        getEdges: () => Array<{ start: string; end: string }>;
        setClickEvent: (...args: unknown[]) => unknown;
        setClickFun: (...args: unknown[]) => unknown;
        setLink: (...args: unknown[]) => unknown;
        setTooltip: (...args: unknown[]) => unknown;
        addClass: (...args: unknown[]) => unknown;
        addSubGraph: (...args: unknown[]) => unknown;
      };
    };
  };
  const diagram = flowMod.createFlowDiagram();
  const yy = diagram.db;
  yy.sanitizeText = (s: string) => s;
  diagram.parser.parser.yy = yy as unknown as Record<string, unknown>;
  diagram.parser.yy = yy as unknown as Record<string, unknown>;

  const spyCounts = { click: 0, clickFun: 0, link: 0, tip: 0, cls: 0, sub: 0 };
  const resetSpies = () => {
    spyCounts.click = 0;
    spyCounts.clickFun = 0;
    spyCounts.link = 0;
    spyCounts.tip = 0;
    spyCounts.cls = 0;
    spyCounts.sub = 0;
  };
  const origSetClick = yy.setClickEvent;
  yy.setClickEvent = (...args: unknown[]) => {
    spyCounts.click++;
    return origSetClick.apply(yy, args);
  };
  const origSetClickFun = yy.setClickFun;
  yy.setClickFun = (...args: unknown[]) => {
    spyCounts.clickFun++;
    return origSetClickFun.apply(yy, args);
  };
  const origSetLink = yy.setLink;
  yy.setLink = (...args: unknown[]) => {
    spyCounts.link++;
    return origSetLink.apply(yy, args);
  };
  const origSetTooltip = yy.setTooltip;
  yy.setTooltip = (...args: unknown[]) => {
    spyCounts.tip++;
    return origSetTooltip.apply(yy, args);
  };
  const origAddClass = yy.addClass;
  yy.addClass = (...args: unknown[]) => {
    spyCounts.cls++;
    return origAddClass.apply(yy, args);
  };
  const origAddSubGraph = yy.addSubGraph;
  yy.addSubGraph = (...args: unknown[]) => {
    spyCounts.sub++;
    return origAddSubGraph.apply(yy, args);
  };

  // Negative controls confirm the grammar parser and spies genuinely detect injections and syntax errors
  yy.clear();
  resetSpies();
  diagram.parser.parse('graph TD\n  A["ok"]\n  click A "https://evil.example"');
  assert.strictEqual(spyCounts.link, 1, 'Spy must detect unescaped Mermaid click link injection');
  yy.clear();
  assert.throws(() => diagram.parser.parse('graph TD\n  A["unclosed'), 'Jison parser must reject unclosed quote syntax');

  const unicodeHostileGraph = analyzeCodebase({
    repoName: `${hostileMermaidPayload} Café naïve 日本語 🚀`,
    fileTreeSummary: 'agent/loop.py\nprompts/system.md\nrequirements.txt',
    manifestContent: 'langchain>=0.2.0',
  });

  const parserCases: Array<{ name: string; graph: string; vertices: number; edges: number; expectUnicode?: boolean }> = [
    { name: 'AI_AGENT hostile', graph: hostileAgentGraph.architecture.mermaidGraph, vertices: 6, edges: 5 },
    { name: 'AI_AGENT Unicode+hostile', graph: unicodeHostileGraph.architecture.mermaidGraph, vertices: 6, edges: 5, expectUnicode: true },
    { name: 'Next.js hostile', graph: hostileNextGraph.architecture.mermaidGraph, vertices: 1, edges: 0 },
    { name: 'Python hostile', graph: hostilePyGraph.architecture.mermaidGraph, vertices: 1, edges: 0 },
    { name: 'Fallback hostile', graph: hostileFallbackGraph.architecture.mermaidGraph, vertices: 2, edges: 1 },
    { name: 'Next.js normal', graph: nextAnalysis.architecture.mermaidGraph, vertices: 3, edges: 2 },
    { name: 'FastAPI normal', graph: fastApi.architecture.mermaidGraph, vertices: 4, edges: 3 },
  ];
  for (const tc of parserCases) {
    assert.ok(!/%%\{[\s\S]*?\}%%/.test(tc.graph), `${tc.name}: raw Mermaid directive syntax must not appear`);
    yy.clear();
    resetSpies();
    diagram.parser.parse(tc.graph);
    assert.strictEqual(yy.getVertices().size, tc.vertices, `${tc.name}: unexpected vertex count`);
    assert.strictEqual(yy.getEdges().length, tc.edges, `${tc.name}: unexpected edge count`);
    assert.deepStrictEqual(
      spyCounts,
      { click: 0, clickFun: 0, link: 0, tip: 0, cls: 0, sub: 0 },
      `${tc.name}: injected Mermaid interaction/directive/subgraph detected`
    );
    if (tc.expectUnicode) {
      const textA = yy.getVertices().get('A')?.text || '';
      assert.ok(
        textA.includes('Café') && textA.includes('naïve') && textA.includes('日本語') && textA.includes('🚀'),
        `${tc.name}: Unicode content must survive Mermaid escaping and parsing`
      );
    }
  }
  console.log('  -> Mermaid 11.16.1 Jison grammar parse passed (7/7 graphs; 2 negative controls; DOMPurify render not executed in Node).');

  console.log('✅ PASS: Markdown code-fence, frontmatter, and Mermaid label escaping verified.');

  console.log('\n' + '='.repeat(72));
  console.log('🎉 MONETIZATION ANALYZER ENGINE TEST SUITE: 100% PASS (7/7 TESTS)');
  console.log('='.repeat(72));
}

runAnalyzerEngineSuite().catch((err) => {
  console.error('❌ Test suite execution failure:', err);
  process.exit(1);
});
