'use client';

import { useRef, useState, useEffect } from 'react';
import Link from 'next/link';
import { motion, useScroll, useTransform } from 'framer-motion';
import { GithubIcon } from '@/components/icons/Github';
import {
  ClaudeCodeIcon,
  CursorIcon,
  WindsurfIcon,
  WordPressStudioIcon,
  ReplitIcon,
  LovableIcon,
  BoltIcon,
} from '@/components/icons/Integrations';
import { switchExportFormatAction } from '@/lib/actions';
import { createClient } from '@/lib/supabase/client';
import { RepositoryAnalysisResult } from '@/lib/types';
import Navbar from '@/components/Navbar';
import LoadingSkeleton from '@/components/LoadingSkeleton';
import dynamic from 'next/dynamic';

const RepoWorkspaceView = dynamic(() => import('@/components/RepoWorkspaceView'), {
  loading: () => <LoadingSkeleton />,
  ssr: false,
});
import AgentReadinessScore from '@/components/AgentReadinessScore';
import BrowserRedirectLoop from '@/components/BrowserRedirectLoop';
import { calculateReadinessScore, ReadinessScoreResult, ExportFormat } from '@/lib/readiness';
import {
  Zap,
  Cpu,
  ArrowRight,
  ShieldAlert,
  FolderGit2,
  FileCode2,
  GitGraph,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  Copy,
  Check,
  Radio,
  ExternalLink,
  RotateCcw,
  Layers,
  Lock,
  Brain,
  FileSpreadsheet
} from 'lucide-react';

const STATIC_SAMPLE_CLAUDE_MD = `# CLAUDE.md — sample-nextjs-app (Static Sample Preview)
> **Preview Mode**: Curated static sample fixture — NOT a live repository analysis.
> **Purpose**: Demonstrates structured context output without invoking backend AI analysis.

## Verified Sample Commands
- Install: \`npm install\`
- Dev Server: \`npm run dev\`
- Typecheck: \`npx tsc --noEmit\`
- Build: \`npm run build\`

## Architectural Invariants
1. Keep Server Components by default; mark interactive leaves with \`'use client'\`.
2. Enforce server-side authorization checks before accessing databases or external APIs.
3. Never commit secrets, tokens, or local \`.env\` files.`;

const STATIC_SAMPLE_AGENTS_MD = `# AGENTS.md — sample-nextjs-app (Static Sample Preview)

Curated static sample manifest illustrating multi-agent coordination rules.
Sign in with GitHub to request live repository analysis when authorized.`;

const STATIC_SAMPLE_MERMAID = `graph TD
  Client["Browser UI (Next.js App Router)"] --> Server["Server Actions / API Routes"]
  Server --> Auth["Session & Authorization Gate"]
  Auth --> Store["Database & Cache Layer"]`;

export interface HeroAnalysisErrorDisplay {
  kind: 'unauthorized' | 'rate_limited' | 'forbidden' | 'not_found' | 'timeout' | 'invalid_url' | 'generic';
  title: string;
  badge: string;
  message: string;
  showSignIn: boolean;
}

export function classifyHeroAnalysisError(
  error: string,
  statusCode?: number | null
): HeroAnalysisErrorDisplay {
  const errLower = error.toLowerCase();
  const has401 = statusCode === 401 || /\b401\b/.test(errLower);
  const has403 = statusCode === 403 || /\b403\b/.test(errLower);
  const has404 = statusCode === 404 || /\b404\b/.test(errLower);
  const has429 = statusCode === 429 || /\b429\b/.test(errLower);

  const hasRateLimitSignal =
    has429 ||
    /\brate[\s-]?limit(?:ed|s|ing)?\b/.test(errLower) ||
    errLower.includes('too many requests') ||
    errLower.includes('hourly repository analysis limit') ||
    errLower.includes('hourly guest analysis limit');

  const isUnauthorized =
    statusCode === 401 ||
    (!hasRateLimitSignal && (has401 || errLower.includes('unauthorized')));

  if (isUnauthorized) {
    return {
      kind: 'unauthorized',
      title: 'Sign In Required',
      badge: 'Auth Required',
      message: 'Please sign in with GitHub to request live repository analysis.',
      showSignIn: true,
    };
  }

  // Prioritize rate-limit signals ahead of generic 403/forbidden handling so GitHub 403 rate limits
  // are never misclassified as restricted access.
  if (hasRateLimitSignal) {
    return {
      kind: 'rate_limited',
      title: 'GitHub API Rate Limit Reached',
      badge: 'Rate Limited',
      message: 'The GitHub API rate limit was reached. Cached repositories load immediately; please retry uncached repositories after a moment.',
      showSignIn: false,
    };
  }

  if (has403 || errLower.includes('forbidden') || errLower.includes('restricted to authorized')) {
    return {
      kind: 'forbidden',
      title: 'Restricted Access',
      badge: 'Restricted',
      message: 'Live AI analysis is currently restricted to authorized testing accounts.',
      showSignIn: false,
    };
  }

  if (errLower.includes('private') || errLower.includes('not found') || has404) {
    return {
      kind: 'not_found',
      title: 'Private Repository or Not Found',
      badge: 'Public Only',
      message: "Private repositories aren't supported yet, or this repository does not exist. Please check the URL and make sure the repository is public.",
      showSignIn: false,
    };
  }

  if (
    errLower.includes('timeout') ||
    errLower.includes('timed out') ||
    errLower.includes('too long') ||
    errLower.includes('abort')
  ) {
    return {
      kind: 'timeout',
      title: 'Analysis Gateway Timeout (>45s)',
      badge: 'Gateway Timeout',
      message: 'GitHub tree streams exceeded the 45-second execution budget. Very large repositories may need to be retried.',
      showSignIn: false,
    };
  }

  if (
    errLower.includes('invalid') ||
    errLower.includes('format') ||
    errLower.includes('typo') ||
    errLower.includes('valid public')
  ) {
    return {
      kind: 'invalid_url',
      title: 'Invalid Repository URL',
      badge: 'Validation Error',
      message: 'Please enter a valid GitHub repository in the format "owner/repo" or "https://github.com/owner/repo".',
      showSignIn: false,
    };
  }

  return {
    kind: 'generic',
    title: 'Repository Analysis Error',
    badge: 'Analysis Error',
    message: error,
    showSignIn: false,
  };
}

