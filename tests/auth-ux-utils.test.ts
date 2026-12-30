import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import {
  DEFAULT_AUTH_DESTINATION,
  buildAuthCallbackUrl,
  buildAuthSwitchHref,
  extractSafeAuthParams,
  mapOAuthClientError,
  mapSafeAuthError,
  sanitizeClientRedirectPath,
  sanitizeRepoParam,
} from '../src/components/authUxUtils';
import { getSelectedFileTreeInfo, getSelectedVulnerabilityStatus } from '../src/components/selectedAnalysis';
import { getSafeDownloadFilename } from '../src/components/codeViewerState';
import type { RepositoryAnalysisResult } from '../src/lib/types';

console.log('==============================================================================');
console.log('🧪 Phase 2B.2G: Auth UX, Redirect Safety & Trust Presentation Suite');
console.log('==============================================================================');

// TEST 1: Safe relative redirects preserved
{
  assert.equal(sanitizeClientRedirectPath('/dashboard'), '/dashboard');
  assert.equal(sanitizeClientRedirectPath('/dashboard/proj_123?tab=rules#top'), '/dashboard/proj_123?tab=rules#top');
  assert.equal(sanitizeClientRedirectPath('/dashboard?label=hello%20world'), '/dashboard?label=hello%20world');
  assert.equal(sanitizeClientRedirectPath('/owner/repo'), '/owner/repo');
  console.log('✅ PASS [1]: Safe same-origin relative redirects preserved.');
}

// TEST 2: Malicious, external, protocol-relative, backslash, encoded, and control redirects rejected
{
  const malicious = [
    '',
    '   ',
    ' /dashboard',
    '/dashboard ',
    'https://evil.com/phish',
    'http://evil.com',
    '//evil.com',
    '///evil.com',
    '/\\evil.com',
    '\\/evil.com',
    'javascript:alert(1)',
    '/javascript:alert(1)',
    '/dashboard\\evil',
    '/%2f/evil.com',
    '/%2F/evil.com',
    '/%5cevil.com',
    '/%252f/evil.com',
    '/%c0%af',
    '/dashboard\r\nSet-Cookie:a=b',
    '/dashboard\n',
    '/dashboard\x00',
    '/a:b/c',
    `/${'a'.repeat(600)}`,
  ];
  for (const bad of malicious) {
    assert.equal(
      sanitizeClientRedirectPath(bad),
      DEFAULT_AUTH_DESTINATION,
      `Expected redirect "${bad}" to be rejected`
    );
  }
  console.log('✅ PASS [2]: External, protocol-relative, backslash, encoded, and control redirects rejected.');
}

// TEST 3: Login/Signup query-parameter preservation & partial-pair rejection
{
  assert.equal(
    buildAuthSwitchHref('/auth/signup', '?redirect=%2Fdashboard%2Fabc%3Ftab%3Drules&save_owner=facebook&save_repo=react&error=access_denied&junk=1'),
    '/auth/signup?next=%2Fdashboard%2Fabc%3Ftab%3Drules&save_owner=facebook&save_repo=react'
  );
  assert.equal(
    buildAuthSwitchHref('/auth/login', '?next=//evil.com&save_owner=only-owner'),
    '/auth/login?next=%2Fdashboard'
  );
  const cb = new URL(
    buildAuthCallbackUrl('https://app.example', '?redirect=/dashboard/p1&save_owner=vercel&save_repo=next.js&evil=1')
  );
  assert.equal(cb.origin, 'https://app.example');
  assert.equal(cb.pathname, '/auth/callback');
  assert.equal(cb.searchParams.get('next'), '/dashboard/p1');
  assert.equal(cb.searchParams.get('save_owner'), 'vercel');
  assert.equal(cb.searchParams.get('save_repo'), 'next.js');
  assert.equal(cb.searchParams.get('evil'), null);

  assert.equal(sanitizeRepoParam('..'), null);
  assert.equal(sanitizeRepoParam('a/b'), null);
  assert.equal(sanitizeRepoParam('next.js'), 'next.js');
  assert.deepEqual(extractSafeAuthParams('?save_owner=facebook'), {
    next: null,
    saveOwner: null,
    saveRepo: null,
  });
  console.log('✅ PASS [3]: Login/Signup query-parameter preservation and repo param validation verified.');
}

