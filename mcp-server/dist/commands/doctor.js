import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as readline from 'readline/promises';
import { execFileSync } from 'child_process';
import { detectWordPress } from '../analyzer/detector.js';
/**
 * Checks if a CLI command is available in system PATH
 */
function isCommandAvailable(command) {
    if (!/^[A-Za-z0-9._-]+$/.test(command))
        return false;
    try {
        const isWindows = process.platform === 'win32';
        execFileSync(isWindows ? 'where' : 'which', [command], {
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        return true;
    }
    catch {
        return false;
    }
}
/**
 * Locates the Claude Desktop configuration file across Windows, macOS, and Linux
 */
export function getClaudeDesktopConfigPath() {
    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
        return path.join(appData, 'Claude', 'claude_desktop_config.json');
    }
    else if (process.platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
    }
    else {
        return path.join(os.homedir(), '.config', 'Claude', 'claude_desktop_config.json');
    }
}
/**
 * Checks for known IDE installations on the host system
 */
export function auditInstalledIDEs(workspaceDir) {
    const isWindows = process.platform === 'win32';
    const isMac = process.platform === 'darwin';
    const homedir = os.homedir();
    // 1. Claude Code CLI
    const claudeCliInPath = isCommandAvailable('claude');
    const claudeJsonPath = path.join(homedir, '.claude.json');
    const hasClaudeJson = fs.existsSync(claudeJsonPath);
    const claudeCodeDetected = claudeCliInPath || hasClaudeJson;
    // 2. Claude Desktop
    const claudeDesktopPath = getClaudeDesktopConfigPath();
    const claudeDesktopDir = path.dirname(claudeDesktopPath);
    const claudeDesktopDetected = fs.existsSync(claudeDesktopDir) || fs.existsSync(claudeDesktopPath);
    // 3. Cursor IDE
    const cursorInPath = isCommandAvailable('cursor');
    const cursorWorkspaceConfig = fs.existsSync(path.join(workspaceDir, '.cursor'));
    let cursorAppInstalled = false;
    if (isWindows) {
        const localAppData = process.env.LOCALAPPDATA || path.join(homedir, 'AppData', 'Local');
        cursorAppInstalled = fs.existsSync(path.join(localAppData, 'Programs', 'cursor'));
    }
    else if (isMac) {
        cursorAppInstalled = fs.existsSync('/Applications/Cursor.app');
    }
    const cursorDetected = cursorInPath || cursorWorkspaceConfig || cursorAppInstalled;
    // 4. Windsurf IDE
    const windsurfInPath = isCommandAvailable('windsurf');
    const windsurfWorkspaceConfig = fs.existsSync(path.join(workspaceDir, '.windsurf'));
    let windsurfAppInstalled = false;
    if (isWindows) {
        const localAppData = process.env.LOCALAPPDATA || path.join(homedir, 'AppData', 'Local');
        windsurfAppInstalled = fs.existsSync(path.join(localAppData, 'Programs', 'windsurf'));
    }
    else if (isMac) {
        windsurfAppInstalled = fs.existsSync('/Applications/Windsurf.app');
    }
    const windsurfDetected = windsurfInPath || windsurfWorkspaceConfig || windsurfAppInstalled;
    // 5. WordPress Studio / WP Architecture
    const wpDetection = detectWordPress(workspaceDir);
    let wpStudioInstalled = false;
    if (isWindows) {
        const localAppData = process.env.LOCALAPPDATA || path.join(homedir, 'AppData', 'Local');
        wpStudioInstalled = fs.existsSync(path.join(localAppData, 'Programs', 'Studio'));
    }
    else if (isMac) {
        wpStudioInstalled = fs.existsSync('/Applications/WordPress Studio.app');
    }
    const wpDetected = wpDetection.isWordPress || wpStudioInstalled || isCommandAvailable('wp');
    return {
        claudeCode: {
            name: 'Claude Code CLI',
            detected: claudeCodeDetected,
            configPath: claudeJsonPath,
            status: claudeCodeDetected ? 'READY' : 'NOT_INSTALLED',
        },
        claudeDesktop: {
            name: 'Claude Desktop',
            detected: claudeDesktopDetected,
            configPath: claudeDesktopPath,
            status: claudeDesktopDetected ? 'READY' : 'NOT_INSTALLED',
        },
        cursor: {
            name: 'Cursor IDE',
            detected: cursorDetected,
            configPath: path.join(workspaceDir, '.cursor', 'rules'),
            status: cursorDetected ? 'READY' : 'NOT_INSTALLED',
        },
        windsurf: {
            name: 'Windsurf IDE (Codeium)',
            detected: windsurfDetected,
            configPath: path.join(workspaceDir, '.windsurf'),
            status: windsurfDetected ? 'READY' : 'NOT_INSTALLED',
        },
        wordpress: {
            name: 'WordPress Studio & WPCS Environment',
            detected: wpDetected,
            version: wpDetection.isWordPress ? wpDetection.version : undefined,
            status: wpDetected ? 'READY' : 'NOT_INSTALLED',
        },
    };
}
/**
 * Registers GitContextGen stdio MCP server in Claude Code CLI configuration (~/.claude.json)
 */
export function registerClaudeCodeMcp() {
    try {
        const configPath = path.join(os.homedir(), '.claude.json');
        let config = {};
        if (fs.existsSync(configPath)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    return false;
                }
                config = parsed;
            }
            catch {
                // Never overwrite an existing unparseable user config file
                return false;
            }
        }
        const existingServers = config.mcpServers && typeof config.mcpServers === 'object' && !Array.isArray(config.mcpServers)
            ? config.mcpServers
            : {};
        existingServers.gitcontextgen = {
            command: 'gitcontextgen',
            args: ['mcp'],
        };
        config.mcpServers = existingServers;
        const tmpPath = `${configPath}.${process.pid}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2), 'utf-8');
        fs.renameSync(tmpPath, configPath);
        return true;
    }
    catch {
        return false;
    }
}
/**
 * Registers GitContextGen stdio MCP server in Claude Desktop configuration file
 */
export function registerClaudeDesktopMcp() {
    try {
        const configPath = getClaudeDesktopConfigPath();
        const configDir = path.dirname(configPath);
        // Only register when Claude Desktop already appears installed (dir or config exists)
        if (!fs.existsSync(configDir) && !fs.existsSync(configPath)) {
            return false;
        }
        let config = {};
        if (fs.existsSync(configPath)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    return false;
                }
                config = parsed;
            }
            catch {
                // Never overwrite an existing unparseable user config file
                return false;
            }
        }
        const existingServers = config.mcpServers && typeof config.mcpServers === 'object' && !Array.isArray(config.mcpServers)
            ? config.mcpServers
            : {};
        existingServers.gitcontextgen = {
            command: 'gitcontextgen',
            args: ['mcp'],
        };
        config.mcpServers = existingServers;
        const tmpPath = `${configPath}.${process.pid}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2), 'utf-8');
        fs.renameSync(tmpPath, configPath);
        return true;
    }
    catch {
        return false;
    }
}
/**
 * Safely creates a bidirectional symlink, hardlink, or synced mirror file across platforms
 */
