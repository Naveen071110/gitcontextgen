import fs from 'fs';
import path from 'path';
import { analyzeLocalDirectory, CodebaseAnalysis } from '../localScanner.js';
import { analyzeRemoteGitHubRepo, isGitHubUrl } from '../remoteScanner.js';
import { recallMemories, normalizeRepoId } from '../memoryStore.js';

export interface PrimeOptions {
  limit?: string | number;
  out?: string;
}

export async function executePrime(targetPath?: string, options: PrimeOptions = {}): Promise<string> {
  const resolvedPath = targetPath ? targetPath.trim() : process.cwd();
  const limit = Math.min(Math.max(Number(options.limit) || 10, 1), 30);

  let analysis: CodebaseAnalysis;
  if (isGitHubUrl(resolvedPath)) {
    analysis = await analyzeRemoteGitHubRepo(resolvedPath);
  } else {
    analysis = await analyzeLocalDirectory(resolvedPath);
  }

  const repoId = normalizeRepoId(resolvedPath);
  const memories = await recallMemories(
    { repo_id: repoId, limit },
    isGitHubUrl(resolvedPath) ? process.cwd() : resolvedPath
  );

  const ecoLower = (analysis.manifest.ecosystem || '').toLowerCase();
  const isNode = ecoLower === 'npm' || ecoLower.includes('node') || ecoLower.includes('javascript') || ecoLower.includes('typescript') || ecoLower.includes('next');
  const scripts = isNode
    ? Object.entries(analysis.manifest.scripts || {})
        .slice(0, 6)
        .map(([k, v]) => `\`npm run ${k}\` (${v})`)
    : Object.entries(analysis.manifest.scripts || {})
        .slice(0, 6)
        .map(([k, v]) => `\`${k}\`: ${v}`);

  const treeLines = (analysis.directories || []).slice(0, 25);
  const memoryLines = memories.map(
    (m) => `- [${m.category}] **${m.topic}**: ${m.content.replace(/\s+/g, ' ').trim().slice(0, 260)}`
  );

  const primer = [
    `# Project Context Primer: ${analysis.name}`,
    `> Paste this at the start of any Claude, ChatGPT, or Gemini chat so the model knows this repository immediately.`,
    ``,
    `## Identity & Verified Tooling`,
    `- **Repository**: ${repoId}`,
    `- **Ecosystem**: ${analysis.manifest.ecosystem}`,
    `- **Files Indexed**: ${analysis.filesIndexed}`,
    ...(analysis.entryPoints.length > 0 ? [`- **Entrypoints**: ${analysis.entryPoints.slice(0, 6).join(', ')}`] : []),
    ...(scripts.length > 0 ? [`- **Commands**: ${scripts.join(' | ')}`] : []),
    ``,
    `## Key Structure`,
    treeLines.length > 0 ? '```\n' + treeLines.join('\n') + '\n```' : '- Compact workspace root',
    ``,
    `## Recalled Project Memories (${memories.length})`,
    ...(memoryLines.length > 0
      ? memoryLines
      : ['- No local memories saved yet in .gitcontextgen/memory.db. Use gitcontextgen_remember to capture decisions.']),
  ]
    .join('\n')
    .trim();

  if (options.out) {
    const outPath = path.resolve(options.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, primer + '\n', 'utf-8');
    console.log(`✅ Wrote Universal LLM Primer to ${outPath}`);
  } else {
    console.log(primer);
  }

  return primer;
}