// TEST 4: Safe OAuth error mapping (never reflects untrusted raw payloads)
{
  assert.equal(
    mapSafeAuthError('?error=access_denied&error_description=<script>alert(1)</script>'),
    'GitHub sign-in was cancelled. You can try again whenever you are ready.'
  );
  assert.equal(
    mapSafeAuthError('?error=Could+not+authenticate+with+GitHub'),
    'Could not authenticate with GitHub. Please try signing in again.'
  );
  assert.equal(
    mapSafeAuthError('?error=RAW_SQL_INTERNAL_TRACE&error_description=secret_token_123'),
    'Authentication could not be completed. Please try signing in again.'
  );
  assert.equal(mapSafeAuthError(''), null);
  assert.equal(
    mapOAuthClientError({ message: 'provider leaked sk_live_secret_token' }, 'Fallback message'),
    'Fallback message'
  );
  assert.equal(
    mapOAuthClientError(new Error('network fetch failed'), 'Fallback message'),
    'Network error while starting GitHub authentication. Please try again.'
  );
  console.log('✅ PASS [4]: Safe OAuth error mapping hides untrusted error_description and provider internals.');
}

// TEST 5: Missing vulnerabilityCount never becomes zero
{
  const missingResult = {
    owner: 'acme',
    repo: 'app',
    repoUrl: 'https://github.com/acme/app',
    defaultBranch: 'main',
    analyzedAt: '2026-12-29T00:00:00Z',
    contextMarkdown: '',
    mermaidArchitecture: '',
    fileTreeSummary: '',
    analysisEngine: 'local',
    deepseekEnhanced: false,
  } as RepositoryAnalysisResult;
  const missing = getSelectedVulnerabilityStatus(missingResult);
  assert.equal(missing.reported, false);
  assert.equal(missing.count, null);
  assert.equal(missing.badgeText, 'Not reported by this analysis');

  const zero = getSelectedVulnerabilityStatus({ ...missingResult, vulnerabilityCount: 0 });
  assert.equal(zero.reported, true);
  assert.equal(zero.count, 0);
  assert.match(zero.receiptText, /unavailable|no supported manifest/i);
  console.log('✅ PASS [5]: Missing vulnerability status never collapses to zero.');
}

// TEST 6: 300-line / 301-line truncation boundary display
{
  const exact300 = Array.from({ length: 300 }, (_, i) => `[FILE] src/f${i}.ts`).join('\n');
  const exactInfo = getSelectedFileTreeInfo(exact300);
  assert.equal(exactInfo.lines.length, 300);
  assert.equal(exactInfo.isTruncated, false);
  assert.equal(exactInfo.truncationLine, null);

  const truncated301 = `${exact300}\n... and 42 more files`;
  const truncInfo = getSelectedFileTreeInfo(truncated301);
  assert.equal(truncInfo.lines.length, 300);
  assert.equal(truncInfo.isTruncated, true);
  assert.equal(truncInfo.truncatedFilesCount, 42);
  assert.equal(truncInfo.truncationLine, '... and 42 more files');
  console.log('✅ PASS [6]: 300/301-line truncation boundary separates entries from truncation line.');
}

