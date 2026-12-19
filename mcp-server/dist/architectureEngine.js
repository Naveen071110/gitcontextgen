import zlib from 'zlib';
function encodeDiagram(source) {
    try {
        const deflated = zlib.deflateSync(Buffer.from(source, 'utf-8'));
        return deflated.toString('base64url');
    }
    catch {
        return Buffer.from(source, 'utf-8').toString('base64url');
    }
}
/**
 * Generates Mermaid architecture diagram and Kroki export links from codebase structure
 */
export function generateArchitecture(analysis, style = 'layered') {
    const lines = (analysis.fileTreeSummary || '')
        .split('\n')
        .map((l) => l.trim().replace(/^[-*]\s+/, '').replace(/\\/g, '/').toLowerCase())
        .filter(Boolean);
    const dirs = (analysis.directories || []).map((d) => d.replace(/\\/g, '/').toLowerCase());
    const allPaths = [...lines, ...dirs];
    const hasDirSegment = (segment) => allPaths.some((p) => p === segment || p.startsWith(`${segment}/`) || p.includes(`/${segment}/`) || p.endsWith(`/${segment}`));
    const name = analysis.name;
    const ecosystem = (analysis.manifest.ecosystem || '').toLowerCase();
    const deps = (analysis.manifest.dependencies || []).map((d) => d.toLowerCase());
    const hasApp = hasDirSegment('app') || allPaths.some((p) => p.includes('src/app/'));
    const hasPages = hasDirSegment('pages');
    const hasComponents = hasDirSegment('components');
    const hasLib = hasDirSegment('lib') || hasDirSegment('utils') || hasDirSegment('src');
    const hasApi = hasDirSegment('api') || hasDirSegment('routes') || hasDirSegment('controllers');
    const hasTests = hasDirSegment('tests') || hasDirSegment('test') || hasDirSegment('__tests__');
    const hasSupabase = deps.some((d) => d.includes('supabase')) || hasDirSegment('supabase');
    const hasDatabase = hasSupabase ||
        hasDirSegment('prisma') ||
        hasDirSegment('drizzle') ||
        hasDirSegment('db') ||
        hasDirSegment('models') ||
        allPaths.some((p) => p.endsWith('.sql'));
    const isNext = deps.includes('next') || ecosystem.includes('next');
    const isReact = deps.includes('react') || ecosystem.includes('react');
    const isPython = ecosystem === 'pypi' || ecosystem.includes('python');
    const isRust = ecosystem === 'crates.io' || ecosystem.includes('rust');
    const isGo = ecosystem === 'go' || ecosystem.includes('golang');
    const isPhp = ecosystem === 'php' || ecosystem === 'laravel' || ecosystem === 'wordpress';
    const dirHeader = style === 'flow' ? 'graph LR' : 'graph TD';
    const uiNodes = [];
    if (hasComponents && isReact)
        uiNodes.push('Components["React Components (/components)"]');
    else if (hasComponents)
        uiNodes.push('Components["UI Components (/components)"]');
    if (hasApp && isNext)
        uiNodes.push('Entry["Next.js App Router (/app)"]');
    else if (hasPages && isNext)
        uiNodes.push('Entry["Next.js Pages Router (/pages)"]');
    else if (isPython)
        uiNodes.push('Entry["Python Application Entrypoints"]');
    else if (isRust)
        uiNodes.push('Entry["Rust Crate Entrypoints"]');
    else if (isGo)
        uiNodes.push('Entry["Go Package Entrypoints"]');
    else if (isPhp)
        uiNodes.push('Entry["PHP / Web Entrypoints"]');
    else
        uiNodes.push(`Entry["Application Entrypoints (${name.replace(/"/g, '')})"]`);
    const logicNodes = [];
    if (hasApi)
        logicNodes.push('Api["API / Route Handlers"]');
    if (hasLib)
        logicNodes.push('Core["Core Modules & Libraries"]');
    else
        logicNodes.push('Core["Application Modules"]');
    const edges = [];
    if (hasComponents)
        edges.push('Entry --> Components');
    if (hasApi)
        edges.push('Entry --> Api');
    if (hasApi)
        edges.push('Api --> Core');
    else
        edges.push('Entry --> Core');
    if (hasDatabase)
        edges.push('Core --> DB');
    if (hasTests)
        edges.push('Tests -.-> Core');
    const sections = [
        dirHeader,
        `  subgraph EntryLayer ["Entry & Interface Layer"]`,
        ...uiNodes.map((n) => `    ${n}`),
        `  end`,
        ``,
        `  subgraph LogicLayer ["Core & API Layer"]`,
        ...logicNodes.map((n) => `    ${n}`),
        `  end`,
    ];
    if (hasDatabase) {
        sections.push(``, `  subgraph DataLayer ["Data & Persistence Layer"]`, `    ${hasSupabase ? 'DB[("Supabase PostgreSQL")]' : 'DB[("Database / Schema")]'}`, `  end`);
    }
    if (hasTests) {
        sections.push(``, `  Tests["Automated Tests"]`);
    }
    sections.push(``, ...edges.map((e) => `  ${e}`));
    const diagram = sections.join('\n').trim();
    const encoded = encodeDiagram(diagram);
    const svgUrl = `https://kroki.io/mermaid/svg/${encoded}`;
    const pngUrl = `https://kroki.io/mermaid/png/${encoded}`;
    const embedMarkdown = `![${name} Architecture Diagram](${svgUrl})`;
    return {
        syntax: 'mermaid',
        diagram,
        kroki: {
            svgUrl,
            pngUrl,
            embedMarkdown,
        },
    };
}
