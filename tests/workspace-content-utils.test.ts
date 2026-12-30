import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCopilotInstructions,
  condenseToMinimal,
  estimateTokens,
  getMinimalTokenMetrics,
  parseCursorRuleFrontmatter,
} from '../src/components/workspaceContentUtils';

console.log('==============================================================================');
console.log('🧪 Phase 2B.2E: Frontmatter, Copilot Template & Minimal Token Suite');
console.log('==============================================================================');

// TEST 1: Valid flat YAML frontmatter (true and false)
{
  const rawTrue = '---\ndescription: Next.js app rules\nglobs: **/*.tsx\nalwaysApply: true\n---\n\n# Rules\nKeep types strict.\n';
  const parsedTrue = parseCursorRuleFrontmatter(rawTrue);
  assert.equal(parsedTrue.status, 'valid');
  assert.equal(parsedTrue.alwaysApply, true);
  assert.equal(parsedTrue.description, 'Next.js app rules');
  assert.equal(parsedTrue.globs, '**/*.tsx');
  assert.deepEqual(parsedTrue.missingFields, []);
  assert.equal(parsedTrue.rawContent, rawTrue);

  const rawFalse = '---\ndescription: Scoped API rules\nglobs: "src/api/**"\nalwaysApply: false\n---\nBody';
  const parsedFalse = parseCursorRuleFrontmatter(rawFalse);
  assert.equal(parsedFalse.status, 'valid');
  assert.equal(parsedFalse.alwaysApply, false);
  assert.equal(parsedFalse.globs, 'src/api/**');
  assert.equal(parsedFalse.rawContent, rawFalse);
  console.log('✅ PASS [1]: Valid flat YAML frontmatter (true & false) parsed cleanly.');
}

// TEST 2: Missing frontmatter preserves original content intact
{
  const raw = '# Plain Markdown Rule\nDo not delete docstrings.\n';
  const parsed = parseCursorRuleFrontmatter(raw);
  assert.equal(parsed.status, 'missing');
  assert.equal(parsed.alwaysApply, null);
  assert.equal(parsed.rawFrontmatter, null);
  assert.equal(parsed.rawContent, raw);
  console.log('✅ PASS [2]: Missing frontmatter detected and raw content preserved.');
}

// TEST 3: Malformed frontmatter cases preserve original content intact
{
  const unclosed = '---\ndescription: Broken rule\nalwaysApply: true\n# Forgot closing fence';
  assert.equal(parseCursorRuleFrontmatter(unclosed).status, 'malformed');
  assert.equal(parseCursorRuleFrontmatter(unclosed).rawContent, unclosed);

  const badBool = '---\ndescription: Rule\nglobs: *\nalwaysApply: maybe\n---\nBody';
  const parsedBadBool = parseCursorRuleFrontmatter(badBool);
  assert.equal(parsedBadBool.status, 'malformed');
  assert.equal(parsedBadBool.alwaysApply, null);
  assert.equal(parsedBadBool.rawContent, badBool);

  const nested = '---\ndescription: Rule\nmeta:\n  owner: team\n---\nBody';
  assert.equal(parseCursorRuleFrontmatter(nested).status, 'malformed');

  const tabIndented = '---\ndescription: Rule\n\tglobs: *\n---\nBody';
  assert.equal(parseCursorRuleFrontmatter(tabIndented).status, 'malformed');

  const duplicate = '---\ndescription: A\ndescription: B\nglobs: *\nalwaysApply: true\n---\nBody';
  assert.equal(parseCursorRuleFrontmatter(duplicate).status, 'malformed');

  const unclosedQuote = '---\ndescription: "Oops\nglobs: *\nalwaysApply: true\n---\nBody';
  assert.equal(parseCursorRuleFrontmatter(unclosedQuote).status, 'malformed');
  console.log('✅ PASS [3]: Malformed frontmatter variants flagged honestly with raw content preserved.');
}

// TEST 4: Incomplete frontmatter reports missingFields honestly
{
  const emptyFm = '---\n---\n# Body';
  const parsedEmpty = parseCursorRuleFrontmatter(emptyFm);
  assert.equal(parsedEmpty.status, 'incomplete');
  assert.deepEqual(parsedEmpty.missingFields, ['description', 'globs', 'alwaysApply']);
  assert.equal(parsedEmpty.alwaysApply, null);
  assert.equal(parsedEmpty.rawContent, emptyFm);

  const partialFm = '---\ndescription: Partial rule\n---\n# Body';
  const parsedPartial = parseCursorRuleFrontmatter(partialFm);
  assert.equal(parsedPartial.status, 'incomplete');
  assert.deepEqual(parsedPartial.missingFields, ['globs', 'alwaysApply']);
  assert.equal(parsedPartial.description, 'Partial rule');
  assert.equal(parsedPartial.alwaysApply, null);
  console.log('✅ PASS [4]: Incomplete frontmatter metadata detected accurately.');
}

