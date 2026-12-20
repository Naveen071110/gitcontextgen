import { ProjectMemory, RepositoryAnalysisResult } from './types';
import { sanitizeSecrets } from './sanitizer/engine';

/**
 * Synthesizes a compact (~600-1,200 token) Universal LLM Primer designed
 * for instant copy-pasting into any web or IDE chat (Claude, ChatGPT, Gemini, Cursor)
 * so developers never have to re-explain repository architecture or decisions.
 */
export function buildUniversalLlmPrimer(
  result: RepositoryAnalysisResult,
  memories: ProjectMemory[] = []
): string {
  const repoKey = `${result.owner}/${result.repo}`;
  const outputs = result.monetizableOutputs;
  const framework = sanitizeSecrets(outputs?.framework || 'Detected Repository Stack').slice(0, 120);
  const archetype = sanitizeSecrets(result.archetype || outputs?.archetype || 'APPLICATION').slice(0, 60);
  const branch = sanitizeSecrets(result.defaultBranch || 'main').slice(0, 100);
  const commands = (outputs?.onboarding?.devCommands || [])
    .slice(0, 5)
    .map((c) => sanitizeSecrets(c).slice(0, 120));

  const treeLines = (result.fileTreeSummary || '')
    .split('\n')
    .map((l) => sanitizeSecrets(l.trim()).slice(0, 160))
    .filter((l) => l && !l.startsWith('...'))
    .slice(0, 30);

  const memoryLines = memories.slice(0, 12).map((m) => {
    const cleanTopic = sanitizeSecrets(m.topic).trim().slice(0, 160);
    const cleanContent = sanitizeSecrets(m.content).replace(/\s+/g, ' ').trim().slice(0, 280);
    return `- [${m.category}] **${cleanTopic}**: ${cleanContent}`;
  });

  // Extract concise key invariants/red-lines from contextMarkdown if present
  const rawContext = sanitizeSecrets(result.contextMarkdown || outputs?.onboarding?.claudeMd || '');
  const redLines = rawContext
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- ') && (l.includes('NEVER') || l.includes('ALWAYS') || l.includes('STRICT')))
    .slice(0, 6);

  const sections: string[] = [
    `# Project Context Primer: ${repoKey}`,
    `> Paste this at the start of any chat so the AI knows this codebase immediately.`,
    ``,
    `## Identity & Stack`,
    `- **Repository**: ${repoKey} (branch: \`${branch}\`)`,
    `- **Archetype**: ${archetype}`,
    `- **Primary Stack**: ${framework}`,
    result.licenseSpdx ? `- **License**: ${result.licenseSpdx}` : '',
    commands.length > 0 ? `- **Suggested Commands (verify in repo manifests)**: ${commands.map((c) => `\`${c}\``).join(' | ')}` : '',
    ``,
    `## Architectural Invariants`,
    ...(redLines.length > 0
      ? redLines
      : [
          `- Preserve existing contracts, types, comments, and security boundaries.`,
          `- Verify changes with project typecheck and test suite before finishing.`,
        ]),
    ``,
    `## Key Structure (${treeLines.length > 0 ? `Top ${treeLines.length} Paths` : 'Summary'})`,
    ...(treeLines.length > 0
      ? ['```', ...treeLines, '```']
      : ['Run `gitcontextgen analyze .` locally or view workspace context for the full tree.']),
    ``,
    `## Stored Project Memories (${memories.length})`,
    ...(memoryLines.length > 0
      ? memoryLines
      : ['- No saved project memories yet. Record architecture decisions & bug fixes in your Memory Vault so future chats inherit them automatically.']),
  ].filter((line) => line !== undefined);

  return sanitizeSecrets(sections.join('\n')).trim();
}
