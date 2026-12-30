import { safeSanitizeSecrets, MAX_SCAN_FILE_SIZE_BYTES } from '../github';
import { AnalyzedCodebaseOutputs, RepositoryArchetype } from '../types';

export interface CodebaseAnalysisInput {
  repoName: string;
  owner?: string;
  repo?: string;
  defaultBranch?: string;
  fileTreeSummary?: string;
  filePaths?: string[];
  manifestContent?: string;
  readmeContent?: string;
  parsedDependencies?: Record<string, string>;
  recentCommits?: Array<{ message: string; author?: string; sha?: string; date?: string }>;
}

export type DetectedFramework = AnalyzedCodebaseOutputs['framework'];

export type DetectedEcosystem =
  | 'node'
  | 'python'
  | 'go'
  | 'rust'
  | 'php'
  | 'ruby'
  | 'terraform'
  | 'unknown';

interface ParsedManifestInfo {
  ecosystems: DetectedEcosystem[];
  primaryEcosystem: DetectedEcosystem;
  hasPackageJson: boolean;
  hasRequirementsTxt: boolean;
  hasPyprojectToml: boolean;
  hasSetupPy: boolean;
  hasGoMod: boolean;
  hasCargoToml: boolean;
  hasComposerJson: boolean;
  hasGemfile: boolean;
  packageJson: {
    name?: string;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    bin?: string | Record<string, string>;
    main?: string;
    exports?: unknown;
  } | null;
  depNames: Set<string>;
  paths: string[];
  lowerPaths: string[];
  isTruncatedTree: boolean;
}

function normalizeTreePaths(input: CodebaseAnalysisInput): { paths: string[]; isTruncatedTree: boolean } {
  const rawLines = input.filePaths
    ? input.filePaths
    : (input.fileTreeSummary || '').split('\n');

  let isTruncatedTree = false;
  const paths: string[] = [];

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^\.\.\.\s*and\s+\d+\s+more/i.test(trimmed) || trimmed.includes('[truncated')) {
      isTruncatedTree = true;
      continue;
    }
    const cleaned = trimmed
      .replace(/^\[(DIR|FILE)\]\s*/i, '')
      .replace(/\s*\([\d.]+\s*(?:KB|bytes|MB|B)\)\s*$/i, '')
      .replace(/\\/g, '/')
      .replace(/^\.\//, '')
      .trim();
    if (cleaned) paths.push(cleaned);
  }

  return { paths, isTruncatedTree };
}

function parseManifestInfo(input: CodebaseAnalysisInput): ParsedManifestInfo {
  const { paths, isTruncatedTree } = normalizeTreePaths(input);
  const lowerPaths = paths.map((p) => p.toLowerCase());
  const rawManifest = (input.manifestContent || '').trim();
  const manifestLower = rawManifest.toLowerCase();

  let packageJson: ParsedManifestInfo['packageJson'] = null;
  if (rawManifest.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawManifest);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const looksLikePackageJson =
          'scripts' in parsed ||
          'dependencies' in parsed ||
          'devDependencies' in parsed ||
          'peerDependencies' in parsed ||
          'bin' in parsed ||
          'main' in parsed ||
          'exports' in parsed ||
          lowerPaths.some((p) => p === 'package.json' || p.endsWith('/package.json'));
        if (looksLikePackageJson) {
          packageJson = parsed;
        }
      }
    } catch {
      packageJson = null;
    }
  }

  const depNames = new Set<string>();
  const addDeps = (obj?: Record<string, string>) => {
    if (!obj || typeof obj !== 'object') return;
    for (const key of Object.keys(obj)) {
      if (key) depNames.add(key.toLowerCase().trim());
    }
  };
  addDeps(input.parsedDependencies);
  if (packageJson) {
    addDeps(packageJson.dependencies);
    addDeps(packageJson.devDependencies);
  }

  const hasFile = (suffix: string) =>
    lowerPaths.some((p) => p === suffix || p.endsWith(`/${suffix}`));
  const hasExt = (ext: string) => lowerPaths.some((p) => p.endsWith(ext));

  const hasPackageJson = Boolean(packageJson) || hasFile('package.json');
  const hasRequirementsTxt =
    hasFile('requirements.txt') || /^[\w.-]+\s*(?:==|>=|<=|~=|!=)/m.test(rawManifest);
  const hasPyprojectToml =
    hasFile('pyproject.toml') || manifestLower.includes('[project]') || manifestLower.includes('[tool.poetry]');
  const hasSetupPy = hasFile('setup.py');
  const hasGoMod =
    hasFile('go.mod') || /^module\s+\S+/m.test(rawManifest) && /^go\s+\d+\.\d+/m.test(rawManifest);
  const hasCargoToml =
    hasFile('cargo.toml') || (manifestLower.includes('[package]') && manifestLower.includes('[dependencies]'));
  const hasComposerJson =
    hasFile('composer.json') || (rawManifest.startsWith('{') && manifestLower.includes('"require"'));
  const hasGemfile = hasFile('gemfile');
  const hasTerraform = hasExt('.tf') || lowerPaths.some((p) => p.includes('terraform/'));

  // Extract package tokens from Python requirements / pyproject / Go / Cargo when manifestContent is text
  if (hasRequirementsTxt || hasPyprojectToml || hasSetupPy) {
    for (const line of rawManifest.split(/\r?\n/)) {
      const cleaned = line.trim().replace(/^["']|["'],?$/g, '');
      if (!cleaned || cleaned.startsWith('#') || cleaned.startsWith('[')) continue;
      const pkgMatch = cleaned.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(?:==|>=|<=|~=|!=|=)/);
      if (pkgMatch) depNames.add(pkgMatch[1].toLowerCase());
    }
  }
  if (hasGoMod) {
    for (const line of rawManifest.split(/\r?\n/)) {
      const modMatch = line.trim().match(/^([a-z0-9.-]+\.[a-z]{2,}\/[^\s]+)\s+v/i);
      if (modMatch) depNames.add(modMatch[1].toLowerCase());
    }
  }
  if (hasCargoToml) {
    let inDeps = false;
    for (const line of rawManifest.split(/\r?\n/)) {
      const t = line.trim();
      if (t.startsWith('[')) {
        inDeps = /^\[(?:dev-|build-)?dependencies\]$/i.test(t);
        continue;
      }
      if (inDeps) {
        const crateMatch = t.match(/^([A-Za-z0-9_-]+)\s*=/);
        if (crateMatch) depNames.add(crateMatch[1].toLowerCase());
      }
    }
  }

  const ecosystems: DetectedEcosystem[] = [];
  if (hasPackageJson || hasExt('.ts') || hasExt('.tsx') || hasExt('.js') || hasExt('.jsx') || hasExt('.mjs')) {
    if (hasPackageJson || !hasGoMod && !hasRequirementsTxt && !hasPyprojectToml && !hasCargoToml) {
      if (hasPackageJson || hasExt('.ts') || hasExt('.tsx') || hasExt('.js') || hasExt('.jsx') || hasExt('.mjs')) {
        ecosystems.push('node');
      }
    }
  }
  if (hasRequirementsTxt || hasPyprojectToml || hasSetupPy || hasExt('.py')) {
    ecosystems.push('python');
  }
  if (hasGoMod || hasExt('.go')) {
    ecosystems.push('go');
  }
  if (hasCargoToml || hasExt('.rs')) {
    ecosystems.push('rust');
  }
  if (hasComposerJson || hasExt('.php')) {
    ecosystems.push('php');
  }
  if (hasGemfile || hasExt('.rb')) {
    ecosystems.push('ruby');
  }
  if (hasTerraform) {
    ecosystems.push('terraform');
  }

  // Primary ecosystem favors explicit manifests in deterministic order
  let primaryEcosystem: DetectedEcosystem = 'unknown';
  if (hasGoMod && !hasPackageJson) primaryEcosystem = 'go';
  else if ((hasRequirementsTxt || hasPyprojectToml || hasSetupPy) && !hasPackageJson) primaryEcosystem = 'python';
  else if (hasCargoToml && !hasPackageJson) primaryEcosystem = 'rust';
  else if (hasComposerJson && !hasPackageJson) primaryEcosystem = 'php';
  else if (hasPackageJson) primaryEcosystem = 'node';
  else if (hasGoMod) primaryEcosystem = 'go';
  else if (hasRequirementsTxt || hasPyprojectToml || hasSetupPy) primaryEcosystem = 'python';
  else if (hasCargoToml) primaryEcosystem = 'rust';
  else if (hasComposerJson) primaryEcosystem = 'php';
  else if (hasGemfile) primaryEcosystem = 'ruby';
  else if (hasTerraform) primaryEcosystem = 'terraform';
  else if (ecosystems.length > 0) primaryEcosystem = ecosystems[0];

  return {
    ecosystems,
    primaryEcosystem,
    hasPackageJson,
    hasRequirementsTxt,
    hasPyprojectToml,
    hasSetupPy,
    hasGoMod,
    hasCargoToml,
    hasComposerJson,
    hasGemfile,
    packageJson,
    depNames,
    paths,
    lowerPaths,
    isTruncatedTree,
  };
}

