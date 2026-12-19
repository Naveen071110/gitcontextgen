import * as fs from 'fs';
import * as path from 'path';
import { synchronizeRules, watchRules } from '../rulesSync.js';
export async function executeSync(targetPath, options = {}) {
    const workspaceDir = targetPath ? path.resolve(targetPath) : process.cwd();
    console.log('\n' + '='.repeat(72));
    console.log('🔄 GitContextGen Bidirectional Rules Synchronizer');
    console.log('='.repeat(72));
    console.log(`Target Workspace: ${workspaceDir}\n`);
    const claudeExists = fs.existsSync(path.join(workspaceDir, 'CLAUDE.md'));
    const mdcExists = fs.existsSync(path.join(workspaceDir, '.cursor', 'rules', 'project-rules.mdc'));
    if (!claudeExists && !mdcExists) {
        console.log('⚪ No CLAUDE.md or .cursor/rules/project-rules.mdc found yet. Run "gitcontextgen init" first.');
    }
    else {
        const initialResults = synchronizeRules(workspaceDir);
        if (initialResults.length > 0) {
            for (const res of initialResults) {
                console.log(`✅ Synchronized: ${res.direction} (${path.basename(res.sourceFile)} ➔ ${path.basename(res.targetFile)})`);
            }
        }
        else {
            console.log('✨ All rule files (CLAUDE.md & .cursor/rules/project-rules.mdc) are currently in sync.');
        }
    }
    if (options.watch) {
        console.log('\n👀 Watching workspace for rule changes (Press Ctrl+C to exit)...');
        const watcher = watchRules(workspaceDir, (results) => {
            for (const res of results) {
                console.log(`[Sync Event] ${res.direction}: ${path.basename(res.targetFile)} updated with alwaysApply: true preserved.`);
            }
        });
        await new Promise((resolve) => {
            const shutdown = () => {
                watcher.stop();
                process.off('SIGINT', shutdown);
                process.off('SIGTERM', shutdown);
                resolve();
            };
            process.once('SIGINT', shutdown);
            process.once('SIGTERM', shutdown);
        });
    }
}
