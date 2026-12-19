import * as fs from 'fs';
import * as path from 'path';
import { detectFrameworks } from './analyzer/detector.js';
const DEFAULT_IGNORES = new Set([
    'node_modules',
    '.git',
    '.next',
    '.open-next',
    'dist',
    'build',
    'out',
    'coverage',
    '.turbo',
    '.cache',
    '__pycache__',
    '.pytest_cache',
    '.venv',
    'venv',
    'target',
    '.wrangler',
    '.gemini',
    '.idea',
    '.vscode',
]);
// Strict Pattern Filtering to prevent indexing private keys, credentials, and sensitive databases
const SENSITIVE_FILE_REGEX = /\.(pem|key|pkcs12|pfx|p12|kdb|sqlite|sqlite3|rdb|env(\..+)?)$|^(id_rsa|id_dsa|id_ecdsa|id_ed25519|secrets?|secrets\.json|credentials|credentials\.json|service-account|master\.key|\.npmrc|\.netrc)$/i;
const ALLOWED_DOT_DIRS = new Set(['.github', '.cursor']);
/**
 * Scans a local directory and creates a comprehensive codebase analysis
 */
export async function analyzeLocalDirectory(targetPath, customExcludes = []) {
    const resolvedPath = path.resolve(targetPath);
    if (!fs.existsSync(resolvedPath)) {
        throw new Error(`Target path does not exist: ${resolvedPath}`);
    }
    try {
        const stat = fs.statSync(resolvedPath);
        if (!stat.isDirectory()) {
            throw new Error(`Target path is not a directory: ${resolvedPath}`);
        }
    }
    catch (err) {
        throw new Error(`Cannot access directory at ${resolvedPath}: ${err.message}`);
    }
    const excludesSet = new Set([...DEFAULT_IGNORES, ...customExcludes]);
    const indexedFiles = [];
    const directoriesSet = new Set();
    const visitedRealPaths = new Set();
    try {
        visitedRealPaths.add(fs.realpathSync(resolvedPath));
    }
    catch {
        visitedRealPaths.add(resolvedPath);
    }
    function walk(currentDir, relativeDir = '', depth = 0) {
        if (depth > 12)
            return; // Deep recursion ceiling for large monorepos
        let entries = [];
        try {
            entries = fs.readdirSync(currentDir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            const name = entry.name;
            // Skip sensitive credential files, default ignores, custom ignores, and hidden entries (except .github/.cursor)
            if (excludesSet.has(name) ||
                SENSITIVE_FILE_REGEX.test(name) ||
                (name.startsWith('.') && !ALLOWED_DOT_DIRS.has(name))) {
                continue;
            }
            const relPath = relativeDir ? `${relativeDir}/${name}` : name;
            const fullPath = path.join(currentDir, name);
            let isDirectory = entry.isDirectory();
            let isFile = entry.isFile();
            let realPath = fullPath;
            if (entry.isSymbolicLink()) {
                try {
                    realPath = fs.realpathSync(fullPath);
                    const realStat = fs.statSync(realPath);
                    isDirectory = realStat.isDirectory();
                    isFile = realStat.isFile();
                }
                catch {
                    continue; // Broken or inaccessible symlink
                }
            }
            // Circular symlink and infinite loop prevention
            if (isDirectory) {
                if (visitedRealPaths.has(realPath)) {
                    continue; // Detected symlink cycle or already visited path
                }
                visitedRealPaths.add(realPath);
                directoriesSet.add(relPath);
                walk(fullPath, relPath, depth + 1);
            }
            else if (isFile) {
                indexedFiles.push(relPath);
            }
        }
    }
    walk(resolvedPath, '', 0);
    // Extract Manifest Data
    let ecosystem = 'unknown';
    const dependencies = [];
    const devDependencies = [];
    const scripts = {};
    let manifestContent = '';
    const pkgJsonPath = path.join(resolvedPath, 'package.json');
    const pyprojectPath = path.join(resolvedPath, 'pyproject.toml');
    const reqsPath = path.join(resolvedPath, 'requirements.txt');
    const cargoPath = path.join(resolvedPath, 'Cargo.toml');
    const goModPath = path.join(resolvedPath, 'go.mod');
    if (fs.existsSync(pkgJsonPath)) {
        ecosystem = 'npm';
        try {
            manifestContent = fs.readFileSync(pkgJsonPath, 'utf-8');
            const pkg = JSON.parse(manifestContent);
            if (pkg.dependencies)
                dependencies.push(...Object.keys(pkg.dependencies));
            if (pkg.devDependencies)
                devDependencies.push(...Object.keys(pkg.devDependencies));
            if (pkg.scripts)
                Object.assign(scripts, pkg.scripts);
        }
        catch { }
    }
    else if (fs.existsSync(pyprojectPath)) {
        ecosystem = 'PyPI';
        try {
            manifestContent = fs.readFileSync(pyprojectPath, 'utf-8');
            const depBlock = manifestContent.match(/dependencies\s*=\s*\[([\s\S]*?)\]/);
            if (depBlock) {
                const matches = depBlock[1].matchAll(/["']([A-Za-z0-9_.-]+)/g);
                for (const m of matches) {
                    if (m[1])
                        dependencies.push(m[1]);
                }
            }
            const poetryBlock = manifestContent.match(/\[tool\.poetry\.dependencies\]([\s\S]*?)(?:\n\[|$)/);
            if (poetryBlock) {
                for (const line of poetryBlock[1].split('\n')) {
                    const m = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=/);
                    if (m && m[1] !== 'python')
                        dependencies.push(m[1]);
                }
            }
        }
        catch { }
    }
    else if (fs.existsSync(reqsPath)) {
        ecosystem = 'PyPI';
        try {
            manifestContent = fs.readFileSync(reqsPath, 'utf-8');
            const lines = manifestContent.split('\n');
            for (const line of lines) {
                const trimmed = line.trim();
                if (trimmed && !trimmed.startsWith('#')) {
                    dependencies.push(trimmed.split(/[=<>~]/)[0].trim());
                }
            }
        }
        catch { }
    }
    else if (fs.existsSync(cargoPath)) {
        ecosystem = 'crates.io';
        try {
            manifestContent = fs.readFileSync(cargoPath, 'utf-8');
            const depBlock = manifestContent.match(/\[dependencies\]([\s\S]*?)(?:\n\[|$)/);
            if (depBlock) {
                for (const line of depBlock[1].split('\n')) {
                    const m = line.match(/^\s*([A-Za-z0-9_-]+)\s*=/);
                    if (m)
                        dependencies.push(m[1]);
                }
            }
        }
        catch { }
    }
    else if (fs.existsSync(goModPath)) {
        ecosystem = 'Go';
        try {
            manifestContent = fs.readFileSync(goModPath, 'utf-8');
            const reqBlock = manifestContent.match(/require\s*\(([\s\S]*?)\)/);
            const source = reqBlock ? reqBlock[1] : manifestContent;
            for (const line of source.split('\n')) {
                const m = line.trim().match(/^(?:require\s+)?([A-Za-z0-9.\-_/]+)\s+v[\d.]/);
                if (m)
                    dependencies.push(m[1]);
            }
        }
        catch { }
    }
    // Extract README
    let readmeContent = '';
    const possibleReadmes = ['README.md', 'readme.md', 'README.txt', 'README'];
    for (const r of possibleReadmes) {
        const rPath = path.join(resolvedPath, r);
        if (fs.existsSync(rPath)) {
            try {
                readmeContent = fs.readFileSync(rPath, 'utf-8');
                break;
            }
            catch { }
        }
    }
    // Extract License SPDX if available
    let licenseSpdx = undefined;
    const licensePath = path.join(resolvedPath, 'LICENSE');
    if (fs.existsSync(licensePath)) {
        try {
            const licText = fs.readFileSync(licensePath, 'utf-8');
            if (licText.includes('MIT License'))
                licenseSpdx = 'MIT';
            else if (licText.includes('Apache License') && licText.includes('2.0'))
                licenseSpdx = 'Apache-2.0';
            else if (licText.includes('GNU GENERAL PUBLIC LICENSE') && licText.includes('Version 3'))
                licenseSpdx = 'GPL-3.0';
            else if (licText.includes('BSD 3-Clause'))
                licenseSpdx = 'BSD-3-Clause';
        }
        catch { }
    }
    // Detect Auto-Technology Frameworks (WordPress, Laravel, React/Next.js)
    const frameworks = detectFrameworks(resolvedPath, indexedFiles);
    const wpDetection = frameworks.wordpress;
    if (wpDetection.isWordPress) {
        if (ecosystem === 'unknown' || ecosystem === 'npm') {
            ecosystem = 'wordpress';
        }
    }
    else if (frameworks.laravel.isLaravel) {
        if (ecosystem === 'unknown') {
            ecosystem = 'Laravel';
        }
    }
    // Detect Entry Points
    const entryPoints = [];
    if (frameworks.laravel.hasArtisan) {
        entryPoints.push('artisan');
    }
    const commonEntries = [
        'src/index.ts',
        'src/index.js',
        'src/main.ts',
        'src/main.js',
        'src/app/page.tsx',
        'src/app/page.js',
        'src/app/layout.tsx',
        'app/page.tsx',
        'index.ts',
        'index.js',
        'main.py',
        'app.py',
        'src/main.rs',
        'main.go',
        'functions.php',
        'index.php',
        'style.css',
        'block.json',
    ];
    for (const e of commonEntries) {
        if (fs.existsSync(path.join(resolvedPath, e))) {
            entryPoints.push(e);
        }
    }
    // Build tree summary (capped to top 150 files with explicit truncation indicator)
    const fileTreeSummary = indexedFiles.length > 150
        ? `${indexedFiles.slice(0, 150).join('\n')}\n... and ${indexedFiles.length - 150} more files`
        : indexedFiles.join('\n');
    return {
        path: resolvedPath,
        isRemote: false,
        name: wpDetection.name || path.basename(resolvedPath),
        filesIndexed: indexedFiles.length,
        directories: Array.from(directoriesSet).slice(0, 30),
        entryPoints,
        manifest: {
            ecosystem,
            dependencies: dependencies.slice(0, 50),
            devDependencies: devDependencies.slice(0, 30),
            scripts,
            manifestContent: manifestContent.slice(0, 2000),
        },
        fileTreeSummary,
        readmeContent: readmeContent.slice(0, 3000),
        licenseSpdx,
        wordpress: wpDetection.isWordPress ? wpDetection : undefined,
        frameworks,
    };
}
