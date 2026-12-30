'use client';

import { useState, useEffect, use, useCallback, useRef } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import Navbar from '@/components/Navbar';
import { Project, DocAsset, RepositoryAnalysisResult, ProjectMemory, MemoryCategory } from '@/lib/types';
import { createClient } from '@/lib/supabase/client';
import {
  getProjectAction,
  getDocAssetsAction,
  getProjectMemoriesAction,
  addProjectMemoryAction,
  deleteProjectMemoryAction,
  reSyncProjectAction,
} from '@/lib/actions';
import { generateKrokiDiagramUrls } from '@/lib/integrations/kroki';
import { Loader2, Lock, ChevronLeft, AlertCircle, RotateCcw, RefreshCw, AlertTriangle, FileQuestion } from 'lucide-react';

const RepoWorkspaceView = dynamic(() => import('@/components/RepoWorkspaceView'), {
  ssr: false,
});

type ViewState = 'loading' | 'unauthorized' | 'not_found' | 'load_error' | 'ready';
type RecoveryState = 'idle' | 'recovering' | 'unavailable';

function hasUsableCompletedSnapshot(project: Project): boolean {
  const ar = project.analysis_results;
  if (!ar || typeof ar !== 'object' || Array.isArray(ar)) return false;
  if (typeof ar.framework !== 'string' || ar.framework.trim().length === 0) return false;
  if (!ar.onboarding || typeof ar.onboarding !== 'object') return false;
  const hasClaude = typeof ar.onboarding.claudeMd === 'string' && ar.onboarding.claudeMd.trim().length > 0;
  const hasAgents = typeof ar.onboarding.agentsMd === 'string' && ar.onboarding.agentsMd.trim().length > 0;
  if (!hasClaude && !hasAgents) return false;
  if (!ar.architecture || typeof ar.architecture.mermaidGraph !== 'string') return false;
  if (!Array.isArray(ar.cursorRules)) return false;
  if (!ar.clientHandoffReport || typeof ar.clientHandoffReport.markdown !== 'string') return false;
  return true;
}

function getRepoIdentity(project: Project): { owner: string; repo: string } {
  let owner = 'workspace';
  let repo = project.slug || 'repository';
  const ghMatch = project.repo_url?.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9._-]+)/i);
  if (ghMatch) {
    owner = ghMatch[1];
    repo = ghMatch[2].replace(/\.git$/i, '');
  } else if (project.repo_name?.includes('/')) {
    const parts = project.repo_name.split('/');
    owner = parts[0];
    repo = parts[1];
  } else if (project.repo_name) {
    repo = project.repo_name;
  }
  return { owner, repo };
}

function buildSynthesizedAssets(currentProject: Project): DocAsset[] {
  if (!currentProject.analysis_results) return [];
  const snapshotDate = currentProject.created_at || '';
  return [
    {
      id: `doc_ctx_${currentProject.id}`,
      project_id: currentProject.id,
      type: 'context',
      content: currentProject.analysis_results.onboarding?.claudeMd || '',
      updated_at: snapshotDate,
    },
    {
      id: `doc_arch_${currentProject.id}`,
      project_id: currentProject.id,
      type: 'architecture',
      content: currentProject.analysis_results.architecture?.mermaidGraph || '',
      updated_at: snapshotDate,
    },
  ];
}