export const STATIC_SAMPLE_PREVIEW: RepositoryAnalysisResult = {
  repoUrl: 'https://github.com/example-org/sample-nextjs-app',
  owner: 'example-org',
  repo: 'sample-nextjs-app',
  defaultBranch: 'main',
  fileTreeSummary: [
    '[FILE] package.json',
    '[FILE] tsconfig.json',
    '[FILE] next.config.ts',
    '[FILE] src/app/layout.tsx',
    '[FILE] src/app/page.tsx',
    '[FILE] src/app/api/health/route.ts',
    '[FILE] src/lib/config.ts',
  ].join('\n'),
  readmeContent: '# sample-nextjs-app\n\nIllustrative static sample repository fixture. No repository fetch or security scan was run.',
  contextMarkdown: STATIC_SAMPLE_CLAUDE_MD,
  mermaidArchitecture: STATIC_SAMPLE_MERMAID,
  analyzedAt: '2026-12-30T00:00:00.000Z',
  totalFiles: 7,
  skippedFilesCount: 0,
  archetype: 'SAAS_WEB_APP',
  analysisEngine: 'local',
  deepseekEnhanced: false,
  monetizableOutputs: {
    framework: 'Next.js',
    archetype: 'SAAS_WEB_APP',
    onboarding: {
      claudeMd: STATIC_SAMPLE_CLAUDE_MD,
      agentsMd: STATIC_SAMPLE_AGENTS_MD,
      devCommands: ['npm install', 'npm run dev', 'npx tsc --noEmit', 'npm run build'],
      stylingStandards: 'Tailwind CSS utility classes',
      componentRules: 'Server Components by default; explicit client boundaries.',
    },
    cursorRules: [
      {
        filename: 'project-rules.mdc',
        framework: 'Next.js',
        content: '---\ndescription: Sample Next.js rules\nglobs: *\nalwaysApply: true\n---\n\nRun `npx tsc --noEmit` after edits.',
      },
    ],
    architecture: {
      mermaidGraph: STATIC_SAMPLE_MERMAID,
      flowchartNodes: [
        { id: 'Client', label: 'Browser UI', type: 'frontend' },
        { id: 'Server', label: 'API Routes', type: 'backend' },
        { id: 'Store', label: 'Data Layer', type: 'database' },
      ],
    },
    clientHandoffReport: {
      title: 'Static Sample Client Handoff',
      summary: 'Curated static sample preview illustrating structured executive handoff formatting.',
      categories: {
        newFeatures: ['Sample Next.js App Router layout and route map'],
        securityMaintenance: ['Illustrative server-side auth boundary example'],
        userExperience: ['Responsive sample workspace preview'],
      },
      markdown: '### Static Sample Preview\n\nThis is a curated static sample — not a live analysis or security scan.',
    },
    analysisEngine: 'local',
    deepseekEnhanced: false,
    defaultBranch: 'main',
    totalFiles: 7,
    skippedFilesCount: 0,
  },
};