// TEST 5: Single authoritative Copilot template builder
{
  const withCursor = buildCopilotInstructions({
    repo: 'demo-app',
    archetype: 'SAAS_WEB_APP',
    framework: 'Next.js',
    defaultBranch: 'main',
    claudeMd: '# CLAUDE.md\nEDITED_DRAFT_MARKER',
    componentRules: 'Preserve docstrings.',
    devCommands: ['npm test'],
    cursorRuleFilename: '.cursor/rules/app.mdc',
    cursorRuleContent: '---\nalwaysApply: true\n---\n# Safety Rule',
  });
  assert.match(withCursor, /<!-- Place in \.github\/copilot-instructions\.md -->/);
  assert.match(withCursor, /EDITED_DRAFT_MARKER/);
  assert.match(withCursor, /Preserve docstrings\./);
  assert.match(withCursor, /npm test/);
  assert.match(withCursor, /\.cursor\/rules\/app\.mdc/);
  assert.match(withCursor, /# Safety Rule/);

  const withoutCursor = buildCopilotInstructions({
    repo: 'py-cli',
    archetype: 'CLI_TOOL',
    framework: 'Python',
    defaultBranch: 'master',
    claudeMd: '# CLAUDE.md — py-cli',
    cursorRuleFilename: null,
    cursorRuleContent: null,
  });
  assert.doesNotMatch(withoutCursor, /Cursor Rule Invariants/);
  assert.doesNotMatch(withoutCursor, /TypeScript/);
  console.log('✅ PASS [5]: Single authoritative Copilot builder handles drafts and missing Cursor rules cleanly.');
}

// TEST 6: Minimal token-count bug fixed (never increases length or tokens)
{
  assert.equal(estimateTokens(''), 0);
  assert.equal(condenseToMinimal(''), '');

  // Compact AGENTS.md-like input (previously grew ~537 -> ~557 tokens due to 89-char banner!)
  const compactAgents = [
    '# AGENTS.md — compact-repo',
    '## Invariants',
    '- Follow module boundaries.',
    '- Keep comments intact.',
    '```bash',
    'pytest -q',
    '```',
  ].join('\n');
  const compactMinimal = condenseToMinimal(compactAgents);
  const compactMetrics = getMinimalTokenMetrics(compactAgents, compactMinimal);
  assert.equal(compactMinimal.length <= compactAgents.length, true);
  assert.equal(compactMetrics.minimalTokens <= compactMetrics.standardTokens, true);
  assert.equal(compactMetrics.savingsPct, 0);
  assert.equal(compactMetrics.isReduced, false);
  assert.equal(compactMetrics.isAlreadyCompact, true);

  // Verbose markdown input actually shrinks and reports positive estimated savings
  const verbose = [
    '# CLAUDE.md — verbose-repo',
    '',
    'This is a long conversational introductory paragraph explaining background history and context in excessive prose that wastes context window tokens without carrying actionable rules or commands.',
    '',
    'Another very long prose explanation describing general engineering philosophy and architectural narrative that can safely be trimmed in minimal mode while keeping headings and commands intact.',
    '',
    '## Commands',
    '- `npm test`',
    '- `npx tsc --noEmit`',
  ].join('\n');
  const verboseMinimal = condenseToMinimal(verbose);
  const verboseMetrics = getMinimalTokenMetrics(verbose, verboseMinimal);
  assert.equal(verboseMinimal.length < verbose.length, true);
  assert.equal(verboseMetrics.minimalTokens < verboseMetrics.standardTokens, true);
  assert.equal(verboseMetrics.isReduced, true);
  assert.equal(verboseMetrics.savingsPct > 0, true);
  assert.match(verboseMinimal, /`npm test`/);
  assert.match(verboseMinimal, /`npx tsc --noEmit`/);
  console.log('✅ PASS [6]: Minimal mode never increases estimated tokens and shrinks verbose specs accurately.');
}

// TEST 7: Static wiring invariants in RepoWorkspaceView.tsx
{
  const repoRoot = path.resolve(__dirname, '..');
  const workspaceSrc = fs.readFileSync(path.join(repoRoot, 'src/components/RepoWorkspaceView.tsx'), 'utf8');

  // No fabricated TypeScript fallback rule
  assert.doesNotMatch(workspaceSrc, /Enforce clean TypeScript types and verify route parameters\./);
  assert.doesNotMatch(workspaceSrc, /MINIMAL CONTEXT SPECIFICATION \(Token-Optimized/);
  assert.doesNotMatch(workspaceSrc, /const copilotInstructions = `# GitHub Copilot Custom Instructions —/);
  assert.doesNotMatch(workspaceSrc, /const copilotInstructions = `# GitHub Copilot Custom Instructions for/);
  assert.doesNotMatch(workspaceSrc, /YAML Frontmatter Validated/);
  assert.doesNotMatch(workspaceSrc, /token savings/);

  // Both Tab 0 and Tab 1 Copilot buttons share the single copilotInstructions variable
  assert.match(workspaceSrc, /handleCopy\(copilotInstructions, 'overview-copilot-copy'\)/);
  assert.match(workspaceSrc, /handleCopy\(copilotInstructions, 'copilot-instructions'\)/);
  assert.match(workspaceSrc, /parseCursorRuleFrontmatter\(activeCursorRuleContent\)/);
  assert.match(workspaceSrc, /No Cursor Rules Generated/);
  console.log('✅ PASS [7]: Workspace wiring enforces zero fake fallbacks, shared Copilot output, and honest token labels.');
}

console.log('==============================================================================');
console.log('🎉 PHASE 2B.2E: CONTENT UTILS SUITE PASSED 100% (7/7 GROUPS)');
console.log('==============================================================================');
