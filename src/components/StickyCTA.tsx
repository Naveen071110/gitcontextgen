'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Sparkles, CheckCircle2, BookmarkPlus, X } from 'lucide-react';
import { saveProjectAction } from '@/lib/actions';

interface StickyCTAProps {
  repoUrl?: string;
  contextMarkdown?: string;
  mermaidArchitecture?: string;
}

export default function StickyCTA({ repoUrl, contextMarkdown, mermaidArchitecture }: StickyCTAProps) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [isVisible, setIsVisible] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let activeWorkspaceEl: Element | null = null;
    let isWorkspaceIntersecting: boolean | null = null;
    let rafId: number | null = null;

    const getViewportHeight = () => window.visualViewport?.height ?? window.innerHeight;

    const intersectionObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const latestEntry = entries[entries.length - 1];
              if (!latestEntry || latestEntry.target !== activeWorkspaceEl) return;
              isWorkspaceIntersecting = latestEntry.isIntersecting;
              updateVisibility();
            },
            { threshold: 0 }
          )
        : null;

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            scheduleUpdate();
          })
        : null;

    const syncWorkspaceObservers = (workspaceEl: Element | null) => {
      if (workspaceEl === activeWorkspaceEl) return;
      if (activeWorkspaceEl) {
        intersectionObserver?.unobserve(activeWorkspaceEl);
        resizeObserver?.unobserve(activeWorkspaceEl);
      }
      activeWorkspaceEl = workspaceEl;
      isWorkspaceIntersecting = null;
      if (activeWorkspaceEl) {
        intersectionObserver?.observe(activeWorkspaceEl);
        resizeObserver?.observe(activeWorkspaceEl);
      }
    };

    const updateVisibility = () => {
      const viewportHeight = getViewportHeight();
      const scrolledPastHero = window.scrollY > 300;
      const nearFooter =
        document.documentElement.scrollHeight - (window.scrollY + viewportHeight) < 260;
      const workspaceEl = document.querySelector('[data-workspace-active="true"]');
      syncWorkspaceObservers(workspaceEl);

      const rectVisible = workspaceEl
        ? (() => {
            const rect = workspaceEl.getBoundingClientRect();
            return rect.top < viewportHeight && rect.bottom > 0;
          })()
        : false;
      const workspaceVisible = rectVisible || Boolean(isWorkspaceIntersecting);
      const nextVisible = scrolledPastHero && !nearFooter && !workspaceVisible;
      setIsVisible((prev) => (prev === nextVisible ? prev : nextVisible));
    };

    const scheduleUpdate = () => {
      updateVisibility();
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          updateVisibility();
        });
      }
    };

    const mutationObserver = new MutationObserver(() => {
      scheduleUpdate();
    });
    mutationObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-workspace-active'],
      subtree: true,
    });
    resizeObserver?.observe(document.documentElement);

    const visualViewport = window.visualViewport;
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });
    visualViewport?.addEventListener('resize', scheduleUpdate, { passive: true });
    visualViewport?.addEventListener('scroll', scheduleUpdate, { passive: true });
    updateVisibility();

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      visualViewport?.removeEventListener('resize', scheduleUpdate);
      visualViewport?.removeEventListener('scroll', scheduleUpdate);
    };
  }, []);

  const handleScrollToHero = () => {
    const el = document.getElementById('hero-repo-input') || document.getElementById('hero');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
      if ('focus' in el) {
        (el as HTMLElement).focus();
      }
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleSaveAndRedirect = async () => {
    if (!repoUrl) {
      handleScrollToHero();
      return;
    }

    setIsSaving(true);
    try {
      const res = await saveProjectAction({
        repoUrl,
        contextMarkdown: contextMarkdown || '',
        mermaidArchitecture: mermaidArchitecture || '',
      });

      if (res.success && res.projectId) {
        setSavedSuccess(true);
        setTimeout(() => {
          router.push(`/dashboard/${res.projectId}`);
        }, 800);
      } else {
        router.push('/auth/login');
      }
    } catch (e) {
      console.error('Error saving project:', e);
      router.push('/dashboard');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isVisible || dismissed) return null;

  return (
    <div
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] sm:bottom-6 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-3xl transition-all duration-300"
    >
      <div className="relative w-full overflow-hidden bg-black/95 border border-white/20 rounded-2xl p-3.5 sm:p-5 pr-10 sm:pr-12 shadow-2xl backdrop-blur-xl flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss banner"
          className="absolute top-2.5 right-2.5 p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/10 transition cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-3 text-left w-full sm:w-auto flex-1 min-w-0">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-400 shrink-0" />
          </div>
          <div className="min-w-0 flex-1">
            <h4 className="text-sm font-bold text-white leading-snug">
              {repoUrl ? 'Save this analysis to your workspace' : 'Instant Codebase Context for AI Agents'}
            </h4>
            <p className="text-xs text-white/60 font-mono line-clamp-1 sm:truncate">
              {repoUrl
                ? 'Store generated CLAUDE.md, Mermaid map & project memories.'
                : 'Analyze any public GitHub repository — architecture maps & agent rules.'}
            </p>
          </div>
        </div>

        {repoUrl ? (
          <button
            type="button"
            onClick={handleSaveAndRedirect}
            disabled={isSaving}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 shrink-0 px-6 py-3 rounded-xl bg-white text-black font-bold text-xs shadow-lg hover:opacity-90 transition-all whitespace-nowrap disabled:opacity-50 cursor-pointer"
          >
            {savedSuccess ? (
              <>
                <CheckCircle2 className="w-4 h-4 shrink-0" /> Saved! Redirecting...
              </>
            ) : isSaving ? (
              <>Saving Project...</>
            ) : (
              <>
                <BookmarkPlus className="w-4 h-4 shrink-0" /> Save to Workspace
                <ArrowRight className="w-4 h-4 shrink-0" />
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleScrollToHero}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 shrink-0 px-6 py-3 rounded-xl bg-white text-black font-bold text-xs shadow-lg hover:opacity-90 transition-all whitespace-nowrap cursor-pointer"
          >
            Analyze Repository
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        )}
      </div>
    </div>
  );
}
