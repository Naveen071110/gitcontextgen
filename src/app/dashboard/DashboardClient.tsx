'use client';


import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Navbar from '@/components/Navbar';
import { createClient } from '@/lib/supabase/client';
import {
  createAndAnalyzeProjectAction,
  getUserProjectsAction,
  deleteProjectAction,
  listMcpTokensAction,
  createMcpTokenAction,
  revokeMcpTokenAction,
} from '@/lib/actions';
import { GithubIcon } from '@/components/icons/Github';
import { Project, McpAccessToken } from '@/lib/types';
import { APP_ORIGIN } from '@/lib/config';
import {
  Plus,
  FolderGit2,
  ArrowRight,
  LogOut,
  Trash2,
  Loader2,
  Search,
  User as UserIcon,
  BookOpen,
  Unlock,
  AlertCircle,
  CheckCircle2,
  Check,
  X,
  KeyRound,
  Copy,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

function sanitizeProjectForStorage(project: Project): Project {
  const { webhook_secret: _omitSecret, ...safeProject } = project;
  return safeProject;
}

const SAFE_SAVE_OWNER_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const SAFE_SAVE_REPO_REGEX = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

type AllowedSaveStatus =
  | 'confirm_save'
  | 'invalid_repo'
  | 'saved'
  | 'already_saved'
  | 'limit_reached'
  | 'service_unavailable'
  | 'save_failed';

const ALLOWED_SAVE_STATUS_SET = new Set<AllowedSaveStatus>([
  'confirm_save',
  'invalid_repo',
  'saved',
  'already_saved',
  'limit_reached',
  'service_unavailable',
  'save_failed',
]);

const STATIC_SAVE_STATUS_NOTICES: Record<Exclude<AllowedSaveStatus, 'confirm_save'>, { tone: 'error' | 'info' | 'success'; message: string }> = {
  invalid_repo: {
    tone: 'error',
    message: 'The repository save link was invalid or incomplete. Paste a valid GitHub repository URL below to save it.',
  },
  saved: {
    tone: 'success',
    message: 'Repository workspace saved.',
  },
  already_saved: {
    tone: 'info',
    message: 'This repository is already saved in your dashboard.',
  },
  limit_reached: {
    tone: 'error',
    message: 'Repository limit reached for your current plan. Remove an existing workspace to add another.',
  },
  service_unavailable: {
    tone: 'error',
    message: 'Database service is temporarily unavailable. Your repository was not saved; please retry shortly.',
  },
  save_failed: {
    tone: 'error',
    message: 'Could not save the repository workspace. Please retry below.',
  },
};

function sanitizeSaveRepoPair(ownerRaw: string | null, repoRaw: string | null): { owner: string; repo: string } | null {
  const owner = ownerRaw?.trim() || '';
  const repo = repoRaw?.trim() || '';
  if (!SAFE_SAVE_OWNER_REGEX.test(owner) || !SAFE_SAVE_REPO_REGEX.test(repo)) {
    return null;
  }
  return { owner, repo };
}

function hasUsableSnapshot(project: Project): boolean {
  const ar = project.analysis_results;
  if (!ar || typeof ar !== 'object') return false;
  const hasClaude = typeof ar.onboarding?.claudeMd === 'string' && ar.onboarding.claudeMd.trim().length > 0;
  const hasAgents = typeof ar.onboarding?.agentsMd === 'string' && ar.onboarding.agentsMd.trim().length > 0;
  return hasClaude || hasAgents;
}

function saveStoredProjects(userId: string, projects: Project[]): void {
  if (typeof window === 'undefined') return;
  try {
    const safeProjects = projects.map(sanitizeProjectForStorage);
    localStorage.setItem(`gitcontextgen_projects_${userId}`, JSON.stringify(safeProjects));
  } catch (err) {
    console.warn('Failed to save to localStorage:', err);
  }
}

export default function DashboardPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [newRepoUrl, setNewRepoUrl] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [isConfirmingSave, setIsConfirmingSave] = useState(false);
  const [pendingSaveRepo, setPendingSaveRepo] = useState<{ owner: string; repo: string } | null>(null);
  const [saveNotice, setSaveNotice] = useState<{ tone: 'error' | 'info' | 'success'; message: string } | null>(null);
  const [projectsLoadFailed, setProjectsLoadFailed] = useState(false);
  const [loadingStep, setLoadingStep] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<string | null>(null);
  const [successToast, setSuccessToast] = useState<string | null>(null);
  const [user, setUser] = useState<any>(null);
  const [isLoadingProjects, setIsLoadingProjects] = useState(true);
  const [showMcpPanel, setShowMcpPanel] = useState(false);
  const [mcpTokens, setMcpTokens] = useState<McpAccessToken[]>([]);
  const [newTokenLabel, setNewTokenLabel] = useState('');
  const [isCreatingToken, setIsCreatingToken] = useState(false);
  const [newlyCreatedRawToken, setNewlyCreatedRawToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const createInFlightRef = useRef(false);
  const confirmSaveInFlightRef = useRef(false);

  const safeCopy = (text: string, key: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      setMcpError('Clipboard access is unavailable in this browser context. Please copy manually.');
      return;
    }
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedKey(key);
        setTimeout(() => setCopiedKey(null), 2000);
      })
      .catch(() => {
        setMcpError('Could not write to clipboard. Please select and copy manually.');
      });
  };

  const loadProjects = useCallback(async (userId: string) => {
    setIsLoadingProjects(true);
    setProjectsLoadFailed(false);
    try {
      const res = await getUserProjectsAction();
      if (res.success && Array.isArray(res.data)) {
        const serverProjects = res.data as Project[];
        setProjects(serverProjects);
        saveStoredProjects(userId, serverProjects);
        setError(null);
        setDiagnostic(null);
      } else {
        const errText = res.error || 'Could not load saved repositories from the server.';
        if (errText.toLowerCase().includes('unauthorized')) {
          setProjects([]);
          router.push('/auth/login?next=/dashboard&error=session+expired');
          return;
        }
        // Never display stale localStorage items as authoritative on server failure
        setProjects([]);
        setProjectsLoadFailed(true);
        setError(errText);
      }
    } catch {
      setProjects([]);
      setProjectsLoadFailed(true);
      setError('Could not load saved repositories from the server. Please retry.');
    } finally {
      setIsLoadingProjects(false);
    }
  }, [router]);

  useEffect(() => {
    let pendingAuthQuery = '';
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const rawStatus = params.get('save_status')?.trim() || '';
      if (ALLOWED_SAVE_STATUS_SET.has(rawStatus as AllowedSaveStatus)) {
        const status = rawStatus as AllowedSaveStatus;
        if (status === 'confirm_save') {
          const validPair = sanitizeSaveRepoPair(params.get('save_owner'), params.get('save_repo'));
          if (validPair) {
            setPendingSaveRepo(validPair);
            setSaveNotice(null);
            pendingAuthQuery = `&save_owner=${encodeURIComponent(validPair.owner)}&save_repo=${encodeURIComponent(validPair.repo)}`;
          } else {
            setPendingSaveRepo(null);
            setSaveNotice(STATIC_SAVE_STATUS_NOTICES.invalid_repo);
          }
        } else {
          setPendingSaveRepo(null);
          setSaveNotice(STATIC_SAVE_STATUS_NOTICES[status]);
        }
      }
    }

    const init = async () => {
      try {
        const supabase = createClient();
        const { data } = await supabase.auth.getUser();
        if (!data?.user) {
          router.push(`/auth/login?next=/dashboard${pendingAuthQuery}&error=Please+sign+in+to+access+your+dashboard`);
          return;
        }
        setUser(data.user);

        await loadProjects(data.user.id);

        const tokenRes = await listMcpTokensAction();
        if (tokenRes.success && tokenRes.data) {
          setMcpTokens(tokenRes.data);
        } else if (!tokenRes.success) {
          setMcpError(tokenRes.error || 'Could not load MCP access tokens.');
        }
      } catch (e) {
        console.warn('Auth check error:', e);
        router.push(`/auth/login?next=/dashboard${pendingAuthQuery}`);
      }
    };
    init();
  }, [router, loadProjects]);

  const handleDismissPendingSave = () => {
    if (confirmSaveInFlightRef.current) return;
    setPendingSaveRepo(null);
    setSaveNotice(null);
    router.replace('/dashboard');
  };

  const handleConfirmPendingSave = async () => {
    if (!pendingSaveRepo || confirmSaveInFlightRef.current || createInFlightRef.current) return;
    confirmSaveInFlightRef.current = true;
    setIsConfirmingSave(true);
    setError(null);
    setDiagnostic(null);
    setSuccessToast(null);
    setSaveNotice(null);
    setLoadingStep(`Checking cache and saving ${pendingSaveRepo.owner}/${pendingSaveRepo.repo}...`);

    try {
      const res = await createAndAnalyzeProjectAction({
        repoUrl: `https://github.com/${pendingSaveRepo.owner}/${pendingSaveRepo.repo}`,
      });

      if (res.success && res.project?.id) {
        const savedProject = res.project;
        setProjects((prev) => {
          const updated = [savedProject, ...prev.filter((p) => p.id !== savedProject.id)];
          if (user?.id) {
            saveStoredProjects(user.id, updated);
          }
          return updated;
        });
        setPendingSaveRepo(null);
        setSuccessToast(
          res.deduplicated
            ? `${savedProject.repo_name || `${pendingSaveRepo.owner}/${pendingSaveRepo.repo}`} is already in your dashboard. Opening workspace...`
            : `Successfully saved ${savedProject.repo_name || `${pendingSaveRepo.owner}/${pendingSaveRepo.repo}`}!`
        );
        router.replace(`/dashboard/${savedProject.id}`);
      } else {
        setError(res.error || 'Failed to save repository workspace.');
        setDiagnostic(res.diagnostic || 'Your repository was not saved. You can retry above or paste a URL below.');
      }
    } catch (err: any) {
      setError(err?.message || 'Error saving repository workspace.');
      setDiagnostic('An unexpected network error occurred while saving this repository. Please retry.');
    } finally {
      confirmSaveInFlightRef.current = false;
      setIsConfirmingSave(false);
      setLoadingStep('');
    }
  };

  const handleSignOut = async () => {
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
      if (typeof window !== 'undefined') {
        try {
          Object.keys(window.localStorage)
            .filter((k) => k.startsWith('gitcontextgen_') || k.startsWith('repopulse_'))
            .forEach((k) => window.localStorage.removeItem(k));
          Object.keys(window.sessionStorage)
            .filter((k) => k.startsWith('gitcontextgen_') || k.startsWith('repopulse_'))
            .forEach((k) => window.sessionStorage.removeItem(k));
        } catch {}
      }
      setProjects([]);
      setMcpTokens([]);
      setNewlyCreatedRawToken(null);
      setUser(null);
      router.push('/auth/login');
    } catch (e) {
      console.error(e);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRepoUrl.trim() || createInFlightRef.current || confirmSaveInFlightRef.current) return;

    createInFlightRef.current = true;
    setIsCreating(true);
    setError(null);
    setDiagnostic(null);
    setSuccessToast(null);
    setLoadingStep('Checking cache & analyzing codebase architecture...');

    try {
      const res = await createAndAnalyzeProjectAction({
        repoUrl: newRepoUrl.trim(),
      });

      if (res.success && res.project?.id) {
        const savedProject = res.project;

        // Immediate local & persistent state update only after confirmed server success
        setProjects(prev => {
          const updated = [savedProject, ...prev.filter(p => p.id !== savedProject.id)];
          if (user?.id) {
            saveStoredProjects(user.id, updated);
          }
          return updated;
        });

        setSuccessToast(
          res.deduplicated
            ? `${savedProject.repo_name || 'Repository'} is already in your dashboard. Opening workspace...`
            : `Successfully analyzed and added ${savedProject.repo_name || 'repository'}!`
        );
        setNewRepoUrl('');

        router.push(`/dashboard/${savedProject.id}`);
      } else {
        setError(res.error || 'Failed to analyze repository.');
        setDiagnostic(res.diagnostic || 'Please verify that the repository URL is correct and publicly accessible.');
      }
    } catch (err: any) {
      console.error('Error creating repository workspace:', err);
      setError(err?.message || 'Error creating repository workspace.');
      setDiagnostic('An unexpected network error occurred while connecting to GitHub. Please try again.');
    } finally {
      createInFlightRef.current = false;
      setIsCreating(false);
      setLoadingStep('');
    }
  };

  const handleDeleteProject = async (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    setConfirmDeleteId(null);
    try {
      const res = await deleteProjectAction(id);
      if (res.success) {
        setProjects(prev => {
          const updated = prev.filter(p => p.id !== id);
          if (user?.id) {
            saveStoredProjects(user.id, updated);
          }
          return updated;
        });
      } else {
        setError(res.error || 'Failed to delete workspace.');
      }
    } catch {
      setError('Failed to delete workspace. Please retry.');
    }
  };

  const filteredProjects = projects.filter(p => {
    const q = searchQuery.toLowerCase();
    return (
      p.slug.toLowerCase().includes(q) ||
      p.repo_url.toLowerCase().includes(q) ||
      (p.repo_name || '').toLowerCase().includes(q)
    );
  });

  const extractRepoName = (url: string) => {
    return url.replace('https://github.com/', '').replace('.git', '');
  };

  const timeAgo = (dateStr?: string) => {
    if (!dateStr) return '';
    const parsed = new Date(dateStr).getTime();
    if (!Number.isFinite(parsed)) return '';
    const diff = Math.max(0, Date.now() - parsed);
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  };

  return (
    <div className="min-h-screen bg-[#0d1117] text-[#c9d1d9] flex flex-col font-sans">
      <Navbar />
      <div className="w-full h-20 sm:h-24 shrink-0 pointer-events-none" />

      <main className="flex-1 max-w-5xl mx-auto px-4 sm:px-6 w-full pt-6 pb-16">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-6 border-b border-[#30363d]">
          <div className="flex items-center gap-3 min-w-0">
            <BookOpen className="w-5 h-5 text-[#8b949e]" />
            <h1 className="text-xl font-semibold text-[#f0f6fc]">
              Your Repositories
            </h1>
            <span className="px-2 py-0.5 rounded-full text-xs font-mono bg-[#21262d] border border-[#30363d] text-[#8b949e]">
              {projects.length}
            </span>
          </div>

          <div className="flex items-center gap-3 text-xs">
            {user && (
              <>
                <div className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-[#21262d] border border-[#30363d] text-[#c9d1d9]">
                  {user.user_metadata?.avatar_url ? (
                    <img src={user.user_metadata.avatar_url} alt="" className="w-5 h-5 rounded-full" />
                  ) : (
                    <UserIcon className="w-4 h-4 text-[#8b949e]" />
                  )}
                  <span className="font-medium max-w-[140px] truncate">{user.user_metadata?.full_name || user.email?.split('@')[0]}</span>
                </div>
                <button
                  onClick={handleSignOut}
                  className="px-3 py-1.5 rounded-md bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-[#c9d1d9] transition flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5 text-[#f85149]" /> Sign Out
                </button>
              </>
            )}
          </div>
        </div>

        {/* Explicit Guest-Save Confirmation Banner (never auto-saved on mount) */}
        {pendingSaveRepo && (
          <div
            role="region"
            aria-label="Confirm repository save"
            className="mt-5 p-4 rounded-md bg-[#161b22] border border-[#1f6feb80] shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#f0f6fc]">
                Confirm saving <span className="font-mono text-[#58a6ff]">{pendingSaveRepo.owner}/{pendingSaveRepo.repo}</span>
              </h2>
              <p className="text-xs text-[#8b949e] mt-1 leading-relaxed">
                GitHub sign-in succeeded. No repository has been saved yet — click below to reuse a cached snapshot if available or run analysis and save it to your dashboard.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleConfirmPendingSave}
                disabled={isConfirmingSave || isCreating}
                className="px-4 py-2 rounded-md bg-[#238636] hover:bg-[#2ea043] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isConfirmingSave ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>{isConfirmingSave ? 'Saving...' : `Save ${pendingSaveRepo.owner}/${pendingSaveRepo.repo}`}</span>
              </button>
              <button
                type="button"
                onClick={handleDismissPendingSave}
                disabled={isConfirmingSave}
                className="px-3 py-2 rounded-md bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-xs text-[#c9d1d9] cursor-pointer transition disabled:opacity-50"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Allowlisted Callback Status Notice */}
        {saveNotice && (
          <div
            role={saveNotice.tone === 'error' ? 'alert' : 'status'}
            className={`mt-5 px-4 py-3 rounded-md border text-xs flex items-center justify-between gap-3 ${
              saveNotice.tone === 'error'
                ? 'bg-[#da36331a] border-[#f8514960] text-[#f85149]'
                : saveNotice.tone === 'success'
                  ? 'bg-[#2386361a] border-[#23863660] text-[#3fb950]'
                  : 'bg-[#388bfd1a] border-[#1f6feb60] text-[#58a6ff]'
            }`}
          >
            <span>{saveNotice.message}</span>
            <button
              type="button"
              onClick={() => {
                setSaveNotice(null);
                router.replace('/dashboard');
              }}
              className="text-current opacity-80 hover:opacity-100 underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Search + New Repo */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 py-5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#8b949e] absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Find a repository..."
              className="w-full bg-[#0d1117] border border-[#30363d] rounded-md text-sm text-[#c9d1d9] pl-9 pr-3 py-2 placeholder:text-[#484f58] focus:outline-none focus:border-[#58a6ff] focus:ring-1 focus:ring-[#58a6ff] transition"
            />
          </div>

          <form onSubmit={handleCreateProject} className="flex items-center gap-2">
            <input
              type="text"
              value={newRepoUrl}
              onChange={(e) => setNewRepoUrl(e.target.value)}
              placeholder="https://github.com/owner/repo"
              disabled={isCreating}
              className="w-full sm:w-72 bg-[#0d1117] border border-[#30363d] rounded-md text-sm font-mono text-[#c9d1d9] px-3 py-2 placeholder:text-[#484f58] focus:outline-none focus:border-[#58a6ff] focus:ring-1 focus:ring-[#58a6ff] transition disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={isCreating || isConfirmingSave || !newRepoUrl}
              className="px-4 py-2 rounded-md bg-[#238636] hover:bg-[#2ea043] text-white text-sm font-medium flex items-center gap-1.5 shrink-0 cursor-pointer transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isCreating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              New
            </button>
          </form>
        </div>

        {/* Loading / Diagnostic Error / Success Banners */}
        {loadingStep && (
          <div className="mb-5 px-4 py-3 rounded-md bg-[#161b22] border border-[#58a6ff40] text-sm text-[#58a6ff] font-mono flex items-center gap-3 shadow-md animate-pulse">
            <Loader2 className="w-4 h-4 animate-spin text-[#58a6ff] shrink-0" />
            <span>{loadingStep}</span>
          </div>
        )}

        {successToast && (
          <div className="mb-5 p-4 rounded-md bg-[#161b22] border border-[#23863660] text-sm text-[#3fb950] flex items-center justify-between gap-3 shadow-md">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-[#3fb950] shrink-0" />
              <span className="font-medium text-[#f0f6fc]">{successToast}</span>
            </div>
            <button
              onClick={() => setSuccessToast(null)}
              className="text-[#8b949e] hover:text-[#c9d1d9] p-1 rounded transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {error && (
          <div className="mb-5 p-4 rounded-md bg-[#161b22] border border-[#f8514960] shadow-lg flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-[#f85149] mt-0.5 shrink-0" />
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-[#da363325] text-[#f85149] border border-[#da363350]">
                    Repository Error
                  </span>
                  <h4 className="text-sm font-semibold text-[#f0f6fc]">{error}</h4>
                </div>
                {diagnostic && (
                  <p className="text-xs text-[#8b949e] mt-2 leading-relaxed max-w-2xl">
                    {diagnostic}
                  </p>
                )}
              </div>
            </div>
            <button
              onClick={() => { setError(null); setDiagnostic(null); }}
              className="text-[#8b949e] hover:text-[#c9d1d9] p-1 rounded transition cursor-pointer shrink-0"
              title="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Repository List */}
        <div className="border border-[#30363d] rounded-lg overflow-hidden bg-[#0d1117]">
          {/* List Header */}
          <div className="px-4 py-3 bg-[#161b22] border-b border-[#30363d] flex items-center justify-between">
            <span className="text-sm font-semibold text-[#f0f6fc]">
              {filteredProjects.length} {filteredProjects.length === 1 ? 'repository' : 'repositories'}
            </span>
          </div>

          {/* List Body */}
          {isLoadingProjects ? (
            <div className="px-4 py-12 text-center">
              <Loader2 className="w-6 h-6 animate-spin text-[#8b949e] mx-auto mb-3" />
              <p className="text-sm text-[#8b949e]">Loading repositories...</p>
            </div>
          ) : projectsLoadFailed ? (
            <div className="px-4 py-12 text-center space-y-3">
              <AlertCircle className="w-9 h-9 text-[#d29922] mx-auto" />
              <h4 className="text-base font-semibold text-[#c9d1d9]">Unable to load repositories</h4>
              <p className="text-xs text-[#8b949e] max-w-md mx-auto">
                Cached browser entries are hidden because the server could not verify your saved workspaces.
              </p>
              {user?.id && (
                <button
                  type="button"
                  onClick={() => loadProjects(user.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#238636] hover:bg-[#2ea043] text-xs font-medium text-white cursor-pointer transition"
                >
                  Retry
                </button>
              )}
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <FolderGit2 className="w-10 h-10 text-[#30363d] mx-auto mb-3" />
              <h4 className="text-base font-semibold text-[#c9d1d9] mb-1">No repositories yet</h4>
              <p className="text-sm text-[#8b949e] max-w-md mx-auto">
                Paste a GitHub repository URL above and click <strong>New</strong> to analyze and add your first repo.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#21262d]">
              {filteredProjects.map((project) => (
                <li key={project.id} className="group">
                  <Link
                    href={`/dashboard/${project.id}`}
                    className="flex items-center justify-between gap-4 px-4 py-4 hover:bg-[#161b22] transition"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <FolderGit2 className="w-4 h-4 text-[#8b949e] mt-1 shrink-0" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-[#58a6ff] hover:underline truncate">
                            {project.repo_name || extractRepoName(project.repo_url) || project.slug}
                          </span>
                          {project.status === 'completed' && hasUsableSnapshot(project) ? (
                            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono border border-[#238636] bg-[#2386361a] text-[#3fb950] flex items-center gap-1 shrink-0">
                              <Check className="w-2.5 h-2.5" /> Ready
                            </span>
                          ) : project.status === 'failed' ? (
                            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono border border-[#f8514940] bg-[#da36331a] text-[#f85149] flex items-center gap-1 shrink-0">
                              <AlertCircle className="w-2.5 h-2.5" /> Failed
                            </span>
                          ) : (
                            <span
                              className="px-1.5 py-0.5 rounded-full text-[10px] font-mono border border-[#d2992260] bg-[#d299221a] text-[#d29922] flex items-center gap-1 shrink-0"
                              title="No completed snapshot is saved and no background job is running."
                            >
                              <AlertCircle className="w-2.5 h-2.5" /> Incomplete
                            </span>
                          )}
                          {project.analysis_results?.framework && (
                            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono border border-[#30363d] bg-[#21262d] text-[#8b949e] shrink-0">
                              {project.analysis_results.framework}
                            </span>
                          )}
                          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono border border-[#30363d] bg-[#21262d] text-[#8b949e] flex items-center gap-0.5 shrink-0">
                            <Unlock className="w-2.5 h-2.5 text-[#3fb950]" /> Public
                          </span>
                        </div>
                        <p className="text-xs text-[#8b949e] mt-0.5 truncate">
                          {project.repo_url}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-[11px] text-[#8b949e] font-mono hidden sm:block">
                        {timeAgo(project.created_at)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteProject(project.id, e)}
                        title={confirmDeleteId === project.id ? 'Click again to confirm deletion' : 'Remove repository'}
                        aria-label={confirmDeleteId === project.id ? `Confirm delete ${project.repo_name || project.slug}` : `Delete ${project.repo_name || project.slug}`}
                        className={`p-1.5 rounded-md transition cursor-pointer ${
                          confirmDeleteId === project.id
                            ? 'bg-[#da3633] text-white opacity-100 px-2 text-[11px] font-medium'
                            : 'text-[#8b949e] hover:text-[#f85149] hover:bg-[#1c1214] opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100'
                        }`}
                      >
                        {confirmDeleteId === project.id ? 'Confirm' : <Trash2 className="w-3.5 h-3.5" />}
                      </button>
                      <ArrowRight className="w-4 h-4 text-[#30363d] group-hover:text-[#8b949e] transition" />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Remote MCP Second Brain Access Bar */}
        <div className="mt-6 bg-[#161b22] border border-[#30363d] rounded-lg overflow-hidden shadow-sm">
          <button
            type="button"
            onClick={() => setShowMcpPanel((prev) => !prev)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#1c2128] transition cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-4 h-4 text-[#58a6ff]" />
              <span className="text-xs font-semibold text-[#f0f6fc]">
                Remote MCP Endpoint &amp; Access Tokens
              </span>
              <span className="text-[11px] text-[#8b949e] hidden sm:inline">
                Connect Claude Desktop, Cursor, or ChatGPT MCP to your saved repos &amp; memories
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-[#8b949e]">
                {mcpTokens.length}/5 tokens
              </span>
              {showMcpPanel ? (
                <ChevronUp className="w-4 h-4 text-[#8b949e]" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#8b949e]" />
              )}
            </div>
          </button>

          {showMcpPanel && (
            <div className="px-4 py-4 border-t border-[#30363d] bg-[#0d1117]/60 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#0d1117] border border-[#30363d] rounded-md px-3 py-2">
                <div className="text-xs text-[#8b949e] font-mono truncate">
                  <span className="text-[#c9d1d9] font-semibold mr-2">Endpoint:</span>
                  {APP_ORIGIN}/api/mcp
                </div>
                <button
                  type="button"
                  onClick={() => safeCopy(`${APP_ORIGIN}/api/mcp`, 'endpoint')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#30363d] bg-[#21262d] hover:bg-[#30363d] text-[11px] text-[#c9d1d9] shrink-0 cursor-pointer transition"
                >
                  {copiedKey === 'endpoint' ? <Check className="w-3 h-3 text-[#3fb950]" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'endpoint' ? 'Copied' : 'Copy URL'}
                </button>
              </div>

              {mcpError && (
                <div className="text-xs text-[#f85149] bg-[#da363315] border border-[#f8514940] rounded px-3 py-2">
                  {mcpError}
                </div>
              )}

              {newlyCreatedRawToken && (
                <div className="p-3 rounded-md bg-[#23863615] border border-[#23863660] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#3fb950]">
                      Copy this token now — it won&apos;t be shown again
                    </span>
                    <button
                      type="button"
                      onClick={() => setNewlyCreatedRawToken(null)}
                      className="text-[#8b949e] hover:text-[#c9d1d9] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-xs font-mono bg-[#0d1117] border border-[#30363d] rounded px-2.5 py-1.5 text-[#f0f6fc] select-all overflow-x-auto">
                      {newlyCreatedRawToken}
                    </code>
                    <button
                      type="button"
                      onClick={() => safeCopy(newlyCreatedRawToken, 'rawToken')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#238636] hover:bg-[#2ea043] text-xs text-white font-medium shrink-0 cursor-pointer transition"
                    >
                      {copiedKey === 'rawToken' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'rawToken' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <p className="text-[11px] text-[#8b949e]">
                    Header: <code className="text-[#c9d1d9]">Authorization: Bearer {newlyCreatedRawToken.slice(0, 14)}...</code>
                  </p>
                </div>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setIsCreatingToken(true);
                  setMcpError(null);
                  try {
                    const res = await createMcpTokenAction(newTokenLabel.trim() || undefined);
                    if (res.success && res.token && res.rawToken) {
                      setMcpTokens((prev) => [res.token!, ...prev]);
                      setNewlyCreatedRawToken(res.rawToken);
                      setNewTokenLabel('');
                    } else {
                      setMcpError(res.error || 'Could not generate token.');
                    }
                  } catch {
                    setMcpError('Network error generating MCP token. Please retry.');
                  } finally {
                    setIsCreatingToken(false);
                  }
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="text"
                  value={newTokenLabel}
                  onChange={(e) => setNewTokenLabel(e.target.value)}
                  maxLength={64}
                  placeholder="Token label (e.g. Claude Desktop, Cursor)"
                  className="flex-1 bg-[#0d1117] border border-[#30363d] rounded-md text-xs text-[#c9d1d9] px-3 py-1.5 placeholder:text-[#484f58] focus:outline-none focus:border-[#58a6ff]"
                />
                <button
                  type="submit"
                  disabled={isCreatingToken || mcpTokens.length >= 5}
                  className="px-3 py-1.5 rounded-md bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-xs font-medium text-[#f0f6fc] flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isCreatingToken ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Generate MCP Token
                </button>
              </form>

              {mcpTokens.length > 0 && (
                <ul className="divide-y divide-[#30363d] border border-[#30363d] rounded-md bg-[#0d1117]">
                  {mcpTokens.map((tok) => (
                    <li key={tok.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-medium text-[#f0f6fc] mr-2">{tok.label}</span>
                        <code className="text-[11px] font-mono text-[#8b949e]">{tok.token_prefix}</code>
                        {tok.last_used_at && (
                          <span className="ml-2 text-[10px] text-[#8b949e]">
                            Used {timeAgo(tok.last_used_at)}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          if (confirmRevokeId !== tok.id) {
                            setConfirmRevokeId(tok.id);
                            return;
                          }
                          setConfirmRevokeId(null);
                          setMcpError(null);
                          try {
                            const res = await revokeMcpTokenAction(tok.id);
                            if (res.success) {
                              setMcpTokens((prev) => prev.filter((item) => item.id !== tok.id));
                            } else {
                              setMcpError(res.error || 'Failed to revoke token.');
                            }
                          } catch {
                            setMcpError('Network error revoking MCP token.');
                          }
                        }}
                        className={`px-2 py-1 rounded transition cursor-pointer shrink-0 ${
                          confirmRevokeId === tok.id
                            ? 'bg-[#da3633] text-white font-medium'
                            : 'text-[#8b949e] hover:text-[#f85149] hover:bg-[#1c1214]'
                        }`}
                      >
                        {confirmRevokeId === tok.id ? 'Confirm Revoke' : 'Revoke'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
