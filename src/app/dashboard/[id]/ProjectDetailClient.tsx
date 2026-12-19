'use client';


import { useState, useEffect, use, useCallback } from 'react';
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
} from '@/lib/actions';
import { generateKrokiDiagramUrls } from '@/lib/integrations/kroki';
import { Loader2, Lock, ChevronLeft, AlertCircle, RotateCcw } from 'lucide-react';

const RepoWorkspaceView = dynamic(() => import('@/components/RepoWorkspaceView'), {
  ssr: false,
});

export default function ProjectDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter();
  const resolvedParams = use(params);
  const projectId = resolvedParams.id;

  const [project, setProject] = useState<Project | null>(null);
  const [docAssets, setDocAssets] = useState<DocAsset[]>([]);
  const [memories, setMemories] = useState<ProjectMemory[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isAuthorized, setIsAuthorized] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();

      if (!user) {
        router.push('/auth/login?error=Please+sign+in+to+view+this+workspace');
        return;
      }

      const projRes = await getProjectAction(projectId);
      let currentProject: Project | null = null;

      if (projRes.success && projRes.data) {
        currentProject = projRes.data as Project;
        setProject(currentProject);
        setIsAuthorized(true);
      } else {
        // Only treat missing/forbidden project explicitly; allow offline cache fallback if non-auth error
        if (user?.id && projRes.error && !projRes.error.toLowerCase().includes('access denied')) {
          try {
            const raw = localStorage.getItem(`gitcontextgen_projects_${user.id}`);
            if (raw) {
              const list: Project[] = JSON.parse(raw);
              const found = list.find(p => p.id === projectId || p.slug === projectId);
              if (found) {
                currentProject = found;
                setProject(found);
                setIsAuthorized(true);
              }
            }
          } catch (e) {
            console.warn('LocalStorage fallback error:', e);
          }
        }

        if (!currentProject) {
          if (projRes.error && !projRes.error.toLowerCase().includes('not found') && !projRes.error.toLowerCase().includes('access denied')) {
            setLoadError(projRes.error);
          } else {
            setIsAuthorized(false);
          }
          setIsLoading(false);
          return;
        }
      }

      const assetsRes = await getDocAssetsAction(projectId);
      if (assetsRes.success && assetsRes.data && assetsRes.data.length > 0) {
        setDocAssets(assetsRes.data as DocAsset[]);
      } else if (currentProject?.analysis_results) {
        const snapshotDate = currentProject.created_at || '';
        const synthesized: DocAsset[] = [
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
        setDocAssets(synthesized);
      }

      if (currentProject) {
        const rawRepoKey = (currentProject.repo_name || currentProject.repo_url.replace(/^https?:\/\/(?:www\.)?github\.com\//i, '').replace(/\.git$/i, '')).toLowerCase();
        const memRes = await getProjectMemoriesAction(rawRepoKey);
        if (memRes.success && memRes.data) {
          setMemories(memRes.data);
        }
      }
    } catch (err) {
      console.error('Load error:', err);
      setLoadError('Could not load this workspace right now. Please check your connection and retry.');
    } finally {
      setIsLoading(false);
    }
  }, [projectId, router]);

  useEffect(() => {
    load();
  }, [load]);

  if (isLoading) {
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

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#0d1117] text-[#c9d1d9] flex flex-col font-sans">
        <Navbar />
        <div className="w-full h-20 sm:h-24 shrink-0" />
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="text-center space-y-4 max-w-md p-8 rounded-2xl bg-[#161b22] border border-[#30363d] shadow-2xl">
            <AlertCircle className="w-10 h-10 text-[#d29922] mx-auto" />
            <h2 className="text-lg font-semibold text-[#f0f6fc]">Unable to Load Workspace</h2>
            <p className="text-xs text-[#8b949e]">{loadError}</p>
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

  if (isAuthorized === false || !project) {
    return (
      <div className="min-h-screen bg-[#0d1117] text-[#c9d1d9] flex flex-col font-sans">
        <Navbar />
        <div className="w-full h-20 sm:h-24 shrink-0" />
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="text-center space-y-4 max-w-md p-8 rounded-2xl bg-[#161b22] border border-[#30363d] shadow-2xl">
            <Lock className="w-10 h-10 text-[#f85149] mx-auto" />
            <h2 className="text-lg font-semibold text-[#f0f6fc]">Access Denied</h2>
            <p className="text-xs text-[#8b949e]">This workspace was not found or you do not have permission to view it.</p>
            <Link href="/dashboard" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-xs text-[#c9d1d9] transition">
              <ChevronLeft className="w-4 h-4" /> Back to Dashboard
            </Link>
          </div>
        </main>
      </div>
    );
  }

  const contextDoc = docAssets.find(a => a.type === 'context')?.content || '';
  const archDoc = docAssets.find(a => a.type === 'architecture')?.content || '';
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

  const archChart = project.analysis_results?.architecture?.mermaidGraph || archDoc || '';
  const krokiUrls = archChart ? generateKrokiDiagramUrls(archChart, repo) : undefined;

  const analysisResult: RepositoryAnalysisResult = {
    repoUrl: project.repo_url,
    owner,
    repo,
    defaultBranch: project.analysis_results?.defaultBranch || 'main',
    fileTreeSummary: project.analysis_results?.fileTreeSummary || '',
    contextMarkdown: project.analysis_results?.onboarding?.claudeMd || contextDoc || `# ${repo}\n\nNo context generated yet. Run a fresh analysis from the sandbox.`,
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
    monetizableOutputs: project.analysis_results || {
      framework: 'Generic',
      onboarding: {
        claudeMd: contextDoc || `# ${repo}\n\nNo saved analysis snapshot found yet.`,
        agentsMd: `# AGENTS.md — ${repo}\n\nRun a fresh analysis to generate tailored agent guidelines.`,
        devCommands: [],
        stylingStandards: 'Not reported by this snapshot',
        componentRules: 'Not reported by this snapshot',
      },
      cursorRules: [],
      architecture: {
        mermaidGraph: archDoc || '',
        flowchartNodes: [],
      },
      clientHandoffReport: {
        title: `Project Summary — ${repo}`,
        summary: 'No saved analysis snapshot is attached to this workspace yet.',
        categories: {
          newFeatures: [],
          securityMaintenance: [],
          userExperience: [],
        },
        markdown: `# Project Summary — ${repo}\n\nRun a fresh analysis to populate deliverables.`,
      },
    },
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