export default function ProjectDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter();
  const resolvedParams = use(params);
  const projectId = resolvedParams.id;

  const [project, setProject] = useState<Project | null>(null);
  const [docAssets, setDocAssets] = useState<DocAsset[]>([]);
  const [memories, setMemories] = useState<ProjectMemory[]>([]);
  const [viewState, setViewState] = useState<ViewState>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recoveryState, setRecoveryState] = useState<RecoveryState>('idle');
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);
  const [recoveryCanRetry, setRecoveryCanRetry] = useState(true);
  const recoveryInFlightRef = useRef(false);
  const activeProjectIdRef = useRef(projectId);

  useEffect(() => {
    activeProjectIdRef.current = projectId;
    return () => {
      activeProjectIdRef.current = '';
    };
  }, [projectId]);

  const safeNextPath = /^[A-Za-z0-9._-]+$/.test(projectId) && projectId !== '.' && projectId !== '..'
    ? `/dashboard/${projectId}`
    : '/dashboard';
  const loginHref = `/auth/login?next=${encodeURIComponent(safeNextPath)}&error=${encodeURIComponent('Please sign in to view this project.')}`;
  const sessionExpiredHref = `/auth/login?next=${encodeURIComponent(safeNextPath)}&error=session+expired`;

  const loadCompletedArtifacts = useCallback(async (currentProject: Project, targetProjectId: string) => {
    const assetsRes = await getDocAssetsAction(currentProject.id).catch(() => null);
    if (activeProjectIdRef.current !== targetProjectId) return;
    if (assetsRes?.success && Array.isArray(assetsRes.data) && assetsRes.data.length > 0) {
      setDocAssets(assetsRes.data as DocAsset[]);
    } else {
      setDocAssets(buildSynthesizedAssets(currentProject));
    }

    const { owner, repo } = getRepoIdentity(currentProject);
    const rawRepoKey = `${owner}/${repo}`.toLowerCase();
    const memRes = await getProjectMemoriesAction(rawRepoKey).catch(() => null);
    if (activeProjectIdRef.current !== targetProjectId) return;
    if (memRes?.success && Array.isArray(memRes.data)) {
      setMemories(memRes.data);
    } else {
      setMemories([]);
    }
  }, []);

  const load = useCallback(async () => {
    const targetProjectId = projectId;
    setViewState('loading');
    setLoadError(null);
    setProject(null);
    setDocAssets([]);
    setMemories([]);
    setRecoveryState('idle');
    setRecoveryMessage(null);
    setRecoveryCanRetry(true);

    try {
      const supabase = createClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (activeProjectIdRef.current !== targetProjectId) return;

      if (authError || !user) {
        setViewState('unauthorized');
        router.push(loginHref);
        return;
      }

      const projRes = await getProjectAction(targetProjectId);
      if (activeProjectIdRef.current !== targetProjectId) return;

      if (!projRes.success || !projRes.data) {
        const errText = projRes.error || '';
        const lowerErr = errText.toLowerCase();
        if (lowerErr.includes('unauthorized')) {
          setViewState('unauthorized');
          router.push(sessionExpiredHref);
          return;
        }
        if (
          lowerErr.includes('not found') ||
          lowerErr.includes('access denied') ||
          lowerErr.includes('forbidden') ||
          lowerErr.includes('invalid project id')
        ) {
          setViewState('not_found');
          return;
        }
        setLoadError(errText || 'Could not load this workspace right now. Please retry.');
        setViewState('load_error');
        return;
      }

      const currentProject = projRes.data as Project;
      setProject(currentProject);
      setViewState('ready');

      if (currentProject.status === 'completed' && hasUsableCompletedSnapshot(currentProject)) {
        await loadCompletedArtifacts(currentProject, targetProjectId);
      }
    } catch {
      if (activeProjectIdRef.current !== targetProjectId) return;
      setProject(null);
      setLoadError('Could not load this workspace right now. Please check your connection and retry.');
      setViewState('load_error');
    }
  }, [projectId, router, loginHref, sessionExpiredHref, loadCompletedArtifacts]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRecoverWorkspace = useCallback(async () => {
    if (!project || recoveryInFlightRef.current) return;
    const targetProjectId = projectId;
    recoveryInFlightRef.current = true;
    setRecoveryState('recovering');
    setRecoveryMessage(null);
    setRecoveryCanRetry(true);

    try {
      const res = await reSyncProjectAction(project.id);
      if (activeProjectIdRef.current !== targetProjectId) return;

      if (res.success && res.project) {
        const recovered = res.project;
        setProject(recovered);
        setRecoveryState('idle');
        setRecoveryMessage(null);
        if (recovered.status === 'completed' && hasUsableCompletedSnapshot(recovered)) {
          await loadCompletedArtifacts(recovered, targetProjectId);
        }
        return;
      }

      if (res.alreadyCompleted && res.project) {
        setProject(res.project);
        setRecoveryState('idle');
        setRecoveryMessage(null);
        if (res.project.status === 'completed' && hasUsableCompletedSnapshot(res.project)) {
          await loadCompletedArtifacts(res.project, targetProjectId);
        }
        return;
      }

      if (res.code === 'UNAUTHORIZED') {
        setProject(null);
        setViewState('unauthorized');
        router.push(sessionExpiredHref);
        return;
      }

      if (res.code === 'NOT_FOUND') {
        setProject(null);
        setViewState('not_found');
        return;
      }

      setRecoveryState('unavailable');
      setRecoveryCanRetry(res.code !== 'INVALID_INPUT' && res.code !== 'FORBIDDEN');
      setRecoveryMessage(res.error || 'Recovery is currently unavailable for this workspace.');
    } catch {
      if (activeProjectIdRef.current !== targetProjectId) return;
      setRecoveryState('unavailable');
      setRecoveryCanRetry(true);
      setRecoveryMessage('Recovery could not be completed right now. Please check your connection and retry.');
    } finally {
      recoveryInFlightRef.current = false;
    }
  }, [project, projectId, router, sessionExpiredHref, loadCompletedArtifacts]);

  if (viewState === 'loading') {
    return (
      <div className="min-h-screen bg-[#0d1117] text-[#c9d1d9] flex flex-col font-sans">
        <Navbar />
        <div className="w-full h-20 sm:h-24 shrink-0" />
        <div className="flex-1 flex flex-col items-center justify-center p-6">
          <Loader2 className="w-8 h-8 animate-spin text-[#58a6ff] mb-4" />
          <p className="text-sm text-[#8b949e]">Loading workspace...</p>
        </div>
      </div>
    );
  }

  if (viewState === 'unauthorized') {
    return (
      <div className="min-h-screen bg-[#0d1117] text-[#c9d1d9] flex flex-col font-sans">
        <Navbar />
        <div className="w-full h-20 sm:h-24 shrink-0" />
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="text-center space-y-4 max-w-md p-8 rounded-2xl bg-[#161b22] border border-[#30363d] shadow-2xl">
            <Lock className="w-10 h-10 text-[#f85149] mx-auto" />
            <h2 className="text-lg font-semibold text-[#f0f6fc]">Sign In Required</h2>
            <p className="text-xs text-[#8b949e]">Please sign in with GitHub to access this workspace.</p>
            <div className="flex items-center justify-center gap-3 pt-1">
              <Link
                href={loginHref}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#238636] hover:bg-[#2ea043] text-xs font-medium text-white transition"
              >
                Sign In
              </Link>
              <Link href="/dashboard" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-xs text-[#c9d1d9] transition">
                <ChevronLeft className="w-4 h-4" /> Dashboard
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (viewState === 'load_error') {
    return (
      <div className="min-h-screen bg-[#0d1117] text-[#c9d1d9] flex flex-col font-sans">
        <Navbar />
        <div className="w-full h-20 sm:h-24 shrink-0" />
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="text-center space-y-4 max-w-md p-8 rounded-2xl bg-[#161b22] border border-[#30363d] shadow-2xl">
            <AlertCircle className="w-10 h-10 text-[#d29922] mx-auto" />
            <h2 className="text-lg font-semibold text-[#f0f6fc]">Unable to Load Workspace</h2>
            <p className="text-xs text-[#8b949e]">{loadError || 'Could not load this workspace right now. Please retry.'}</p>
            <div className="flex items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={load}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#238636] hover:bg-[#2ea043] text-xs font-medium text-white transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Retry
              </button>
              <Link href="/dashboard" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-xs text-[#c9d1d9] transition">
                <ChevronLeft className="w-4 h-4" /> Dashboard
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (viewState === 'not_found' || !project) {
    return (
      <div className="min-h-screen bg-[#0d1117] text-[#c9d1d9] flex flex-col font-sans">
        <Navbar />
        <div className="w-full h-20 sm:h-24 shrink-0" />
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="text-center space-y-4 max-w-md p-8 rounded-2xl bg-[#161b22] border border-[#30363d] shadow-2xl">
            <FileQuestion className="w-10 h-10 text-[#8b949e] mx-auto" />
            <h2 className="text-lg font-semibold text-[#f0f6fc]">Workspace Not Found</h2>
            <p className="text-xs text-[#8b949e]">This workspace was not found or you do not have permission to view it.</p>
            <Link href="/dashboard" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-xs text-[#c9d1d9] transition">
              <ChevronLeft className="w-4 h-4" /> Back to Dashboard
            </Link>
          </div>
        </main>
      </div>
    );
  }

  const isCompleted = project.status === 'completed' && hasUsableCompletedSnapshot(project);
  const isFailed = project.status === 'failed';
  const { owner, repo } = getRepoIdentity(project);

  if (!isCompleted) {
    const isRecovering = recoveryState === 'recovering';
    const isUnavailable = recoveryState === 'unavailable';

    return (
      <div className="min-h-screen bg-[#0d1117] text-[#c9d1d9] flex flex-col font-sans">
        <Navbar />
        <div className="w-full h-20 sm:h-24 shrink-0" />
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="text-center space-y-4 max-w-lg w-full p-8 rounded-2xl bg-[#161b22] border border-[#30363d] shadow-2xl">
            {isFailed ? (
              <AlertCircle className="w-10 h-10 text-[#f85149] mx-auto" />
            ) : (
              <AlertTriangle className="w-10 h-10 text-[#d29922] mx-auto" />
            )}
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-[#f0f6fc]">
                {isFailed ? 'Workspace Analysis Failed' : 'Workspace Incomplete'}
              </h2>
              <p className="text-xs font-mono text-[#8b949e]">{project.repo_name || `${owner}/${repo}`}</p>
            </div>
            <p className="text-xs text-[#8b949e] leading-relaxed">
              {isFailed
                ? 'The last analysis attempt did not finish. No completed analysis snapshot is saved for this workspace yet.'
                : 'This workspace does not have a completed analysis snapshot yet. Recover it below to populate your instructions and deliverables without losing this workspace URL or linked records.'}
            </p>

            {isUnavailable && recoveryMessage && (
              <div role="alert" className="rounded-xl border border-[#f85149]/40 bg-[#f85149]/10 px-4 py-3 text-left text-xs text-[#ffb1ab]">
                <p className="font-semibold text-[#f0f6fc] mb-0.5">Recovery Unavailable</p>
                <p>{recoveryMessage}</p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {(!isUnavailable || recoveryCanRetry) && (
                <button
                  type="button"
                  onClick={handleRecoverWorkspace}
                  disabled={isRecovering}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#238636] hover:bg-[#2ea043] disabled:opacity-60 disabled:cursor-not-allowed text-xs font-medium text-white transition cursor-pointer"
                >
                  {isRecovering ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Recovering workspace...
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" />
                      {isUnavailable ? 'Retry Recovery' : 'Recover Workspace'}
                    </>
                  )}
                </button>
              )}
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-xs text-[#c9d1d9] transition"
              >
                <ChevronLeft className="w-4 h-4" /> Back to Dashboard
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const contextDoc = docAssets.find(a => a.type === 'context')?.content || '';
  const archDoc = docAssets.find(a => a.type === 'architecture')?.content || '';
  const archChart = project.analysis_results?.architecture?.mermaidGraph || archDoc || '';
  const krokiUrls = archChart ? generateKrokiDiagramUrls(archChart, repo) : undefined;

  const analysisResult: RepositoryAnalysisResult = {
    repoUrl: project.repo_url,
    owner,
    repo,
    defaultBranch: project.analysis_results?.defaultBranch || 'main',
    fileTreeSummary: project.analysis_results?.fileTreeSummary || '',
    contextMarkdown: project.analysis_results?.onboarding?.claudeMd || contextDoc || '',
    mermaidArchitecture: archChart,
    analyzedAt: project.created_at || '',
    commitSha: project.analysis_results?.commitSha,
    totalFiles: project.analysis_results?.totalFiles,
    skippedFilesCount: project.analysis_results?.skippedFilesCount,
    sanitizedSecretsCount: project.analysis_results?.sanitizedSecretsCount,
    sanitizedSecretTypes: project.analysis_results?.sanitizedSecretTypes,
    licenseSpdx: project.analysis_results?.licenseSpdx,
    vulnerabilityCount: project.analysis_results?.vulnerabilityCount,
    criticalVulnerabilityCount: project.analysis_results?.criticalVulnerabilityCount,
    krokiDiagramUrls: krokiUrls,
    monetizableOutputs: project.analysis_results!,
    analysisEngine: project.analysis_results?.analysisEngine || 'local',
    deepseekEnhanced: project.analysis_results?.deepseekEnhanced || false,
  };

  const repoKeyNormalized = `${owner}/${repo}`.toLowerCase();

  const handleAddMemory = async (payload: { topic: string; category: MemoryCategory; content: string }) => {
    const res = await addProjectMemoryAction({
      repoKey: repoKeyNormalized,
      topic: payload.topic,
      category: payload.category,
      content: payload.content,
      sourceAgent: 'dashboard',
    });
    if (res.success && res.data) {
      setMemories((prev) => [res.data!, ...prev]);
    } else {
      throw new Error(res.error || 'Failed to save memory');
    }
  };

  const handleDeleteMemory = async (memoryId: string) => {
    const res = await deleteProjectMemoryAction(memoryId);
    if (res.success) {
      setMemories((prev) => prev.filter((m) => m.id !== memoryId));
    }
  };

  return (
    <div className="min-h-screen bg-[#0d1117] text-[#c9d1d9] font-sans flex flex-col">
      <Navbar />
      <div className="w-full h-16 sm:h-20 shrink-0" />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <RepoWorkspaceView
          result={analysisResult}
          isGuest={false}
          isSaved={true}
          showBackToDashboard={true}
          memories={memories}
          onAddMemory={handleAddMemory}
          onDeleteMemory={handleDeleteMemory}
        />
      </main>
    </div>
  );
}