function hasPathLike(lowerPaths: string[], candidate: string): boolean {
  const c = candidate.toLowerCase().replace(/^\.\//, '');
  return lowerPaths.some((p) => p === c || p.endsWith(`/${c}`) || p.startsWith(`${c}/`) || p.includes(`/${c}/`));
}

/**
 * Detects framework, ecosystem, and architectural stack strictly from repository evidence.
 */
export function detectFramework(input: CodebaseAnalysisInput): {
  framework: DetectedFramework;
  details: {
    hasAppRouter: boolean;
    hasPagesRouter: boolean;
    styling: 'Tailwind CSS' | 'CSS Modules' | 'WordPress Standards' | 'Standard CSS' | 'Not detected';
    isPlugin: boolean;
    isTheme: boolean;
    ecosystems: DetectedEcosystem[];
    primaryEcosystem: DetectedEcosystem;
  };
} {
  const info = parseManifestInfo(input);
  const { lowerPaths, depNames, ecosystems, primaryEcosystem } = info;
  const manifestLower = (input.manifestContent || '').toLowerCase();
  const readmeLower = (input.readmeContent || '').toLowerCase();

  const hasCssModules = lowerPaths.some((p) => p.endsWith('.module.css') || p.endsWith('.module.scss'));
  const hasCss = lowerPaths.some((p) => p.endsWith('.css') || p.endsWith('.scss'));
  const hasTailwind =
    depNames.has('tailwindcss') ||
    depNames.has('@tailwindcss/postcss') ||
    lowerPaths.some((p) => p.includes('tailwind.config') || p.endsWith('globals.css'));
  const detectedStyling: 'Tailwind CSS' | 'CSS Modules' | 'Standard CSS' | 'Not detected' = hasTailwind
    ? 'Tailwind CSS'
    : hasCssModules
    ? 'CSS Modules'
    : hasCss
    ? 'Standard CSS'
    : 'Not detected';

  // 1. WordPress Detection (require actual WordPress evidence, not bare plugins/ or themes/)
  const hasWpCore = lowerPaths.some(
    (p) => p.includes('wp-config.php') || p.includes('wp-content/') || p.includes('wp-includes/') || p.includes('wp-cli')
  );
  const isWpPlugin =
    hasWpCore && lowerPaths.some((p) => p.includes('plugins/')) ||
    readmeLower.includes('wordpress plugin') ||
    readmeLower.includes('=== wordpress') ||
    manifestLower.includes('wordpress');
  const isWpTheme =
    hasWpCore && lowerPaths.some((p) => p.includes('themes/')) ||
    (hasPathLike(lowerPaths, 'style.css') && readmeLower.includes('theme name:'));
  if (hasWpCore || isWpPlugin || isWpTheme) {
    return {
      framework: 'WordPress',
      details: {
        hasAppRouter: false,
        hasPagesRouter: false,
        styling: 'WordPress Standards',
        isPlugin: isWpPlugin,
        isTheme: isWpTheme,
        ecosystems,
        primaryEcosystem: primaryEcosystem === 'unknown' ? 'php' : primaryEcosystem,
      },
    };
  }

  // 2. Laravel Detection
  const isLaravel =
    hasPathLike(lowerPaths, 'artisan') ||
    (info.hasComposerJson && manifestLower.includes('laravel/framework'));
  if (isLaravel) {
    return {
      framework: 'Laravel',
      details: {
        hasAppRouter: false,
        hasPagesRouter: false,
        styling: detectedStyling,
        isPlugin: false,
        isTheme: false,
        ecosystems,
        primaryEcosystem: 'php',
      },
    };
  }

  // 3. Next.js Detection (strict evidence: dependency or next.config, never bare pages/ in non-Node repos)
  const isNext =
    depNames.has('next') ||
    lowerPaths.some((p) => /(?:^|\/)next\.config\.(?:js|mjs|cjs|ts)$/.test(p));
  if (isNext) {
    const hasAppRouter = lowerPaths.some(
      (p) =>
        p.startsWith('src/app/') ||
        p.startsWith('app/layout.') ||
        p.startsWith('app/page.') ||
        p.includes('/src/app/') ||
        p.includes('/app/layout.') ||
        p.includes('/app/page.')
    );
    const hasPagesRouter = lowerPaths.some(
      (p) =>
        p.startsWith('src/pages/') ||
        p.startsWith('pages/') ||
        p.includes('/src/pages/') ||
        p.includes('/pages/')
    );
    return {
      framework: 'Next.js',
      details: {
        hasAppRouter,
        hasPagesRouter,
        styling: detectedStyling,
        isPlugin: false,
        isTheme: false,
        ecosystems,
        primaryEcosystem: 'node',
      },
    };
  }

  // 4. Python Ecosystems & Frameworks
  if (primaryEcosystem === 'python' || (!info.hasPackageJson && ecosystems.includes('python'))) {
    const hasFastApi = depNames.has('fastapi') || /\bfastapi\b/.test(manifestLower);
    const hasDjango = depNames.has('django') || /\bdjango\b/.test(manifestLower) || hasPathLike(lowerPaths, 'manage.py');
    const hasFlask = depNames.has('flask') || /\bflask\b/.test(manifestLower);
    return {
      framework: hasFastApi ? 'FastAPI' : hasDjango ? 'Django' : hasFlask ? 'Flask' : 'Python',
      details: {
        hasAppRouter: false,
        hasPagesRouter: false,
        styling: detectedStyling,
        isPlugin: false,
        isTheme: false,
        ecosystems,
        primaryEcosystem: 'python',
      },
    };
  }

  // 5. Go Ecosystem
  if (primaryEcosystem === 'go' || (!info.hasPackageJson && ecosystems.includes('go'))) {
    return {
      framework: 'Go',
      details: {
        hasAppRouter: false,
        hasPagesRouter: false,
        styling: detectedStyling,
        isPlugin: false,
        isTheme: false,
        ecosystems,
        primaryEcosystem: 'go',
      },
    };
  }

  // 6. Rust Ecosystem
  if (primaryEcosystem === 'rust' || (!info.hasPackageJson && ecosystems.includes('rust'))) {
    return {
      framework: 'Rust',
      details: {
        hasAppRouter: false,
        hasPagesRouter: false,
        styling: detectedStyling,
        isPlugin: false,
        isTheme: false,
        ecosystems,
        primaryEcosystem: 'rust',
      },
    };
  }

  // 7. Node.js / JS/TS Ecosystem without Next.js
  if (info.hasPackageJson) {
    return {
      framework: 'Node.js',
      details: {
        hasAppRouter: false,
        hasPagesRouter: false,
        styling: detectedStyling,
        isPlugin: false,
        isTheme: false,
        ecosystems,
        primaryEcosystem: 'node',
      },
    };
  }

  return {
    framework: 'Unknown',
    details: {
      hasAppRouter: false,
      hasPagesRouter: false,
      styling: detectedStyling,
      isPlugin: false,
      isTheme: false,
      ecosystems,
      primaryEcosystem,
    },
  };
}

/**
 * Classifies repository archetype from actual manifest, tree, and README evidence.
 * Returns 'UNKNOWN' when evidence is insufficient rather than forcing 'SAAS_WEB_APP'.
 */
export function detectArchetype(
  input: CodebaseAnalysisInput,
  framework?: DetectedFramework
): RepositoryArchetype {
  const info = parseManifestInfo(input);
  const { lowerPaths, depNames } = info;
  const manifest = (input.manifestContent || '').toLowerCase();
  const readme = (input.readmeContent || '').toLowerCase();
  const repoName = (input.repoName || input.repo || '').toLowerCase();
  const tree = lowerPaths.join('\n');

  // 1. AI Agent Signature
  const isAgentNamed =
    repoName.includes('agent') ||
    repoName.includes('autogpt') ||
    repoName.includes('hermes') ||
    repoName.includes('crewai') ||
    repoName.includes('langchain') ||
    repoName.includes('langgraph') ||
    repoName.includes('smolagents');

  const agentDepTerms = [
    'langchain',
    'langgraph',
    'crewai',
    'autogen',
    'openai',
    'anthropic',
    'llamaindex',
    'chromadb',
    'qdrant',
    'modelcontextprotocol',
    'smolagents',
    'litellm',
    'instructor',
    'ollama',
    'vllm',
  ];
  const hasAgentDeps =
    agentDepTerms.some((t) => Array.from(depNames).some((d) => d.includes(t))) ||
    ['langchain', 'langgraph', 'crewai', 'autogen', 'modelcontextprotocol', 'smolagents', 'litellm', 'instructor', 'chromadb', 'ollama', 'vllm'].some((t) =>
      manifest.includes(t)
    );

  const hasAgentStructure =
    tree.includes('agent/') ||
    tree.includes('agents/') ||
    tree.includes('agent.py') ||
    tree.includes('agent.ts') ||
    tree.includes('agent_loop') ||
    tree.includes('prompts/') ||
    tree.includes('memory.db') ||
    tree.includes('memory_store') ||
    (tree.includes('tools/') && (tree.includes('tool.py') || tree.includes('tools.py') || tree.includes('agent') || tree.includes('prompt') || isAgentNamed)) ||
    (tree.includes('mcp') && (tree.includes('tool') || tree.includes('agent') || tree.includes('server')));

  const hasAgentReadme =
    readme.includes('autonomous agent') ||
    readme.includes('multi-agent') ||
    readme.includes('agent loop') ||
    readme.includes('tool calling') ||
    readme.includes('hermes agent') ||
    readme.includes('ai agent') ||
    readme.includes('prompt chain');

  const hasSkillFile = tree.includes('skill.md') || tree.includes('skills/');
  const hasAgentKeywords =
    tree.includes('autogen') ||
    tree.includes('crewai') ||
    tree.includes('langchain') ||
    manifest.includes('langchain') ||
    manifest.includes('crewai') ||
    manifest.includes('autogen');

  if (
    hasAgentKeywords ||
    (hasSkillFile && (tree.includes('tools/') || tree.includes('prompts/') || tree.includes('agent') || isAgentNamed)) ||
    (isAgentNamed && (hasAgentStructure || hasAgentDeps || hasAgentReadme || tree.includes('tools/'))) ||
    (hasAgentDeps && (hasAgentStructure || hasAgentReadme)) ||
    (hasAgentStructure && (hasAgentReadme || hasAgentDeps || tree.includes('prompts/'))) ||
    tree.includes('agent_loop') ||
    (readme.includes('autonomous agent') && (tree.includes('agent') || tree.includes('tool')))
  ) {
    return 'AI_AGENT';
  }

  // 2. Agent Skill Signature
  const hasSkillMd = tree.includes('skill.md');
  const hasSkillsDir = tree.includes('skills/') || tree.includes('.claude/commands') || tree.includes('.claude/skills');
  const hasToolsJson = tree.includes('tools.json') || tree.includes('plugin.json') || manifest.includes('"skills"') || manifest.includes('"tools"');
  const isSkillRepo =
    repoName.includes('skill') ||
    repoName.includes('plugin') ||
    readme.includes('claude skill') ||
    readme.includes('agent skill') ||
    readme.includes('cursor ruleset');

  if (hasSkillMd || (hasSkillsDir && (isSkillRepo || hasToolsJson)) || (hasToolsJson && isSkillRepo)) {
    return 'AGENT_SKILL';
  }

  if (isAgentNamed || (hasAgentReadme && (tree.includes('prompt') || tree.includes('tool') || tree.includes('agent')))) {
    return 'AI_AGENT';
  }

  // 3. Infrastructure Signature
  const isInfra =
    lowerPaths.some((p) => p.endsWith('.tf')) ||
    tree.includes('terraform/') ||
    tree.includes('k8s/') ||
    tree.includes('kubernetes/') ||
    tree.includes('helm/') ||
    tree.includes('ansible/') ||
    (tree.includes('docker-compose') && !tree.includes('src/') && !tree.includes('app/'));

  if (isInfra && !tree.includes('src/app') && !tree.includes('src/pages')) {
    return 'FRAMEWORK_INFRA';
  }

  // 4. CMS Plugin / Theme Signature
  if (framework === 'WordPress') {
    return 'CMS_PLUGIN';
  }

  // 5. CLI Tool Signature (supports Node, Python, Go, Rust)
  const hasBinField = Boolean(info.packageJson?.bin) || manifest.includes('"bin":');
  const hasCliFiles =
    hasPathLike(lowerPaths, 'bin') ||
    hasPathLike(lowerPaths, 'cmd') ||
    lowerPaths.some((p) => /(?:^|\/)cli\.(?:ts|js|py|go|rs)$/.test(p)) ||
    (hasPathLike(lowerPaths, 'main.go') && !tree.includes('routes/') && !tree.includes('handlers/') && !readme.includes('http server') && !readme.includes('web api')) ||
    (hasPathLike(lowerPaths, 'main.rs') && !depNames.has('actix-web') && !depNames.has('axum'));
  const hasCliDeps = ['commander', 'yargs', 'argparse', 'click', 'typer', 'cobra', 'clap', 'meow', 'cac'].some((d) =>
    depNames.has(d)
  );
  const isCliRepo =
    repoName.includes('-cli') ||
    repoName.endsWith('cli') ||
    readme.includes('command line') ||
    readme.includes('cli tool') ||
    readme.includes('terminal utility') ||
    readme.includes('go binary');

  if (
    (hasBinField || hasCliFiles || hasCliDeps) &&
    !hasPathLike(lowerPaths, 'src/app') &&
    !hasPathLike(lowerPaths, 'src/pages') &&
    !depNames.has('fastapi') &&
    !depNames.has('django') &&
    !depNames.has('flask')
  ) {
    if (hasBinField || hasCliDeps || isCliRepo || hasPathLike(lowerPaths, 'cmd') || hasPathLike(lowerPaths, 'main.go')) {
      return 'CLI_TOOL';
    }
  }

  // 6. Web Application / API Service Signature
  const isWebAppFramework =
    framework === 'Next.js' ||
    framework === 'Laravel' ||
    framework === 'FastAPI' ||
    framework === 'Django' ||
    framework === 'Flask';
  const hasWebRoutes =
    hasPathLike(lowerPaths, 'src/app') ||
    hasPathLike(lowerPaths, 'src/pages') ||
    hasPathLike(lowerPaths, 'routes') ||
    hasPathLike(lowerPaths, 'views') ||
    hasPathLike(lowerPaths, 'templates') ||
    hasPathLike(lowerPaths, 'controllers');
  const hasWebDeps = [
    'next',
    'react-dom',
    'express',
    'fastify',
    'vue',
    'nuxt',
    'svelte',
    '@sveltejs/kit',
    'fastapi',
    'django',
    'flask',
    'rails',
    'gin',
    'echo',
    'fiber',
    'axum',
    'actix-web',
  ].some((d) => depNames.has(d));

  if (isWebAppFramework || hasWebRoutes || hasWebDeps) {
    return 'SAAS_WEB_APP';
  }

  // 7. Library / SDK Signature
  const isLibrary =
    Boolean(info.packageJson?.main) ||
    Boolean(info.packageJson?.exports) ||
    info.hasSetupPy ||
    (info.hasPyprojectToml && !hasWebDeps) ||
    info.hasCargoToml ||
    info.hasGoMod ||
    hasPathLike(lowerPaths, 'src/index.ts') ||
    hasPathLike(lowerPaths, 'index.ts') ||
    hasPathLike(lowerPaths, 'index.js');

  if (isLibrary) {
    return 'LIBRARY_SDK';
  }

  return 'UNKNOWN';
}

function summarizeExistingTopPaths(paths: string[]): string[] {
  if (paths.length === 0) return [];
  const topMap = new Map<string, number>();
  for (const p of paths) {
    const first = p.split('/')[0];
    if (first) topMap.set(first, (topMap.get(first) || 0) + 1);
  }
  return Array.from(topMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([name, count]) => (count > 1 ? `- \`${name}/\` (${count} indexed entries)` : `- \`${name}\``));
}

function deriveCommands(
  info: ParsedManifestInfo,
  framework: DetectedFramework,
  details: ReturnType<typeof detectFramework>['details']
): { declaredCommands: string[]; suggestedCommands: string[]; devCommands: string[]; limitations: string[] } {
  const declaredCommands: string[] = [];
  const suggestedCommands: string[] = [];
  const limitations: string[] = [];

  if (info.paths.length === 0) {
    limitations.push('No file tree paths were provided; architecture boundaries could not be inspected.');
  } else if (info.isTruncatedTree) {
    limitations.push('File tree was truncated; additional files, tests, or manifests may exist outside this snapshot.');
  }

  // 1. Declared npm scripts strictly from package.json
  const scripts = info.packageJson?.scripts;
  const hasScript = (name: string) => Boolean(scripts && typeof scripts[name] === 'string' && scripts[name].trim());
  if (scripts && typeof scripts === 'object') {
    for (const [name, cmd] of Object.entries(scripts)) {
      if (typeof cmd === 'string' && cmd.trim()) {
        declaredCommands.push(`npm run ${name} (declared in package.json: \`${cmd.trim()}\` — NOT executed)`);
      }
    }
  } else if (info.hasPackageJson) {
    limitations.push('package.json did not include a readable `scripts` object; listed Node commands are unverified suggestions.');
  }

  // 2. Ecosystem-grounded suggestions ONLY when tooling/files exist
  const hasTsConfig = hasPathLike(info.lowerPaths, 'tsconfig.json');
  const hasTypeScript = info.depNames.has('typescript') || hasTsConfig;
  if (info.hasPackageJson && hasTypeScript && !hasScript('typecheck')) {
    suggestedCommands.push('npx tsc --noEmit (suggested — TypeScript detected; NOT executed)');
  }

  if (framework === 'Next.js' && !hasScript('dev')) {
    suggestedCommands.push('npx next dev (suggested — Next.js detected without scripts.dev; NOT executed)');
  }
  if (framework === 'Next.js' && !hasScript('build')) {
    suggestedCommands.push('npx next build (suggested — Next.js detected without scripts.build; NOT executed)');
  }

  // 3. Python commands strictly from Python files/deps
  if (details.ecosystems.includes('python') || framework === 'FastAPI' || framework === 'Django' || framework === 'Flask' || framework === 'Python') {
    const hasFastApi = framework === 'FastAPI' || info.depNames.has('fastapi');
    const hasUvicorn = info.depNames.has('uvicorn');
    if (hasFastApi && hasUvicorn) {
      const pyEntry = info.paths.find((p) => /(?:^|\/)main\.py$/i.test(p));
      if (pyEntry) {
        const mod = pyEntry.replace(/\.py$/i, '').replace(/\//g, '.');
        suggestedCommands.push(`uvicorn ${mod}:app --reload (suggested — fastapi + uvicorn + ${pyEntry} detected; NOT executed)`);
      } else {
        suggestedCommands.push('uvicorn <module>:app --reload (suggested — fastapi + uvicorn detected; entrypoint not confirmed; NOT executed)');
      }
    }
    if (framework === 'Django' && hasPathLike(info.lowerPaths, 'manage.py')) {
      suggestedCommands.push('python manage.py runserver (suggested — manage.py detected; NOT executed)');
    }
    if (framework === 'Flask') {
      suggestedCommands.push('flask run (suggested — Flask detected; verify FLASK_APP entrypoint; NOT executed)');
    }
    const hasPytest =
      info.depNames.has('pytest') || info.lowerPaths.some((p) => /(?:^|\/)test_.*\.py$|_test\.py$/.test(p));
    if (hasPytest) {
      suggestedCommands.push('pytest (suggested — pytest or test_*.py detected; NOT executed)');
    }
    const hasMypy = info.depNames.has('mypy') || hasPathLike(info.lowerPaths, 'mypy.ini');
    if (hasMypy) {
      suggestedCommands.push('mypy . (suggested — mypy detected; NOT executed)');
    }
    if (suggestedCommands.length === 0 && !info.hasPackageJson) {
      limitations.push('No runnable Python framework/test command could be confirmed from provided manifests and tree.');
    }
  }

  // 4. Go commands strictly when Go manifest/files exist
  if (details.ecosystems.includes('go') || framework === 'Go') {
    suggestedCommands.push('go build ./... (suggested — Go module/source detected; NOT executed)');
    const hasGoTests = info.lowerPaths.some((p) => p.endsWith('_test.go'));
    if (hasGoTests) {
      suggestedCommands.push('go test ./... (suggested — *_test.go files detected; NOT executed)');
    } else {
      limitations.push('No *_test.go files found in indexed tree; test command omitted.');
    }
  }

  // 5. Rust commands strictly when Cargo/Rust exists
  if (details.ecosystems.includes('rust') || framework === 'Rust') {
    suggestedCommands.push('cargo build (suggested — Cargo.toml/.rs detected; NOT executed)');
    const hasRustTests = info.lowerPaths.some((p) => p.includes('tests/'));
    if (hasRustTests) {
      suggestedCommands.push('cargo test (suggested — tests/ detected; NOT executed)');
    }
  }

  // 6. WordPress / Laravel commands strictly when detected
  if (framework === 'WordPress') {
    suggestedCommands.push('wp server (suggested — WordPress detected; requires WP-CLI installed; NOT executed)');
    if (info.hasComposerJson) {
      suggestedCommands.push('composer install (suggested — composer.json detected; NOT executed)');
    }
    if (info.lowerPaths.some((p) => p.includes('phpcs'))) {
      suggestedCommands.push('phpcs --standard=WordPress (suggested — phpcs config detected; NOT executed)');
    }
    if (info.lowerPaths.some((p) => p.includes('phpunit'))) {
      suggestedCommands.push('phpunit (suggested — phpunit config detected; NOT executed)');
    }
  } else if (framework === 'Laravel') {
    if (hasPathLike(info.lowerPaths, 'artisan')) {
      suggestedCommands.push('php artisan serve (suggested — artisan detected; NOT executed)');
    }
    if (info.hasComposerJson) {
      suggestedCommands.push('composer install (suggested — composer.json detected; NOT executed)');
    }
  }

  // 7. Unknown / terraform / no-manifest honesty
  if (details.primaryEcosystem === 'terraform') {
    suggestedCommands.push('terraform validate (suggested — Terraform files detected; NOT executed)');
  }
  if (details.primaryEcosystem === 'unknown' && declaredCommands.length === 0 && suggestedCommands.length === 0) {
    limitations.push('Ecosystem could not be determined from manifests or file extensions; no execution commands were invented.');
  }
  if (details.ecosystems.length > 1) {
    limitations.push(`Multiple ecosystems detected (${details.ecosystems.join(', ')}); inspect each manifest before running commands.`);
  }
  if (!info.hasPackageJson && !info.hasRequirementsTxt && !info.hasPyprojectToml && !info.hasSetupPy && !info.hasGoMod && !info.hasCargoToml && !info.hasComposerJson && !info.hasGemfile) {
    limitations.push('No recognized dependency manifest was present in the analyzed input.');
  }

  return {
    declaredCommands,
    suggestedCommands,
    devCommands: [...declaredCommands, ...suggestedCommands],
    limitations,
  };
}

function sanitizeSingleLineText(value: string): string {
  let out = '';
  for (const ch of String(value ?? '')) {
    const code = ch.charCodeAt(0);
    if (
      code <= 0x1f || // C0 controls incl. \t, \n, \v, \f, \r
      (code >= 0x7f && code <= 0x9f) || // DEL and C1 controls
      code === 0x2028 || // Line separator
      code === 0x2029 // Paragraph separator
    ) {
      out += ' ';
    } else {
      out += ch;
    }
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

function formatInlineCode(value: string): string {
  const clean = sanitizeSingleLineText(value);
  let maxRun = 0;
  for (const match of clean.matchAll(/`+/g)) {
    if (match[0].length > maxRun) maxRun = match[0].length;
  }
  const fence = '`'.repeat(maxRun + 1);
  const needsPad = clean.startsWith('`') || clean.endsWith('`') || (clean.length > 0 && clean.trim().length === 0);
  return needsPad ? `${fence} ${clean} ${fence}` : `${fence}${clean}${fence}`;
}

function buildMarkdownCodeFence(lines: string[], infoString = 'bash'): string {
  if (lines.length === 0) return '';
  const body = lines.join('\n').replace(/\r\n?/g, '\n');
  let maxRun = 0;
  for (const match of body.matchAll(/`+/g)) {
    if (match[0].length > maxRun) maxRun = match[0].length;
  }
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  return `${fence}${infoString}\n${body}\n${fence}`;
}

function formatYamlDescription(repoName: string, suffix: string): string {
  const cleanRepo = sanitizeSingleLineText(repoName) || 'Workspace';
  const combined = `${cleanRepo} ${suffix}`;
  if (/[:#"'\[\]{}|>*&!%@`?,]|---|^[-?]\s/.test(cleanRepo)) {
    return `description: ${JSON.stringify(combined)}`;
  }
  return `description: ${combined}`;
}

const MERMAID_ENTITY_MAP: Record<string, string> = {
  '#': '#35;',
  '%': '#37;',
  '\\': '#92;',
  '"': '#quot;',
  '<': '#lt;',
  '>': '#gt;',
  '[': '#91;',
  ']': '#93;',
  '{': '#123;',
  '}': '#125;',
  '|': '#124;',
  ';': '#59;',
  '`': '#96;',
};

function escapeMermaidLabel(value: string): string {
  const clean = sanitizeSingleLineText(value);
  if (!clean) return 'Unknown';
  return clean.replace(/[#%\\"<>[\]{}|;`]/g, (ch) => MERMAID_ENTITY_MAP[ch] ?? ch);
}

/**
 * Generates Asset 1: Grounded AI Onboarding Files (CLAUDE.md & AGENTS.md)
 */
export function generateOnboardingFiles(
  input: CodebaseAnalysisInput,
  framework: DetectedFramework,
  details: ReturnType<typeof detectFramework>['details'],
  archetype: RepositoryArchetype = 'UNKNOWN'
): AnalyzedCodebaseOutputs['onboarding'] {
  const info = parseManifestInfo(input);
  const repoName = sanitizeSingleLineText(input.repoName || 'Workspace') || 'Workspace';
  const { declaredCommands, suggestedCommands, devCommands, limitations } = deriveCommands(info, framework, details);

  const detectedTopPaths = summarizeExistingTopPaths(info.paths);
  const componentLines: string[] = [];

  if (detectedTopPaths.length > 0) {
    componentLines.push('### Indexed Top-Level Paths (Observed in Tree)', ...detectedTopPaths);
  } else {
    componentLines.push('### Indexed Top-Level Paths', '- No file paths were indexed in this analysis snapshot.');
  }

  // Only add framework boundary notes matching actually observed paths
  if (framework === 'Next.js') {
    if (hasPathLike(info.lowerPaths, 'src/app')) {
      componentLines.push('- `src/app/`: Next.js App Router pages/layouts/route handlers (RSC by default; keep `"use client"` on interactive leaves).');
    } else if (hasPathLike(info.lowerPaths, 'app')) {
      componentLines.push('- `app/`: Next.js App Router directory.');
    }
    if (hasPathLike(info.lowerPaths, 'src/pages') || hasPathLike(info.lowerPaths, 'pages')) {
      componentLines.push('- `pages/`: Next.js Pages Router directory.');
    }
    if (hasPathLike(info.lowerPaths, 'src/components')) {
      componentLines.push('- `src/components/`: UI components.');
    }
    if (hasPathLike(info.lowerPaths, 'src/lib')) {
      componentLines.push('- `src/lib/`: Shared utilities and backend helpers.');
    }
  } else if (framework === 'WordPress') {
    componentLines.push('- Keep WordPress hooks, sanitization (`sanitize_*`), late escaping (`esc_*`), nonces, and `$wpdb->prepare()` enforced.');
  } else if (framework === 'FastAPI' || framework === 'Django' || framework === 'Flask' || framework === 'Python') {
    if (hasPathLike(info.lowerPaths, 'app/routes')) {
      componentLines.push('- `app/routes/`: Route handlers observed in repository tree.');
    }
    if (hasPathLike(info.lowerPaths, 'app/main.py') || hasPathLike(info.lowerPaths, 'main.py')) {
      componentLines.push(`- Entrypoint candidate observed: \`${info.paths.find((p) => /(?:^|\/)main\.py$/i.test(p))}\`.`);
    }
  } else if (framework === 'Go') {
    if (hasPathLike(info.lowerPaths, 'main.go')) componentLines.push('- `main.go`: Go entry file observed in repository tree.');
    if (hasPathLike(info.lowerPaths, 'cmd')) componentLines.push('- `cmd/`: Command entrypoints observed in repository tree.');
  } else if (archetype === 'AI_AGENT') {
    for (const dir of ['agent', 'agents', 'tools', 'prompts', 'memory']) {
      if (hasPathLike(info.lowerPaths, dir)) componentLines.push(`- \`${dir}/\`: Observed in repository tree.`);
    }
  }

  const componentRules = componentLines.join('\n');

  let stylingStandards = '';
  if (framework === 'WordPress') {
    stylingStandards = `### WordPress Coding Standards (WPCS)
- **Late Escaping**: Escape variables on output via \`esc_html()\`, \`esc_attr()\`, or \`esc_url()\`.
- **Database Safety**: Use \`$wpdb->prepare()\` for parameterized queries.
- **Input Sanitization & Nonces**: Sanitize request data and verify nonces/capabilities (\`check_admin_referer()\`, \`current_user_can()\`).`;
  } else if (framework === 'Laravel') {
    stylingStandards = `### Laravel Standards
- Follow PSR-12 style, Eloquent parameterized queries, and \`@csrf\` protection on state-changing forms.`;
  } else if (framework === 'Next.js') {
    const stylingLine =
      details.styling === 'Tailwind CSS'
        ? '- **Styling Detected**: Tailwind CSS (dependency or config observed in repository).'
        : details.styling === 'CSS Modules'
        ? '- **Styling Detected**: CSS Modules (`.module.css`/`.module.scss` files observed).'
        : details.styling === 'Standard CSS'
        ? '- **Styling Detected**: Standard CSS files observed (no Tailwind or CSS Modules detected).'
        : '- **Styling**: Not detected in the indexed manifest or file tree.';
    stylingStandards = `### Next.js & Frontend Conventions
${stylingLine}
- **Server Components by Default**: Keep \`"use client"\` restricted to interactive leaf components.
- **Image Optimization**: Prefer \`next/image\` with explicit dimensions and descriptive \`alt\` text.`;
  } else if (framework === 'FastAPI' || framework === 'Django' || framework === 'Flask' || framework === 'Python') {
    stylingStandards = `### Python Conventions
- Follow PEP 8 formatting, explicit type hints where used, and validated request/response models.
- Never commit secrets, virtualenvs, or \`.env\` files.`;
  } else if (framework === 'Go') {
    stylingStandards = `### Go Conventions
- Follow \`gofmt\` formatting, explicit error checking, and keep package boundaries focused.
- Never commit secrets or local environment files.`;
  } else if (framework === 'Rust') {
    stylingStandards = `### Rust Conventions
- Keep public errors structured, avoid unnecessary \`unwrap()\` in production paths, and follow \`rustfmt\` / Clippy conventions.`;
  } else if (archetype === 'AI_AGENT') {
    stylingStandards = `### Autonomous Agent Conventions
- Define explicit input/output schemas for tools, cap iteration loops, and redact credentials from logs and memory.`;
  } else {
    stylingStandards = `### Repository Conventions
- Match existing project formatting and directory layout observed in the repository.
- Never commit API keys, credentials, or \`.env\` files.`;
  }

  const ecosystemLabel = details.ecosystems.length > 0 ? details.ecosystems.join(', ') : 'unknown';
  const frameworkLabel =
    framework === 'Next.js' && details.hasAppRouter
      ? 'Next.js (App Router)'
      : framework === 'Next.js' && details.hasPagesRouter
      ? 'Next.js (Pages Router)'
      : framework === 'Unknown'
      ? 'Not detected'
      : framework;

  const archetypeBadge =
    archetype === 'AI_AGENT'
      ? '🤖 AI AGENT / MULTI-AGENT ENGINE'
      : archetype === 'AGENT_SKILL'
      ? '🛠️ AGENT SKILL / PLUGIN'
      : archetype === 'CLI_TOOL'
      ? '💻 CLI UTILITY'
      : archetype === 'LIBRARY_SDK'
      ? '📦 REUSABLE LIBRARY / SDK'
      : archetype === 'CMS_PLUGIN'
      ? '🔌 CMS PLUGIN / EXTENSION'
      : archetype === 'FRAMEWORK_INFRA'
      ? '⚙️ INFRASTRUCTURE & FRAMEWORK'
      : archetype === 'SAAS_WEB_APP'
      ? '🌐 WEB APPLICATION / API'
      : archetype === 'UNKNOWN'
      ? '❓ UNKNOWN (INSUFFICIENT EVIDENCE)'
      : '🌐 APPLICATION';

  const commandsSectionLines: string[] = [];
  if (declaredCommands.length > 0) {
    commandsSectionLines.push(
      '### Declared in Repository Manifest (Not Executed)',
      buildMarkdownCodeFence(declaredCommands, 'bash')
    );
  }
  if (suggestedCommands.length > 0) {
    commandsSectionLines.push(
      '### Ecosystem Suggestions (Not Declared in Scripts & Not Executed)',
      buildMarkdownCodeFence(suggestedCommands, 'bash')
    );
  }
  if (declaredCommands.length === 0 && suggestedCommands.length === 0) {
    commandsSectionLines.push('_No execution commands detected from repository manifests. Inspect the repository manually before running commands._');
  }

  const limitationsSection =
    limitations.length > 0
      ? `\n---\n\n## 6. Analysis Limitations & Completeness\n${limitations.map((l) => `- ${l}`).join('\n')}\n`
      : '\n---\n\n## 6. Analysis Limitations & Completeness\n- Commands above were parsed from manifests or ecosystem conventions and were **not executed**.\n';

  const verificationLine =
    details.primaryEcosystem === 'python'
      ? 'Run only test/typecheck tooling actually configured in this Python repository.'
      : details.primaryEcosystem === 'go'
      ? 'Run `go build ./...` (and `go test ./...` if `*_test.go` tests exist) before asserting completion.'
      : details.primaryEcosystem === 'rust'
      ? 'Run `cargo build` (and `cargo test` if tests exist) before asserting completion.'
      : details.primaryEcosystem === 'node'
      ? 'Run only the scripts actually declared in `package.json` (plus `npx tsc --noEmit` if TypeScript is configured).'
      : 'Verify available tooling in the repository before running build, lint, or test commands.';

  const claudeMd = `# CLAUDE.md — ${repoName} ${archetype === 'AI_AGENT' ? 'Autonomous Agent Architecture' : 'Repository Context'}
> **Archetype**: ${archetypeBadge}
> **Ecosystem(s)**: ${ecosystemLabel}
> **Framework**: ${frameworkLabel}
> **Status**: Generated from repository metadata & manifests (commands NOT executed)
> **Cursor Pairing**: Paired with \`.cursor/rules/project-rules.mdc\` (\`alwaysApply: true\`).

---

## 1. Execution Commands (Declared & Suggested — Not Executed)
${commandsSectionLines.join('\n')}

---

## 2. Coding Standards & Conventions
${stylingStandards}

---

## 3. Repository Structure & Observed Paths
${componentRules}

---

## 4. Non-Negotiable Safety Guardrails
1. **Secret Protection**: NEVER commit or log API keys, tokens, private keys, or \`.env\` values.
2. **Evidence Grounding**: Do not invent scripts, dependencies, routes, or files absent from the repository.
3. **Preservation**: Preserve existing comments, docstrings, and test assertions.
4. **Error Handling**: Return structured errors rather than swallowing exceptions.

---

## 5. Anti-Hallucination & Self-Verification Protocol
- **Manifest Grounding**: Verify imports against actual manifests in the repository before assuming packages exist.
- **Self-Verification**: ${verificationLine}
- **Scope Discipline**: Revert unverified edits if checks fail.
${limitationsSection}`;

  const agentDelegationRules =
    archetype === 'AI_AGENT'
      ? `- **Swarm Orchestrator & Planner**: Coordinates tasks across the agent loop and tool executors.
- **Tool Execution Specialist**: Maintains schema-validated, bounded tool implementations.
- **Safety & Guardrail Reviewer**: Enforces credential scrubbing, budgets, and iteration limits.`
      : `- **Primary Implementation Agent**: Edits only observed project modules matching the detected ecosystem (${ecosystemLabel}).
- **Verification Reviewer**: Checks edits against actual manifests, lint, and test tooling present in the repo.`;

  const agentsCommands =
    devCommands.length > 0
      ? `${buildMarkdownCodeFence(devCommands.map((cmd) => cmd.split(' (')[0]), 'bash')}\n_Note: Commands are declared or suggested from manifests and were NOT executed by GitContextGen._`
      : '_No execution commands detected from repository manifests._';

  const agentsMd = `# AGENTS.md — ${repoName} Agent Context Specification
<!-- Generated by GitContextGen from repository metadata & manifests -->
> **Target Audience**: AI Coding Agents
> **Ecosystem(s)**: ${ecosystemLabel}
> **Archetype**: ${archetypeBadge}
> **Framework**: ${frameworkLabel}

---

## 1. Repository Identity
- **Repository**: ${formatInlineCode(repoName)}
- **Archetype**: \`${archetypeBadge}\`
- **Ecosystem(s)**: \`${ecosystemLabel}\`
- **Framework**: \`${frameworkLabel}\`
- **Verification Note**: Derived from indexed tree and manifests; commands NOT executed.

---

## 2. Execution Commands (Not Executed)
${agentsCommands}

---

## 3. Agent Delegation Notes
${agentDelegationRules}

---

## 4. Observed Repository Structure
${componentRules}

---

## 5. Anti-Hallucination & Self-Verification Protocol
- **Grounding Invariant**: Verify file paths and symbols exist in the workspace before referencing them.
- **Verification Gate**: ${verificationLine}
- **Zero Phantom Dependencies**: Never import packages absent from repository manifests.
${limitationsSection}`;

  return {
    claudeMd,
    agentsMd,
    devCommands,
    stylingStandards,
    componentRules,
  };
}

/**
 * Generates Asset 2: Ecosystem-appropriate Cursor Rules (.cursor/rules/*.mdc)
 */
export function generateCursorRules(
  input: CodebaseAnalysisInput,
  framework: DetectedFramework,
  details: ReturnType<typeof detectFramework>['details'],
  archetype: RepositoryArchetype = 'UNKNOWN'
): AnalyzedCodebaseOutputs['cursorRules'] {
  const repoName = sanitizeSingleLineText(input.repoName || 'Workspace') || 'Workspace';
  const rules: AnalyzedCodebaseOutputs['cursorRules'] = [];

  if (archetype === 'AI_AGENT') {
    rules.push({
      filename: '.cursor/rules/agent-architecture.mdc',
      content: `---
${formatYamlDescription(repoName, 'Autonomous Agent Loops, Tool Calling & Context Invariants')}
globs: **/*
alwaysApply: true
---

# .cursor/rules/agent-architecture.mdc — AI Agent System Invariants

> **Single Source of Truth**: Paired with [CLAUDE.md](../../CLAUDE.md).

## 1. Tool Calling Boundaries & Schema Contracts
- Validate tool inputs and return structured success/error outputs.

## 2. Safety Guardrails & Loop Termination
- Enforce maximum loop iteration limits and redact sensitive credentials from logs and memory.
`,
      framework: 'AI_AGENT',
    });
  } else if (archetype === 'AGENT_SKILL') {
    rules.push({
      filename: '.cursor/rules/agent-skill.mdc',
      content: `---
${formatYamlDescription(repoName, 'Agent Skill & Tool Definition Guidelines')}
globs: **/*
alwaysApply: true
---

# .cursor/rules/agent-skill.mdc — Agent Skill Standards

- Keep tool schemas explicit, inputs validated, and secrets redacted.
`,
      framework: 'AGENT_SKILL',
    });
  } else if (archetype === 'LIBRARY_SDK') {
    rules.push({
      filename: '.cursor/rules/library-sdk.mdc',
      content: `---
${formatYamlDescription(repoName, 'Library API Contracts')}
globs: **/*
alwaysApply: true
---

# .cursor/rules/library-sdk.mdc — Library & SDK Standards

- Preserve public API compatibility and keep exported interfaces documented and typed for this ecosystem (${details.ecosystems.join(', ') || 'unknown'}).
`,
      framework: 'LIBRARY_SDK',
    });
  } else if (archetype === 'CLI_TOOL') {
    rules.push({
      filename: '.cursor/rules/cli-tool.mdc',
      content: `---
${formatYamlDescription(repoName, 'CLI Terminal Utility Standards')}
globs: **/*
alwaysApply: true
---

# .cursor/rules/cli-tool.mdc — CLI Tool Guidelines

- Return 0 on success and non-zero exit codes with clear stderr messages on errors.
`,
      framework: 'CLI_TOOL',
    });
  }

  if (framework === 'WordPress') {
    rules.push({
      filename: '.cursor/rules/wordpress.mdc',
      content: `---
${formatYamlDescription(repoName, 'WordPress Coding Standards (WPCS), Security & Data Sanitization Invariants')}
globs: **/*.php
alwaysApply: true
---

# .cursor/rules/wordpress.mdc — WordPress Development Guidelines

> **Single Source of Truth**: Paired with [CLAUDE.md](../../CLAUDE.md).

## 1. Late Escaping Output Hooks
- Escape output with \`esc_html()\`, \`esc_attr()\`, \`esc_url()\`, or \`esc_textarea()\`.

## 2. Query Serialization ($wpdb->prepare)
- Never interpolate user input into SQL. Always use \`$wpdb->prepare()\`.

## 3. Strict Input Sanitization
- Sanitize superglobals with \`sanitize_text_field()\`, \`sanitize_key()\`, or \`sanitize_email()\`.

## 4. Nonces & Capability Authorization
- Verify nonces (\`check_admin_referer()\`) and permissions (\`current_user_can()\`).
`,
      framework: 'WordPress',
    });
  } else if (framework === 'Next.js') {
    rules.push({
      filename: '.cursor/rules/nextjs.mdc',
      content: `---
${formatYamlDescription(repoName, 'Next.js App Router, Server Components & Performance Guidelines')}
globs: **/*.tsx, **/*.ts, **/*.jsx, **/*.js
alwaysApply: true
---

# .cursor/rules/nextjs.mdc — Next.js Guidelines

> **Single Source of Truth**: Paired with [CLAUDE.md](../../CLAUDE.md).

## 1. Server vs. Client Component Boundaries
- Use Server Components by default; restrict \`"use client"\` to interactive leaf components.

## 2. Image Optimization (next/image)
- Use \`next/image\` with explicit dimensions and descriptive \`alt\` text.

## 3. Server Actions & Mutations
- Authenticate sessions and validate inputs server-side before performing mutations.
`,
      framework: 'Next.js',
    });
  } else if (framework === 'FastAPI' || framework === 'Django' || framework === 'Flask' || framework === 'Python') {
    rules.push({
      filename: '.cursor/rules/python.mdc',
      content: `---
${formatYamlDescription(repoName, `Python (${framework}) Conventions`)}
globs: **/*.py
alwaysApply: true
---

# .cursor/rules/python.mdc — Python Guidelines

- Follow PEP 8, validate external inputs (e.g., Pydantic/framework validators), and never commit secrets or \`.env\` files.
`,
      framework,
    });
  } else if (framework === 'Go') {
    rules.push({
      filename: '.cursor/rules/go.mdc',
      content: `---
${formatYamlDescription(repoName, 'Go Module Conventions')}
globs: **/*.go
alwaysApply: true
---

# .cursor/rules/go.mdc — Go Guidelines

- Format with \`gofmt\`, handle every returned \`error\`, and avoid adding external modules absent from \`go.mod\`.
`,
      framework: 'Go',
    });
  }

  const typingLine =
    details.primaryEcosystem === 'node'
      ? '- **Type Safety**: Preserve TypeScript/JavaScript types matching project configuration.'
      : details.primaryEcosystem === 'python'
      ? '- **Type Safety**: Follow Python typing annotations where configured in the repository.'
      : details.primaryEcosystem === 'go'
      ? '- **Error & Type Safety**: Respect Go static typing and explicit error returns.'
      : details.primaryEcosystem === 'rust'
      ? '- **Safety**: Respect Rust ownership and error propagation.'
      : '- **Consistency**: Follow the language and conventions observed in the repository.';

  const verifyLine =
    details.primaryEcosystem === 'node'
      ? 'Run scripts declared in `package.json` (and typecheck only if TypeScript is present).'
      : details.primaryEcosystem === 'python'
      ? 'Run test/typecheck tools actually configured in this Python repository.'
      : details.primaryEcosystem === 'go'
      ? 'Run `go build ./...` (and `go test ./...` if tests exist).'
      : details.primaryEcosystem === 'rust'
      ? 'Run `cargo build` (and `cargo test` if tests exist).'
      : 'Check available build/test tooling before asserting completion.';

  const projectMdcContent = `---
${formatYamlDescription(repoName, 'Core Architecture & Boundary Guardrails')}
globs: **/*
alwaysApply: true
---

# .cursor/rules/project-rules.mdc — ${repoName} Architectural Invariants

> **Enforced Directive**: \`alwaysApply: true\`
> **Rule Harmonization**: Paired with [CLAUDE.md](../../CLAUDE.md).

## 1. Repository Identity
- Repository: ${formatInlineCode(repoName)}
- Ecosystem(s): \`${details.ecosystems.join(', ') || 'unknown'}\`
- Framework: \`${framework === 'Unknown' ? 'Not detected' : framework}\`

## 2. Strict Non-Negotiable Guardrails
- **Credential Protection**: NEVER expose API keys, tokens, private keys, or \`.env\` secrets.
${typingLine}
- **Preserve Conventions**: Follow existing file structure and conventions observed in the repo.

## 3. Anti-Hallucination & Self-Verification Protocol
- **Manifest Grounding**: Ground edits in actual repository files and manifests; never assume absent commands or packages.
- **Verification First**: ${verifyLine}
`;

  const antiHallucinationBlock = `
## Anti-Hallucination & Self-Verification Protocol
- **Manifest Grounding**: Ground edits in actual repository files and manifests; never assume absent commands or packages.
- **Verification First**: ${verifyLine}
`;

  rules.push({
    filename: '.cursor/rules/project-rules.mdc',
    content: projectMdcContent,
    framework,
  });

  return rules.map((r) => ({
    ...r,
    content: r.content.includes('Anti-Hallucination') ? r.content : `${r.content}${antiHallucinationBlock}`,
  }));
}

/**
 * Generates Asset 3: Evidence-grounded Mermaid.js Architecture Map
 */
export function generateArchitectureMap(
  input: CodebaseAnalysisInput,
  framework: DetectedFramework,
  archetype: RepositoryArchetype = 'UNKNOWN'
): AnalyzedCodebaseOutputs['architecture'] {
  const info = parseManifestInfo(input);
  const { lowerPaths, paths } = info;
  const repoName = sanitizeSingleLineText(input.repoName || 'Repository') || 'Repository';
  const safeRepoLabel = escapeMermaidLabel(repoName);
  const flowchartNodes: Array<{ id: string; label: string; type: string }> = [];

  let mermaidGraph = '';

  if (archetype === 'AI_AGENT' || archetype === 'AGENT_SKILL') {
    mermaidGraph = `graph TD
  A["${safeRepoLabel}: Agent Reasoning Loop"] --> B["Tool Registry & Validation"]
  A --> C["Prompt Templates & Context"]
  B --> D["Tool Executors"]
  C --> E["LLM Gateway"]
  D --> F["State / Memory Store"]`;

    flowchartNodes.push(
      { id: 'A', label: 'Agent Reasoning Loop', type: 'entry' },
      { id: 'B', label: 'Tool Registry & Validation', type: 'middleware' },
      { id: 'C', label: 'Prompt Templates & Context', type: 'controller' },
      { id: 'D', label: 'Tool Executors', type: 'action' },
      { id: 'E', label: 'LLM Gateway', type: 'api' },
      { id: 'F', label: 'State / Memory Store', type: 'database' }
    );
  } else if (framework === 'WordPress') {
    mermaidGraph = `graph TD
  A["WordPress Core & Plugin/Theme Entry"] --> B["Hooks (Actions / Filters)"]
  B --> C["Sanitization & Nonce Checks"]
  C --> D["wpdb Prepared Queries"]
  D --> E["Escaped Template Output"]`;

    flowchartNodes.push(
      { id: 'A', label: 'WordPress Entry', type: 'entry' },
      { id: 'B', label: 'Hooks (Actions / Filters)', type: 'controller' },
      { id: 'C', label: 'Sanitization & Nonce Checks', type: 'guard' },
      { id: 'D', label: 'wpdb Prepared Queries', type: 'database' },
      { id: 'E', label: 'Escaped Template Output', type: 'view' }
    );
  } else if (framework === 'Next.js') {
    const lines = ['graph TD'];
    const rootLabel = hasPathLike(lowerPaths, 'src/app')
      ? 'Next.js App Router (src/app)'
      : hasPathLike(lowerPaths, 'app')
      ? 'Next.js App Router (app)'
      : hasPathLike(lowerPaths, 'pages') || hasPathLike(lowerPaths, 'src/pages')
      ? 'Next.js Pages Router'
      : `${repoName} (Next.js)`;
    lines.push(`  A["${escapeMermaidLabel(rootLabel)}"]`);
    flowchartNodes.push({ id: 'A', label: rootLabel, type: 'entry' });

    if (hasPathLike(lowerPaths, 'src/components') || hasPathLike(lowerPaths, 'components')) {
      lines.push(`  A --> B["UI Components"]`);
      flowchartNodes.push({ id: 'B', label: 'UI Components', type: 'view' });
    }
    if (lowerPaths.some((p) => p.includes('/api/'))) {
      lines.push(`  A --> C["API Route Handlers"]`);
      flowchartNodes.push({ id: 'C', label: 'API Route Handlers', type: 'api' });
    }
    if (hasPathLike(lowerPaths, 'src/lib') || hasPathLike(lowerPaths, 'lib')) {
      lines.push(`  A --> D["Shared Modules (lib)"]`);
      flowchartNodes.push({ id: 'D', label: 'Shared Modules (lib)', type: 'model' });
    }
    mermaidGraph = lines.join('\n');
  } else if (framework === 'FastAPI' || framework === 'Django' || framework === 'Flask' || framework === 'Python') {
    const rawEntry = paths.find((p) => /(?:^|\/)(?:main|app|manage)\.py$/i.test(p)) || `${repoName} (${framework})`;
    const entry = sanitizeSingleLineText(rawEntry) || `${repoName} (${framework})`;
    const lines = ['graph TD', `  A["${escapeMermaidLabel(entry)}"]`];
    flowchartNodes.push({ id: 'A', label: entry, type: 'entry' });
    if (lowerPaths.some((p) => p.includes('routes/') || p.includes('routers/') || p.includes('views.py'))) {
      lines.push(`  A --> B["Routes / Views"]`);
      flowchartNodes.push({ id: 'B', label: 'Routes / Views', type: 'controller' });
    }
    if (lowerPaths.some((p) => p.includes('models'))) {
      lines.push(`  A --> C["Models / Schemas"]`);
      flowchartNodes.push({ id: 'C', label: 'Models / Schemas', type: 'model' });
    }
    if (lowerPaths.some((p) => p.endsWith('dockerfile'))) {
      lines.push(`  D["Dockerfile"] --> A`);
      flowchartNodes.push({ id: 'D', label: 'Dockerfile', type: 'infra' });
    }
    mermaidGraph = lines.join('\n');
  } else {
    // Grounded directory-level graph from actually observed top-level paths
    const topDirs = Array.from(new Set(paths.map((p) => p.split('/')[0]).filter(Boolean))).slice(0, 6);
    const lines = ['graph TD', `  ROOT["${safeRepoLabel} (${framework === 'Unknown' ? 'Ecosystem Unknown' : framework})"]`];
    flowchartNodes.push({ id: 'ROOT', label: repoName, type: 'entry' });
    topDirs.forEach((seg, idx) => {
      const id = `N${idx + 1}`;
      const cleanSeg = sanitizeSingleLineText(seg) || `segment_${idx + 1}`;
      lines.push(`  ROOT --> ${id}["${escapeMermaidLabel(cleanSeg)}"]`);
      flowchartNodes.push({ id, label: cleanSeg, type: 'module' });
    });
    mermaidGraph = lines.join('\n');
  }

  return { mermaidGraph, flowchartNodes };
}

/**
 * Generates Asset 4: Honest Commit-History Client Handoff Summary.
 * Never fabricates deliverables, metrics, or certifications when commits are missing.
 */
export function generateClientHandoffReport(
  input: CodebaseAnalysisInput,
  archetype: RepositoryArchetype = 'UNKNOWN'
): AnalyzedCodebaseOutputs['clientHandoffReport'] {
  void archetype;
  const repoName = sanitizeSingleLineText(input.repoName || 'Project') || 'Project';
  const commits = input.recentCommits || [];

  const newFeatures: string[] = [];
  const securityMaintenance: string[] = [];
  const userExperience: string[] = [];

  for (const c of commits) {
    const msg = c.message.trim();
    if (!msg) continue;
    const lower = msg.toLowerCase();
    const ref = c.sha ? ` [${c.sha.slice(0, 7)}]` : '';

    if (lower.startsWith('feat') || lower.includes('add ') || lower.includes('implement')) {
      newFeatures.push(`${msg}${ref}`);
    } else if (
      lower.startsWith('fix') ||
      lower.startsWith('sec') ||
      lower.includes('auth') ||
      lower.includes('csrf') ||
      lower.includes('security') ||
      lower.includes('vuln') ||
      lower.includes('sanitize')
    ) {
      securityMaintenance.push(`${msg}${ref}`);
    } else {
      userExperience.push(`${msg}${ref}`);
    }
  }

  const reportDate = new Date().toISOString().split('T')[0];

  const sectionList = (items: string[], emptyText: string) =>
    items.length > 0 ? items.slice(0, 10).map((i) => `- ${i}`).join('\n') : `- _${emptyText}_`;

  const markdown = `# Client Handoff Summary — ${repoName}
> **Generated**: ${reportDate}
> **Commits Analyzed**: ${commits.length}
> **Verification Status**: Summarized from commit messages only — tests, security audits, and uptime checks are NOT RUN by this generator.

---

## 🚀 1. New Features Completed
${sectionList(newFeatures, 'No feature commits detected in provided history.')}

---

## 🛡️ 2. Security & Maintenance Upgrades
${sectionList(securityMaintenance, 'No security or bug-fix commits detected in provided history.')}

---

## ✨ 3. Other Changes & Refinements
${sectionList(userExperience, 'No other commits detected in provided history.')}
`;

  const summary =
    commits.length === 0
      ? `No commit history was provided for ${repoName}; no deliverables were fabricated.`
      : `Summarized ${commits.length} commit(s): ${newFeatures.length} feature, ${securityMaintenance.length} security/fix, ${userExperience.length} other.`;

  return {
    title: `Client Handoff Summary — ${repoName}`,
    summary,
    categories: {
      newFeatures,
      securityMaintenance,
      userExperience,
    },
    markdown,
  };
}

/**
 * Master Codebase Analyzer Orchestrator
 */
export function analyzeCodebase(input: CodebaseAnalysisInput): AnalyzedCodebaseOutputs {
  const { framework, details } = detectFramework(input);
  const archetype = detectArchetype(input, framework);
  const onboarding = generateOnboardingFiles(input, framework, details, archetype);
  const cursorRules = generateCursorRules(input, framework, details, archetype);
  const architecture = generateArchitectureMap(input, framework, archetype);
  const clientHandoffReport = generateClientHandoffReport(input, archetype);

  return {
    framework,
    archetype,
    onboarding,
    cursorRules,
    architecture,
    clientHandoffReport,
  };
}

export { safeSanitizeSecrets, MAX_SCAN_FILE_SIZE_BYTES };