// TEST 7: Safe filename sanitization and Tier 4 source wiring invariants
{
  assert.equal(getSafeDownloadFilename('../evil/repo-analysis.json', 'repo-analysis.json'), 'repo-analysis.json');
  assert.equal(getSafeDownloadFilename('a:b*?c.json', 'repo-analysis.json'), 'a-b--c.json');

  const repoRoot = path.resolve(__dirname, '..');
  const loginSrc = fs.readFileSync(path.join(repoRoot, 'src/app/auth/login/page.tsx'), 'utf8');
  const signupSrc = fs.readFileSync(path.join(repoRoot, 'src/app/auth/signup/page.tsx'), 'utf8');
  const dashSrc = fs.readFileSync(path.join(repoRoot, 'src/app/dashboard/page.tsx'), 'utf8');
  const dashIdSrc = fs.readFileSync(path.join(repoRoot, 'src/app/dashboard/[id]/page.tsx'), 'utf8');
  const featureSrc = fs.readFileSync(path.join(repoRoot, 'src/components/FeatureGrid.tsx'), 'utf8');
  const readinessUiSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentReadinessScore.tsx'), 'utf8');
  const heroSrc = fs.readFileSync(path.join(repoRoot, 'src/components/HeroSection.tsx'), 'utf8');
  const navbarSrc = fs.readFileSync(path.join(repoRoot, 'src/components/Navbar.tsx'), 'utf8');
  const workspaceSrc = fs.readFileSync(path.join(repoRoot, 'src/components/RepoWorkspaceView.tsx'), 'utf8');

  for (const [name, src] of [
    ['login', loginSrc],
    ['signup', signupSrc],
  ] as const) {
    assert.match(src, /setIsLoading\(false\)/, `${name} must reset isLoading on error`);
    assert.match(src, /mapSafeAuthError/, `${name} must map safe query errors`);
    assert.match(src, /buildAuthCallbackUrl/, `${name} must validate redirectTo callback URL`);
    assert.match(src, /buildAuthSwitchHref/, `${name} must preserve safe params across login/signup links`);
    assert.doesNotMatch(src, /from '@\/lib\/github'/, `${name} must not import server-only github.ts`);
  }
  assert.doesNotMatch(loginSrc, /ShieldCheck/);

  assert.match(dashSrc, /\?next=\/dashboard/);
  assert.doesNotMatch(dashSrc, /\?redirect=/);
  assert.match(dashIdSrc, /\?next=/);
  assert.doesNotMatch(dashIdSrc, /\?redirect=/);

  assert.match(featureSrc, /1\. Executive Summary/);
  assert.match(featureSrc, /2\. Codebase Topology &amp; AST/);
  assert.match(featureSrc, /3\. Generated AI Rules &amp; Context/);
  assert.match(featureSrc, /4\. Architecture &amp; Dependency Map/);
  assert.match(featureSrc, /5\. Client Handoff &amp; Progress/);
  assert.doesNotMatch(featureSrc, /Security &amp; Licences|OSV Matrix|File Inventory/);

  assert.doesNotMatch(readinessUiSrc, /vulnerabilityCount = 0/);
  assert.doesNotMatch(readinessUiSrc, /0 Known CVEs in Manifest/);
  assert.match(readinessUiSrc, /OSV Status Not Reported/);

  assert.match(heroSrc, /const \[saveError, setSaveError\]/);
  assert.match(heroSrc, /onAuthStateChange/);
  assert.match(heroSrc, /setIsSaved\(false\)/);
  assert.match(heroSrc, /normalizeRepoKey\(result!\.repoUrl\) === normalizeRepoKey\(urlToFetch\)/);
  assert.doesNotMatch(heroSrc, /handleSaveToWorkspace/);

  assert.match(navbarSrc, /router\.refresh\(\)/);
  assert.match(navbarSrc, /pathname\?\.startsWith\('\/dashboard'\)/);

  assert.doesNotMatch(workspaceSrc, /0 secrets detected \(clean\)/);
  assert.doesNotMatch(workspaceSrc, /Full tree \(<300 nodes\)/);
  assert.match(workspaceSrc, /getSafeDownloadFilename\(/);
  assert.match(workspaceSrc, /window\.setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 1000\)/);
  assert.match(workspaceSrc, /comparisonResult\.vulnerabilityDelta === null/);
  assert.match(workspaceSrc, /flex items-center justify-between gap-2 pt-1 border-t border-\[#30363d\]\/50/);

  console.log('✅ PASS [7]: All Tier 4 auth, export honesty, JSON download, and scope wiring invariants verified.');
}

// [8] Phase C.2J-B + C.2J-B.3: Behavioral tests for HeroSection error classifier,
//     honest static sample fixture, and RepoWorkspaceView guest banner config.
{
  function loadTranspiledExports<T>(sourceFile: string, tsSource: string, exportNames: string[]): T {
    const transpiled = ts.transpileModule(tsSource, {
      fileName: sourceFile,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    });
    const mod: { exports: Record<string, unknown> } = { exports: {} };
    vm.runInNewContext(transpiled.outputText, { exports: mod.exports, module: mod });
    for (const name of exportNames) {
      assert.ok(name in mod.exports, `Expected ${name} to be exported from ${sourceFile}`);
    }
    return mod.exports as T;
  }

  function sliceBetween(src: string, startMarker: string, endMarker: string, label: string): string {
    const startIdx = src.indexOf(startMarker);
    assert.ok(startIdx !== -1, `Expected start marker for ${label}`);
    const endIdx = src.indexOf(endMarker, startIdx);
    assert.ok(endIdx !== -1, `Expected end marker for ${label}`);
    return src.slice(startIdx, endIdx);
  }

  const repoRoot = path.resolve(__dirname, '..');
  const heroSrc = fs.readFileSync(path.join(repoRoot, 'src/components/HeroSection.tsx'), 'utf8');
  const workspaceSrc = fs.readFileSync(path.join(repoRoot, 'src/components/RepoWorkspaceView.tsx'), 'utf8');

  // Execute actual HeroSection classifyHeroAnalysisError() and STATIC_SAMPLE_PREVIEW
  const heroPureBlock =
    sliceBetween(heroSrc, 'const STATIC_SAMPLE_CLAUDE_MD =', 'export default function HeroSection()', 'HeroSection pure declarations');
  const heroExports = loadTranspiledExports<{
    classifyHeroAnalysisError: (error: string, statusCode?: number | null) => {
      kind: string;
      title: string;
      badge: string;
      message: string;
      showSignIn: boolean;
    };
    STATIC_SAMPLE_PREVIEW: RepositoryAnalysisResult;
  }>('HeroSection.pure.ts', heroPureBlock, ['classifyHeroAnalysisError', 'STATIC_SAMPLE_PREVIEW']);

  // 1. GitHub API 403 rate-limit errors classify as rate_limited (never forbidden)
  for (const [msg, status] of [
    ['GitHub API rate limit exceeded (403). Please retry.', 403],
    ['GitHub API rate limit exceeded (403). Please retry.', 422],
    ['API rate limit exceeded for installation', 403],
    ['Too many requests', 429],
    ['Hourly guest analysis limit reached (15/hr). Sign in with GitHub for higher limits.', null],
    ['Hourly repository analysis limit reached (40/hr). Cached repositories load immediately.', 422],
  ] as const) {
    const out = heroExports.classifyHeroAnalysisError(msg, status);
    assert.equal(out.kind, 'rate_limited', `Expected rate_limited for status=${String(status)} msg="${msg}"`);
    assert.equal(out.title, 'GitHub API Rate Limit Reached');
    assert.equal(out.badge, 'Rate Limited');
    assert.equal(out.showSignIn, false);
  }

  // 2. Genuine restricted-access 403 errors remain forbidden
  for (const [msg, status] of [
    ['Forbidden: AI analysis is currently restricted to authorized testing accounts.', 403],
    ['Access denied', 403],
    ['Forbidden', null],
  ] as const) {
    const out = heroExports.classifyHeroAnalysisError(msg, status);
    assert.equal(out.kind, 'forbidden', `Expected forbidden for status=${String(status)} msg="${msg}"`);
    assert.equal(out.title, 'Restricted Access');
    assert.equal(out.badge, 'Restricted');
    assert.equal(out.showSignIn, false);
  }

  // 3. 401 remains unauthorized (including without literal '401' in body); unrelated digits do not misfire
  for (const [msg, status] of [
    ['Unauthorized: Please sign in with GitHub to access AI analysis.', 401],
    ['Session expired', 401],
    ['401 Unauthorized', null],
  ] as const) {
    const out = heroExports.classifyHeroAnalysisError(msg, status);
    assert.equal(out.kind, 'unauthorized', `Expected unauthorized for status=${String(status)} msg="${msg}"`);
    assert.equal(out.title, 'Sign In Required');
    assert.equal(out.badge, 'Auth Required');
    assert.equal(out.showSignIn, true);
  }
  assert.equal(
    heroExports.classifyHeroAnalysisError('Failed to analyze repo-4010/project', 422).kind,
    'generic',
    'Digits 4010 must not trigger unauthorized'
  );
  assert.equal(
    heroExports.classifyHeroAnalysisError('Repository 4032 not found', 422).kind,
    'not_found',
    'Digits 4032 must not trigger forbidden'
  );

  // 4 & 5. Static sample makes zero unsupported MIT, zero-CVE, or zero-secret claims
  const sample = heroExports.STATIC_SAMPLE_PREVIEW;
  assert.equal(sample.licenseSpdx, undefined, 'Sample must not claim MIT or any unverified license');
  assert.equal(sample.vulnerabilityCount, undefined, 'Sample must not report vulnerabilityCount=0');
  assert.equal(sample.criticalVulnerabilityCount, undefined, 'Sample must not report criticalVulnerabilityCount=0');
  assert.equal(sample.sanitizedSecretsCount, undefined, 'Sample must not report sanitizedSecretsCount=0');
  assert.equal(sample.sanitizedSecretTypes, undefined, 'Sample must not report sanitizedSecretTypes=[]');
  assert.equal(sample.monetizableOutputs?.licenseSpdx, undefined);
  assert.equal(sample.monetizableOutputs?.vulnerabilityCount, undefined);
  assert.equal(sample.monetizableOutputs?.criticalVulnerabilityCount, undefined);
  assert.equal(sample.monetizableOutputs?.sanitizedSecretsCount, undefined);
  assert.equal(sample.monetizableOutputs?.sanitizedSecretTypes, undefined);
  assert.doesNotMatch(JSON.stringify(sample), /\bMIT\b/, 'Sample fixture must not contain MIT claim');
  assert.equal(getSelectedVulnerabilityStatus(sample).reported, false);
  assert.equal(getSelectedVulnerabilityStatus(sample).count, null);
  assert.equal(getSelectedVulnerabilityStatus(sample).badgeText, 'Not reported by this analysis');

  // Static sample labels and provider neutrality
  const sanitizedSampleJson = JSON.stringify(sample).replace(/"deepseekEnhanced":false/g, '');
  assert.doesNotMatch(sanitizedSampleJson, /deepseek/i, 'Static sample preview must not expose provider names');

  // 6 & 7. Signed-out guard skips /api/analyze and does NOT compute/display readiness score
  const handleIdx = heroSrc.indexOf('const handleAnalyze = async');
  const guardIdx = heroSrc.indexOf('if (!user) {', handleIdx);
  const fetchIdx = heroSrc.indexOf("fetch('/api/analyze'", handleIdx);
  assert.ok(handleIdx !== -1 && guardIdx !== -1 && fetchIdx !== -1, 'Expected handleAnalyze, !user guard, and /api/analyze fetch');
  assert.ok(guardIdx < fetchIdx, 'Signed-out !user guard must precede fetch(\'/api/analyze\')');
  const guardEndIdx = heroSrc.indexOf('return;', guardIdx);
  assert.ok(guardEndIdx !== -1 && guardEndIdx < fetchIdx, 'Signed-out !user guard must return before fetch(\'/api/analyze\')');
  const guardBlock = heroSrc.slice(guardIdx, guardEndIdx + 'return;'.length);
  assert.match(guardBlock, /setIsStaticSample\(true\)/);
  assert.match(guardBlock, /setResult\(STATIC_SAMPLE_PREVIEW\)/);
  assert.match(guardBlock, /setReadinessScore\(null\)/);
  assert.doesNotMatch(guardBlock, /calculateReadinessScore\(/);
  assert.match(guardBlock, /return;/);
  assert.doesNotMatch(guardBlock, /fetch\(/);

  // JSX wiring for sample disclosure, readiness score suppression, HTTP status forwarding, and signed-in path
  assert.match(heroSrc, /Static Sample Preview/);
  assert.match(heroSrc, /Not a live repository analysis/);
  assert.match(heroSrc, /No repository fetch, license check, vulnerability scan, secret scan, or readiness score was computed\./);
  assert.match(heroSrc, /\{result && !isStaticSample && readinessScore && \(/);
  assert.match(heroSrc, /classifyHeroAnalysisError\(error, errorStatus\)/);
  assert.match(heroSrc, /throw Object\.assign\(new Error\(errText\), \{ status: res\.status \}\)/);
  assert.match(heroSrc, /href="\/auth\/login\?next=\/"/);
  assert.match(heroSrc, /body:\s*JSON\.stringify\(\{\s*url:\s*urlToFetch\s*\}\)/);
  assert.match(heroSrc, /isStaticSample=\{isStaticSample\}/);

  // 8 & 9. Execute actual RepoWorkspaceView getGuestBannerConfig()
  const guestHelperBlock = sliceBetween(
    workspaceSrc,
    'export interface GuestBannerConfig',
    'export type WorkspaceTabType',
    'RepoWorkspaceView getGuestBannerConfig'
  );
  const workspaceExports = loadTranspiledExports<{
    getGuestBannerConfig: (isStaticSample: boolean, owner: string, repo: string) => {
      heading: string;
      description: string;
      ctaLabel: string;
      href: string;
    };
  }>('RepoWorkspaceView.guestBanner.ts', guestHelperBlock, ['getGuestBannerConfig']);

  const sampleBanner = workspaceExports.getGuestBannerConfig(true, sample.owner, sample.repo);
  assert.equal(sampleBanner.href, '/auth/login?next=/');
  assert.doesNotMatch(sampleBanner.href, /save_owner|save_repo|example-org|sample-nextjs-app|\/dashboard/);
  assert.doesNotMatch(
    `${sampleBanner.heading} ${sampleBanner.description} ${sampleBanner.ctaLabel}`,
    /free account|free beta|free plan|sign up free/i
  );

  const realBanner = workspaceExports.getGuestBannerConfig(false, 'acme-org', 'real.app');
  assert.equal(realBanner.href, '/auth/login?save_owner=acme-org&save_repo=real.app&next=/dashboard');
  assert.doesNotMatch(
    `${realBanner.heading} ${realBanner.description} ${realBanner.ctaLabel}`,
    /free account|free beta|free plan|sign up free/i
  );
  assert.match(workspaceSrc, /getGuestBannerConfig\(isStaticSample, result\.owner, result\.repo\)/);

  // 10. Existing handleSaveProject static-sample guard stays intact
  assert.match(heroSrc, /window\.location\.href = isStaticSample\s*\?\s*'\/auth\/login\?next=\/'/);

  console.log('✅ PASS [8]: Behavioral tests verified 403 rate-limit/forbidden/401 classification, honest static sample, and guest banner routing.');
}

console.log('==============================================================================');
console.log('🎉 PHASE 2B.2G + C.2J-B + C.2J-B.3: AUTH UX & TRUST SUITE PASSED 100% (8/8 GROUPS)');
console.log('==============================================================================');