export default function HeroSection() {
  const sectionRef = useRef<HTMLElement>(null);
  const auditResultsRef = useRef<HTMLDivElement>(null);
  const timeoutRef = useRef<number | null>(null);

  // PLG Sandbox state
  const [repoUrl, setRepoUrl] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [status, setStatus] = useState<'idle' | 'running' | 'complete' | 'error'>('idle');
  const [activeAbortController, setActiveAbortController] = useState<AbortController | null>(null);
  const [loadingStep, setLoadingStep] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [result, setResult] = useState<RepositoryAnalysisResult | null>(null);
  const [previousResult, setPreviousResult] = useState<RepositoryAnalysisResult | null>(null);
  const [readinessScore, setReadinessScore] = useState<ReadinessScoreResult | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>('agents');
  const [formattedContent, setFormattedContent] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'truth' | 'spec' | 'architecture' | 'security' | 'sync'>('truth');
  const [copiedCode, setCopiedCode] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [user, setUser] = useState<any>(null);
  const [isSaved, setIsSaved] = useState<boolean>(false);
  const [isStaticSample, setIsStaticSample] = useState<boolean>(false);
  const [isCachedResult, setIsCachedResult] = useState<boolean>(false);
  const [cacheAgeText, setCacheAgeText] = useState<string>('');

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data, error: authErr }) => {
      if (!authErr) setUser(data.user ?? null);
    }).catch(() => {});

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      if (!session?.user) {
        setIsSaved(false);
      } else {
        setIsStaticSample(false);
      }
    });

    return () => {
      authListener?.subscription.unsubscribe();
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const fmtParam = params.get('format') as ExportFormat | null;
      if (fmtParam && ['agent_readme', 'agents', 'claude', 'copilot', 'cursor', 'replit', 'windsurf'].includes(fmtParam)) {
        setSelectedFormat(fmtParam);
      }
    }
  }, []);

  const handleCancelAnalysis = () => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (activeAbortController) {
      activeAbortController.abort();
      setActiveAbortController(null);
    }
    setIsLoading(false);
    setStatus('idle');
    setLoadingStep('');
    setErrorStatus(null);
  };

  const handleAnalyze = async (e?: React.FormEvent, targetUrl?: string) => {
    if (e) e.preventDefault();
    const urlToFetch = (targetUrl || repoUrl).trim();

    // Signed-out visitors receive a curated static sample preview without calling /api/analyze.
    if (!user) {
      setError(null);
      setErrorStatus(null);
      setSaveError(null);
      setIsCachedResult(false);
      setCacheAgeText('');
      setPreviousResult(null);
      setIsSaved(false);
      setIsStaticSample(true);
      setResult(STATIC_SAMPLE_PREVIEW);
      setReadinessScore(null);
      setFormattedContent(STATIC_SAMPLE_PREVIEW.contextMarkdown);
      setActiveTab('truth');
      setStatus('complete');
      setIsLoading(false);
      setLoadingStep('');
      setTimeout(() => {
        auditResultsRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 100);
      return;
    }

    if (!urlToFetch || urlToFetch.length === 0) {
      setError('Please enter a valid public GitHub repository URL.');
      setErrorStatus(null);
      setStatus('error');
      return;
    }

    setIsStaticSample(false);

    if (activeAbortController) {
      activeAbortController.abort();
    }
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    const controller = new AbortController();
    setActiveAbortController(controller);
    const timeout = window.setTimeout(() => {
      controller.abort();
    }, 45_000);
    timeoutRef.current = timeout;

    setIsLoading(true);
    setStatus('running');
    setLoadingStep('1/3 Parsing Repository URL...');
    setError(null);
    setErrorStatus(null);
    setSaveError(null);
    const normalizeRepoKey = (value: string): string => {
      const cleaned = value.trim().replace(/[?#].*$/, '').replace(/^https?:\/\/(?:www\.)?github\.com\//i, '').replace(/\.git\/?$/i, '').replace(/\/+$/, '');
      const parts = cleaned.split('/').filter(Boolean);
      return parts.length >= 2 ? `${parts[0]}/${parts[1]}`.toLowerCase() : cleaned.toLowerCase();
    };
    const isSameRepo =
      Boolean(result) &&
      normalizeRepoKey(result!.repoUrl) === normalizeRepoKey(urlToFetch);
    if (isSameRepo) {
      setPreviousResult(result);
    } else {
      setPreviousResult(null);
      setIsSaved(false);
    }
    setResult(null);
    setReadinessScore(null);

    const storageKey = `gitcontextgen_cache_${urlToFetch.toLowerCase()}`;

    // 0. Instant Client-Side Session Cache Check (1-hour TTL, cleared on tab close)
    try {
      try { localStorage.removeItem(storageKey); } catch {}
      const cachedJson = sessionStorage.getItem(storageKey);
      if (cachedJson) {
        const parsedCache = JSON.parse(cachedJson);
        const ageMs = Date.now() - (parsedCache?.timestamp || 0);
        const SESSION_CACHE_TTL_MS = 60 * 60 * 1000;
        if (parsedCache && parsedCache.data && ageMs >= 0 && ageMs < SESSION_CACHE_TTL_MS) {
          setLoadingStep('1/3 Loading from Instant Cache...');
          setResult(parsedCache.data);
          setIsCachedResult(true);
          const ageMins = Math.floor(ageMs / 60000);
          const ageHours = Math.floor(ageMins / 60);
          if (ageMins < 1) {
            setCacheAgeText('just now');
          } else if (ageMins < 60) {
            setCacheAgeText(`${ageMins}m ago`);
          } else {
            setCacheAgeText(`${ageHours}h ago`);
          }

          const score = calculateReadinessScore(
            parsedCache.data.fileTreeSummary,
            undefined,
            parsedCache.data.readmeContent,
            parsedCache.data.vulnerabilityCount ?? 0,
            parsedCache.data.licenseSpdx
          );
          setReadinessScore(score);
          setFormattedContent(parsedCache.data.contextMarkdown);
          setActiveTab('truth');
          setStatus('complete');
          setIsLoading(false);
          setLoadingStep('');
          window.clearTimeout(timeout);

          setTimeout(() => {
            auditResultsRef.current?.scrollIntoView({ behavior: 'smooth' });
          }, 100);
          return;
        } else {
          sessionStorage.removeItem(storageKey);
        }
      }
    } catch (cacheErr) {
      console.warn('Cache read notice:', cacheErr);
    }

    try {
      setIsCachedResult(false);
      setCacheAgeText('');
      setLoadingStep('2/3 Fetching GitHub Tree & Manifests...');

      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: urlToFetch }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let errText = `Analysis failed (${res.status})`;
        try {
          const errJson = await res.json();
          if (errJson?.error) errText = errJson.error;
        } catch {}
        throw Object.assign(new Error(errText), { status: res.status });
      }

      const payload = await res.json();
      const repoResult = payload.data;

      if (payload.success && repoResult) {
        setLoadingStep('3/3 High-Fidelity AI Synthesizing Truth...');
        setResult(repoResult);
        const score = calculateReadinessScore(
          repoResult.fileTreeSummary,
          undefined,
          repoResult.readmeContent,
          repoResult.vulnerabilityCount ?? 0,
          repoResult.licenseSpdx
        );
        setReadinessScore(score);
        setFormattedContent(repoResult.contextMarkdown);
        setActiveTab('truth');
        setStatus('complete');

        try {
          sessionStorage.setItem(storageKey, JSON.stringify({ data: repoResult, timestamp: Date.now() }));
        } catch (e) {}

        setTimeout(() => {
          auditResultsRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 200);
      } else {
        throw new Error(payload.error || 'Failed to analyze repository. Please verify URL is public.');
      }
    } catch (cause: any) {
      setStatus('error');
      const isAbort =
        (cause instanceof DOMException && cause.name === 'AbortError') ||
        cause?.name === 'AbortError' ||
        cause?.message?.toLowerCase().includes('aborted') ||
        cause?.message?.toLowerCase().includes('timed out') ||
        cause?.message?.toLowerCase().includes('too long');

      const errMessage = isAbort
        ? 'GitHub took too long to respond. Please try the analysis again.'
        : cause instanceof Error
        ? cause.message
        : 'Analysis failed. Please try again.';

      const statusFromCause =
        cause && typeof cause === 'object' && 'status' in cause && typeof (cause as { status?: unknown }).status === 'number'
          ? (cause as { status: number }).status
          : null;
      setErrorStatus(isAbort ? null : statusFromCause);
      setError(errMessage);
    } finally {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      setIsLoading(false);
      setActiveAbortController(null);
      setLoadingStep('');
    }
  };

  const handleFormatChange = async (format: ExportFormat) => {
    setSelectedFormat(format);
    if (!result) return;
    setIsLoading(true);
    try {
      const res = await switchExportFormatAction(
        `${result.owner}/${result.repo}`,
        result.fileTreeSummary,
        format,
        result.readmeContent
      );
      if (res.success && res.content) {
        setFormattedContent(res.content);
      }
    } catch (err) {
      console.error('Format switch error:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopyCode = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(formattedContent || result?.contextMarkdown || '')
        .then(() => {
          setCopiedCode(true);
          setTimeout(() => setCopiedCode(false), 2000);
        })
        .catch((err) => console.warn('Clipboard write error:', err));
    }
  };

  const handleSaveProject = async () => {
    if (!result) return;
    if (isStaticSample || !user) {
      window.location.href = isStaticSample
        ? '/auth/login?next=/'
        : `/auth/login?save_owner=${encodeURIComponent(result.owner)}&save_repo=${encodeURIComponent(result.repo)}&next=/dashboard`;
      return;
    }
    setSaveError(null);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo_url: result.repoUrl,
          repo_name: `${result.owner}/${result.repo}`,
          status: 'completed',
          analysis_results: result.monetizableOutputs
            ? {
                ...result.monetizableOutputs,
                defaultBranch: result.defaultBranch,
                fileTreeSummary: result.fileTreeSummary,
                commitSha: result.commitSha,
                totalFiles: result.totalFiles,
                skippedFilesCount: result.skippedFilesCount,
                sanitizedSecretsCount: result.sanitizedSecretsCount,
                sanitizedSecretTypes: result.sanitizedSecretTypes,
                licenseSpdx: result.licenseSpdx,
                vulnerabilityCount: result.vulnerabilityCount,
                criticalVulnerabilityCount: result.criticalVulnerabilityCount,
              }
            : undefined,
        }),
      });
      if (res.ok) {
        setIsSaved(true);
        setSaveError(null);
      } else {
        const errData = await res.json().catch(() => ({}));
        setSaveError(errData.error || 'Could not save this project to your workspace.');
      }
    } catch {
      setSaveError('Network error while saving project. Please try again.');
    }
  };

  const handleQuickDemo = (url: string) => {
    setRepoUrl(url);
    handleAnalyze(undefined, url);
  };

  return (
    <section id="hero" ref={sectionRef} className="relative w-full flex flex-col items-center justify-start overflow-hidden bg-black text-white">
      
      {/* Sleek Floating Glassmorphism Navbar */}
      <Navbar />

      {/* Structural Top Navbar Offset Spacer — GUARANTEES full clearance below the fixed navbar */}
      <div className="w-full h-24 sm:h-28 md:h-32 shrink-0 pointer-events-none" />

      {/* FULL-BLEED BACKGROUND VIDEO (Subdued Ambient Atmosphere) */}
      <div className="absolute inset-0 w-full h-full pointer-events-none z-0 overflow-hidden">
        <video
          autoPlay
          muted
          loop
          playsInline
          className="w-full h-full object-cover opacity-20 scale-105"
        >
          <source
            src="https://res.cloudinary.com/bcpfhdgi/video/upload/v1785348415/Pure_adrenaline_translated_into_sound_waves_at_128_BPM_1_pv4jom.mp4"
            type="video/mp4"
          />
        </video>
        <div className="absolute inset-0 bg-gradient-to-b from-black/95 via-black/90 to-[#030303]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_50%_at_50%_0%,rgba(24,24,27,0.6),transparent_70%)]" />
      </div>

      {/* Hero Main Typography Group */}
      <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 flex flex-col items-center text-center z-10 pt-2 pb-6">
        {/* Liquid Glass Tag Pill */}
        <div className="w-full flex justify-center mb-5 px-1">
          <div className="liquid-glass px-3 sm:px-4 py-2 rounded-xl inline-flex flex-col sm:flex-row flex-wrap items-center justify-center gap-1.5 sm:gap-2.5 border border-cyan-500/30 bg-zinc-950/90 shadow-[0_0_20px_rgba(6,182,212,0.15)] text-center max-w-full">
            <span className="bg-gradient-to-r from-cyan-400 to-emerald-400 text-black rounded-md text-[10px] sm:text-[11px] font-extrabold px-2 sm:px-2.5 py-0.5 font-mono shrink-0">
              NEW: MCP PERSISTENT MEMORY
            </span>
            <span className="text-[11px] sm:text-xs font-medium text-zinc-300 flex items-center justify-center gap-1.5 font-mono leading-snug">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400 animate-pulse shrink-0" />
              AI Intelligence Engine &amp; SQLite Memory Layer Active
            </span>
          </div>
        </div>

        {/* Prominent Symmetrical H1 Title */}
        <h1 className="text-3xl md:text-5xl font-semibold tracking-tight text-white leading-[1.15] mb-5 text-center w-full max-w-4xl mx-auto">
          Your Codebase.{' '}
          <span className="font-serif italic font-normal text-cyan-300">
            Unforgettable Context for AI Coding Agents.
          </span>
        </h1>

        {/* Subtitle Statement */}
        <p className="text-sm md:text-base text-zinc-400 font-normal max-w-2xl mx-auto mt-4 leading-relaxed text-center w-full">
          Generate structured <code className="text-zinc-200 bg-zinc-900 px-1.5 py-0.5 rounded border border-zinc-800 text-xs">CLAUDE.md</code>, <code className="text-zinc-200 bg-zinc-900 px-1.5 py-0.5 rounded border border-zinc-800 text-xs">.cursor/rules</code>, and <code className="text-zinc-200 bg-zinc-900 px-1.5 py-0.5 rounded border border-zinc-800 text-xs">AGENTS.md</code> context files from public GitHub repos. AI-powered repository analysis plans are coming soon, while local SQLite memory (<code className="text-cyan-300 bg-cyan-950/60 px-1.5 py-0.5 rounded border border-cyan-800/60 text-xs">.gitcontextgen/memory.db</code>) runs on your machine via local MCP.
        </p>

        {/* PLG Sandbox Input CTA with standardized mt-10 gap */}
        <div className="w-full max-w-xl mx-auto px-4 mt-10 mb-2 flex flex-col items-center justify-center">
          <form onSubmit={handleAnalyze} className="relative w-full max-w-full">
            <div className="bg-zinc-950/90 backdrop-blur-xl rounded-2xl p-2 sm:p-2.5 border border-zinc-800 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-2xl w-full">
              <div className="flex items-center gap-2.5 sm:gap-3 pl-2 sm:pl-3 w-full sm:w-auto flex-1 min-w-0">
                <GithubIcon className="w-5 h-5 text-white/60 shrink-0" />
                <input
                  id="hero-repo-input"
                  type="text"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="Paste GitHub repo URL (e.g. vercel/next.js or owner/repo)..."
                  aria-label="Paste GitHub repository URL"
                  className="w-full bg-transparent text-sm sm:text-base text-white placeholder-white/40 focus:outline-none font-mono min-w-0 min-h-[44px]"
                  disabled={isLoading}
                />
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                <motion.button
                  type="submit"
                  disabled={isLoading}
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  className="w-full sm:w-auto px-5 sm:px-6 py-3 min-h-[44px] rounded-xl bg-white text-black font-bold text-xs sm:text-sm transition-all hover:bg-slate-200 flex items-center justify-center gap-2 shrink-0 disabled:opacity-50 shadow-lg whitespace-nowrap cursor-pointer touch-manipulation"
                >
                  {isLoading ? (
                    <>
                      <Cpu className="w-4 h-4 animate-spin text-black shrink-0" />
                      <span className="animate-pulse">{loadingStep || 'Auditing Repository...'}</span>
                    </>
                  ) : (
                    <>
                      Analyze Repository <ArrowRight className="w-4 h-4 shrink-0" />
                    </>
                  )}
                </motion.button>
              </div>
            </div>
          </form>

          {/* Quick Demo Badges */}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-400 font-mono w-full">
            <span className="text-zinc-500 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0" /> Fast demo repositories:
            </span>
            {[
              { label: '⚡ Cosmic-channeling', url: 'https://github.com/Naveen071110/Cosmic-channeling', badge: 'Next.js SaaS' },
              { label: '🤖 hermes-agent', url: 'https://github.com/NousResearch/hermes-agent', badge: 'AI Agent' },
              { label: '📦 react', url: 'https://github.com/facebook/react', badge: 'Library SDK' },
            ].map((demo) => (
              <button
                key={demo.label}
                type="button"
                onClick={() => handleQuickDemo(demo.url)}
                className="px-3 py-1.5 min-h-[36px] rounded-xl bg-zinc-900/50 hover:bg-zinc-800/80 border border-zinc-800 text-zinc-300 font-medium hover:border-zinc-700 hover:text-white transition-all duration-200 flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer touch-manipulation focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                {demo.label}
                {demo.badge && (
                  <span className="px-1.5 py-0.2 rounded bg-cyan-950 border border-cyan-500/40 text-cyan-300 text-[10px] font-bold">
                    {demo.badge}
                  </span>
                )}
              </button>
            ))}
          </div>

          {!user && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-400 font-mono">
              <span>Previewing static sample output while signed out.</span>
              <Link
                href="/auth/login?next=/"
                className="text-cyan-400 hover:text-cyan-300 underline underline-offset-4 font-semibold"
              >
                Sign in with GitHub
              </Link>
            </div>
          )}

          {/* 4 Core Value Proof Pills */}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 w-full max-w-3xl">
            <div className="px-3 py-1.5 rounded-xl bg-zinc-900/60 border border-zinc-800/80 text-zinc-300 text-xs font-mono flex items-center gap-2 shadow-sm">
              <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Public Repo Scans (Up to 45s)</span>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-cyan-950/40 border border-cyan-500/40 text-cyan-300 text-xs font-mono flex items-center gap-2 shadow-sm">
              <Brain className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="font-semibold">Local SQLite MCP Memory (Free)</span>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-zinc-900/60 border border-zinc-800/80 text-zinc-300 text-xs font-mono flex items-center gap-2 shadow-sm">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>16 Regex Secret-Scrubbing Rules</span>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-zinc-900/60 border border-zinc-800/80 text-zinc-300 text-xs font-mono flex items-center gap-2 shadow-sm">
              <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span>Executive Excel (.xlsx) Exports</span>
            </div>
          </div>
        </div>

        {error && (() => {
          const display = classifyHeroAnalysisError(error, errorStatus);

          return (
            <div className="mt-4 max-w-2xl w-full mx-auto p-4 sm:p-5 rounded-2xl bg-zinc-950/95 border border-red-500/40 text-white text-xs sm:text-sm flex flex-col gap-3 text-left backdrop-blur-xl shadow-2xl animate-in fade-in duration-200">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center shrink-0 text-red-400 mt-0.5">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-white text-sm">
                      {display.title}
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-red-950 border border-red-800 text-red-400 font-semibold">
                      {display.badge}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300 leading-relaxed">
                    {display.message}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 justify-end pt-2 border-t border-zinc-800/80 flex-wrap">
                {display.showSignIn ? (
                  <Link
                    href="/auth/login?next=/"
                    className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-zinc-200 text-black font-mono text-xs font-bold transition flex items-center gap-1.5 shadow-md"
                  >
                    <GithubIcon className="w-3.5 h-3.5" />
                    <span>Sign in with GitHub</span>
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleAnalyze(undefined, repoUrl)}
                    className="px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-mono text-xs font-bold transition flex items-center gap-1.5 shadow-md cursor-pointer active:scale-95 focus-visible:ring-2 focus-visible:ring-red-400"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retry Analysis</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setErrorStatus(null);
                    setStatus('idle');
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 font-mono text-xs transition cursor-pointer focus-visible:ring-2 focus-visible:ring-zinc-400"
                >
                  Dismiss
                </button>
              </div>
            </div>
          );
        })()}

        {/* Cancel control while loading */}
        {isLoading && (
          <div className="mt-2 text-center">
            <button
              type="button"
              onClick={handleCancelAnalysis}
              className="text-xs text-zinc-400 hover:text-white underline font-mono cursor-pointer transition"
            >
              Cancel analysis
            </button>
          </div>
        )}

        {/* Animated "hub ➔ contextgen" Viral Redirection Browser Container - Positioned above-the-fold */}
        {!result && (
          <div className="w-full my-8 z-10 px-2 sm:px-4 min-w-0 max-w-full overflow-hidden">
            <BrowserRedirectLoop />
          </div>
        )}

        {/* Professional Monochrome Integration Trust Badges */}
        <div className="mt-8 pt-6 border-t border-zinc-900 flex flex-col items-center gap-3.5 w-full max-w-4xl">
          <span className="text-[11px] font-mono uppercase tracking-widest text-zinc-500">
            Engineered for Modern Enterprise AI Developer Ecosystems
          </span>
          <div className="flex flex-wrap items-center justify-center gap-6 sm:gap-8 text-zinc-400">
            <div className="flex items-center gap-2 hover:text-white transition">
              <WordPressStudioIcon className="w-4 h-4 text-zinc-400" />
              <span className="text-xs font-mono">WordPress</span>
            </div>
            <div className="flex items-center gap-2 hover:text-white transition">
              <ClaudeCodeIcon className="w-4 h-4 text-zinc-400" />
              <span className="text-xs font-mono">Claude Code</span>
            </div>
            <div className="flex items-center gap-2 hover:text-white transition">
              <CursorIcon className="w-4 h-4 text-zinc-400" />
              <span className="text-xs font-mono">Cursor</span>
            </div>
            <div className="flex items-center gap-2 hover:text-white transition">
              <WindsurfIcon className="w-4 h-4 text-zinc-400" />
              <span className="text-xs font-mono">Windsurf</span>
            </div>
            <div className="flex items-center gap-2 hover:text-white transition">
              <ReplitIcon className="w-4 h-4 text-zinc-400" />
              <span className="text-xs font-mono">Replit</span>
            </div>
            <div className="flex items-center gap-2 hover:text-white transition">
              <LovableIcon className="w-4 h-4 text-zinc-400" />
              <span className="text-xs font-mono">Lovable</span>
            </div>
            <div className="flex items-center gap-2 hover:text-white transition">
              <BoltIcon className="w-4 h-4 text-zinc-400" />
              <span className="text-xs font-mono">Bolt.new</span>
            </div>
          </div>
        </div>

        {/* $299 Done-For-You (DFY) Integration Service Preview (Coming Soon) */}
        <div className="mt-6 w-full max-w-2xl px-4 py-3 rounded-xl bg-zinc-950/50 hover:bg-zinc-900/40 border border-zinc-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-left transition shadow-lg">
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-lg bg-zinc-900 border border-zinc-700/60 flex items-center justify-center text-zinc-300 shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            </div>
            <div>
              <p className="text-xs text-zinc-200 font-medium">
                Need guided team onboarding after beta?
              </p>
              <p className="text-[11px] text-zinc-400 font-mono">
                Planned <span className="text-zinc-200 font-bold">$299 Done-For-You Onboarding Pack</span> — billing opens post-MVP.
              </p>
            </div>
          </div>
          <Link
            href="/pricing#dfy-setup"
            className="px-3.5 py-1.5 min-h-[36px] flex items-center rounded-lg bg-zinc-800 text-zinc-200 border border-zinc-700 text-xs font-bold font-mono hover:bg-zinc-700 transition whitespace-nowrap shrink-0 cursor-pointer touch-manipulation"
          >
            View Roadmap →
          </Link>
        </div>
      </div>

      {/* DEDICATED PREMIUM AGENCY AUDIT SUITE WORKSPACE */}
      <div
        id="workspace-results"
        ref={auditResultsRef}
        data-workspace-active={result ? 'true' : undefined}
        className="relative z-20 w-full max-w-7xl mx-auto px-4 sm:px-6 py-12 scroll-mt-24"
      >
        {isLoading && <LoadingSkeleton />}

        {result && isStaticSample && (
          <div
            role="note"
            className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 p-4 rounded-2xl bg-cyan-950/40 border border-cyan-500/40 text-xs text-cyan-100 shadow-lg"
          >
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2 flex-wrap font-mono">
                <span className="px-2 py-0.5 rounded bg-cyan-900/70 border border-cyan-500/40 text-cyan-200 font-bold uppercase text-[10px]">
                  Static Sample Preview
                </span>
                <span className="font-semibold text-white">Not a live repository analysis</span>
              </div>
              <p className="text-zinc-300 leading-relaxed">
                This curated sample illustrates GitContextGen output formatting without calling backend analysis APIs. No repository fetch, license check, vulnerability scan, secret scan, or readiness score was computed.
              </p>
            </div>
            <Link
              href="/auth/login?next=/"
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-200 text-black font-mono text-xs font-bold transition whitespace-nowrap shrink-0 flex items-center gap-1.5 self-start sm:self-auto"
            >
              <GithubIcon className="w-3.5 h-3.5" />
              <span>Sign in with GitHub</span>
            </Link>
          </div>
        )}

        {result && isCachedResult && (
          <div className="w-full flex items-center justify-between mb-4 px-1 flex-wrap gap-2 text-xs">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-zinc-900/90 border border-zinc-800 text-zinc-300 font-mono shadow-sm">
              <span className="w-2 h-2 rounded-full bg-[#3fb950] shrink-0" />
              <span>Loaded from instant cache (analyzed {cacheAgeText || 'recently'})</span>
            </div>
            <button
              type="button"
              onClick={() => {
                const storageKey = `gitcontextgen_cache_${result.repoUrl.trim().toLowerCase()}`;
                try {
                  sessionStorage.removeItem(storageKey);
                  localStorage.removeItem(storageKey);
                } catch (e) {}
                setIsCachedResult(false);
                handleAnalyze(undefined, result.repoUrl);
              }}
              className="text-xs text-cyan-400 hover:text-cyan-300 hover:underline font-mono cursor-pointer flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900/50 border border-zinc-800/80 transition focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Force re-sync from GitHub</span>
            </button>
          </div>
        )}

        {result && !isStaticSample && readinessScore && (
          <AgentReadinessScore
            score={readinessScore}
            repoName={result.repo}
            radarChartUrl={result.radarChartUrl}
            licenseSpdx={result.licenseSpdx}
            vulnerabilityCount={result.vulnerabilityCount}
          />
        )}

        {saveError && result && (
          <div
            role="alert"
            className="w-full mb-4 p-4 rounded-2xl bg-amber-950/60 border border-amber-500/40 text-amber-100 text-xs sm:text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg"
          >
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-white">Could Not Save Project</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-amber-900/70 border border-amber-500/40 text-amber-300 font-semibold">
                  Save Error
                </span>
              </div>
              <p className="text-xs text-amber-200/90 leading-relaxed">{saveError}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSaveProject}
                className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-mono text-xs font-bold transition cursor-pointer"
              >
                Retry Save
              </button>
              <button
                type="button"
                onClick={() => setSaveError(null)}
                className="px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 font-mono text-xs transition cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {result && (
          <RepoWorkspaceView
            result={result}
            previousResult={previousResult}
            isGuest={!user}
            isStaticSample={isStaticSample}
            isSaved={isSaved}
            onSave={handleSaveProject}
            onReSync={() => {
              const storageKey = `gitcontextgen_cache_${result.repoUrl.trim().toLowerCase()}`;
              try {
                sessionStorage.removeItem(storageKey);
                localStorage.removeItem(storageKey);
              } catch (e) {}
              setPreviousResult(result);
              handleAnalyze(undefined, result.repoUrl);
            }}
            isReAnalyzing={isLoading}
          />
        )}
      </div>

      {/* Workspace Preview Frame - Stable and centered */}
      <div className="w-full flex justify-center z-10 px-4 sm:px-6 my-8 min-w-0">
        <div className="relative max-w-4xl w-full min-w-0">
          <div className="rounded-2xl overflow-hidden bg-zinc-950/90 border border-zinc-800 shadow-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mx-auto w-full min-w-0">
            <div className="flex items-center gap-2.5 min-w-0 flex-1 w-full sm:w-auto overflow-hidden">
              <div className="w-3 h-3 rounded-full bg-red-500/80 shrink-0"></div>
              <div className="w-3 h-3 rounded-full bg-amber-500/80 shrink-0"></div>
              <div className="w-3 h-3 rounded-full bg-emerald-500/80 shrink-0"></div>
              <span className="text-xs text-zinc-300 ml-2 font-mono truncate min-w-0 flex-1">
                GitContextGen — High-Fidelity Context Engine for Multi-Repo Agencies
              </span>
            </div>
            <span className="text-xs font-mono text-cyan-400 bg-cyan-950/40 border border-cyan-500/30 px-3 py-1 rounded-full whitespace-nowrap shrink-0 self-start sm:self-auto">
              Billable Efficiency Engine Active
            </span>
          </div>
        </div>
      </div>

      {/* Bottom Gradient Fade */}
      <div
        className="h-24 w-full pointer-events-none z-30 relative"
        style={{
          background: 'linear-gradient(to top, black, transparent)',
        }}
      />
    </section>
  );
}