export function safelyEstablishSymlink(sourcePath, linkPath) {
    try {
        if (fs.existsSync(linkPath)) {
            const stat = fs.lstatSync(linkPath);
            return { success: true, type: stat.isSymbolicLink() ? 'symlink' : 'existing' };
        }
        // Attempt standard symlink first
        try {
            fs.symlinkSync(sourcePath, linkPath, 'file');
            return { success: true, type: 'symlink' };
        }
        catch (symlinkErr) {
            // Windows often requires SeCreateSymbolicLinkPrivilege unless Dev Mode is on. Fallback to hard link:
            try {
                fs.linkSync(sourcePath, linkPath);
                return { success: true, type: 'hardlink' };
            }
            catch (linkErr) {
                // Fallback to copy
                fs.copyFileSync(sourcePath, linkPath);
                return { success: true, type: 'copy' };
            }
        }
    }
    catch (err) {
        return { success: false, type: 'symlink', error: err.message };
    }
}
/**
 * Main Onboarding Execution Wizard: gitcontextgen doctor
 */
export async function executeDoctor(targetPath, options = {}) {
    const workspaceDir = path.resolve(targetPath || process.cwd());
    const isAuto = Boolean(options.silent || options.yes);
    const mcpRegistered = [];
    const symlinksCreated = [];
    const recommendations = [];
    const isJson = Boolean(options.json);
    const log = (...args) => {
        if (!isJson)
            console.log(...args);
    };
    log('\n' + '='.repeat(72));
    log('🩺 GitContextGen Workspace & MCP System Doctor');
    log(`🚀 Auditing Workspace: ${workspaceDir}`);
    log('='.repeat(72));
    // 1. Audit Developer IDEs
    log('\n🖥️  Step 1: Developer IDE & Terminal Engine Detection:');
    const ides = auditInstalledIDEs(workspaceDir);
    for (const [, ide] of Object.entries(ides)) {
        const badge = ide.detected ? '✅' : '⚪';
        const statusText = ide.detected ? 'Active / Detected' : 'Not installed';
        log(`   ${badge} ${ide.name.padEnd(36)} [${statusText}]`);
    }
    let rl = null;
    if (!isAuto) {
        rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    }
    const ask = async (prompt, defaultYes = true) => {
        if (isAuto)
            return true;
        if (!rl)
            return defaultYes;
        const answer = await rl.question(prompt);
        const trimmed = answer.trim().toLowerCase();
        if (!trimmed)
            return defaultYes;
        return trimmed === 'y' || trimmed === 'yes';
    };
    try {
        // 2. Automated MCP Client Registration
        log('\n🔌 Step 2: Automated Model Context Protocol (MCP) Registration:');
        // Register in Claude Code
        let shouldRegisterClaudeCode = !isJson;
        if (!isAuto && !isJson && !options.registerAll) {
            shouldRegisterClaudeCode = await ask('   ↳ Register MCP server in Claude Code CLI (~/.claude.json)? [Y/n]: ', true);
        }
        else if (options.registerAll) {
            shouldRegisterClaudeCode = true;
        }
        if (shouldRegisterClaudeCode) {
            const ok = registerClaudeCodeMcp();
            if (ok) {
                mcpRegistered.push('Claude Code (~/.claude.json)');
                log('   ✅ Registered in Claude Code CLI (~/.claude.json)');
            }
            else {
                recommendations.push('Manually verify ~/.claude.json is valid JSON and writable.');
            }
        }
        // Register in Claude Desktop (only when detected)
        let shouldRegisterDesktop = ides.claudeDesktop.detected && !isJson;
        if (ides.claudeDesktop.detected && !isAuto && !isJson && !options.registerAll) {
            shouldRegisterDesktop = await ask('   ↳ Register MCP server in Claude Desktop application? [Y/n]: ', true);
        }
        else if (options.registerAll && ides.claudeDesktop.detected) {
            shouldRegisterDesktop = true;
        }
        if (shouldRegisterDesktop) {
            const ok = registerClaudeDesktopMcp();
            if (ok) {
                mcpRegistered.push(`Claude Desktop (${getClaudeDesktopConfigPath()})`);
                log(`   ✅ Registered in Claude Desktop (${getClaudeDesktopConfigPath()})`);
            }
            else {
                recommendations.push('Could not update Claude Desktop config (file unparseable or not writable).');
            }
        }
        else if (!ides.claudeDesktop.detected) {
            log('   ⚪ Claude Desktop not detected — skipped config creation.');
        }
        // 3. Symlink Portability Engine
        log('\n🔗 Step 3: Symlink Portability & Rule Sync Engine:');
        const claudePath = path.join(workspaceDir, 'CLAUDE.md');
        const agentsPath = path.join(workspaceDir, 'AGENTS.md');
        const hasClaude = fs.existsSync(claudePath);
        const hasAgents = fs.existsSync(agentsPath);
        if (hasClaude && !hasAgents) {
            let shouldLink = !isJson;
            if (!isAuto && !isJson && !options.linkRules) {
                shouldLink = await ask('   ↳ AGENTS.md missing. Link AGENTS.md -> CLAUDE.md for multi-agent parity? [Y/n]: ', true);
            }
            else if (options.linkRules) {
                shouldLink = true;
            }
            if (shouldLink) {
                const res = safelyEstablishSymlink(claudePath, agentsPath);
                if (res.success) {
                    symlinksCreated.push(`AGENTS.md -> CLAUDE.md (${res.type})`);
                    const desc = res.type === 'copy' ? 'copied snapshot (changes do not auto-sync)' : res.type;
                    log(`   ✅ Linked AGENTS.md -> CLAUDE.md [${desc}]`);
                }
            }
        }
        else if (hasAgents && !hasClaude) {
            let shouldLink = !isJson;
            if (!isAuto && !isJson && !options.linkRules) {
                shouldLink = await ask('   ↳ CLAUDE.md missing. Link CLAUDE.md -> AGENTS.md for Claude CLI parity? [Y/n]: ', true);
            }
            else if (options.linkRules) {
                shouldLink = true;
            }
            if (shouldLink) {
                const res = safelyEstablishSymlink(agentsPath, claudePath);
                if (res.success) {
                    symlinksCreated.push(`CLAUDE.md -> AGENTS.md (${res.type})`);
                    const desc = res.type === 'copy' ? 'copied snapshot (changes do not auto-sync)' : res.type;
                    log(`   ✅ Linked CLAUDE.md -> AGENTS.md [${desc}]`);
                }
            }
        }
        else if (hasClaude && hasAgents) {
            log('   ✅ Rule Symmetry Verified: Both CLAUDE.md and AGENTS.md are active in workspace.');
        }
        else {
            log('   ⚪ Neither CLAUDE.md nor AGENTS.md exist yet. Run "gitcontextgen init" to generate.');
            recommendations.push('Execute "gitcontextgen init" to bootstrap synchronized base rules.');
        }
        // 4. Calculate Health Score from actual detected checks (0-100)
        const detectedCount = Object.values(ides).filter((i) => i.detected).length;
        let score = 0;
        if (detectedCount > 0)
            score += 20;
        if (fs.existsSync(path.join(workspaceDir, '.git')))
            score += 15;
        if (mcpRegistered.length >= 2)
            score += 30;
        else if (mcpRegistered.length === 1)
            score += 20;
        if (hasClaude && hasAgents)
            score += 20;
        else if (hasClaude || hasAgents)
            score += 10;
        if (fs.existsSync(path.join(workspaceDir, '.cursor', 'rules')))
            score += 15;
        const report = {
            workspace: workspaceDir,
            score,
            ides,
            mcpRegistered,
            symlinksCreated,
            recommendations,
        };
        if (isJson) {
            console.log(JSON.stringify(report, null, 2));
            return report;
        }
        log('\n' + '='.repeat(72));
        log(`🎯 Onboarding Readiness Score: ${score}/100`);
        log(`   - Active IDE Integrations: ${detectedCount}`);
        log(`   - Automated MCP Connections: ${mcpRegistered.length}`);
        log(`   - Cross-Tool Rule Links: ${symlinksCreated.length}`);
        if (recommendations.length > 0) {
            log('\n💡 Next Steps:');
            for (const rec of recommendations) {
                log(`   • ${rec}`);
            }
        }
        log('='.repeat(72) + '\n');
        return report;
    }
    finally {
        if (rl) {
            rl.close();
        }
    }
}
