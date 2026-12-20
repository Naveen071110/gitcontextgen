'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  FolderGit2,
  TrendingDown,
  FileText,
  Copy,
  Check,
  Sparkles,
  GitBranch,
  Unlock,
  CheckCircle2,
  Database,
  ShieldCheck,
  Layers,
} from 'lucide-react';

type TabId = 'codemap' | 'cache' | 'handoff';

export default function LiveDashboardPreview() {
  const [activeTab, setActiveTab] = useState<TabId>('codemap');
  const [copiedSection, setCopiedSection] = useState<string | null>(null);

  const handleCopy = (text: string, id: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedSection(id);
      setTimeout(() => setCopiedSection(null), 2000);
    }
  };

  const tabs: Array<{ id: TabId; label: string; icon: any }> = [
    { id: 'codemap', label: 'Code Map Preview', icon: FolderGit2 },
    { id: 'cache', label: 'L2 Caching Chart', icon: TrendingDown },
    { id: 'handoff', label: 'Client Handoff Report', icon: FileText },
  ];

  return (
    <section className="flex flex-col items-center justify-center w-full max-w-6xl mx-auto px-4 sm:px-6 py-28 md:py-36 text-zinc-100 font-sans select-none">
      {/* Symmetrical Centered Section Header */}
      <div className="w-full max-w-3xl mx-auto flex flex-col items-center justify-center text-center mb-7 sm:mb-10 md:mb-16">
        <div className="w-full flex justify-center mb-4">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-zinc-900 border border-zinc-800 text-xs font-mono text-amber-400 shadow-sm">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Interactive Sample Preview
          </div>
        </div>
        <h2 className="text-3xl sm:text-4xl md:text-5xl font-semibold tracking-tight text-white mb-4 leading-tight text-center w-full">
          GitHub-Familiar.{' '}
          <span className="font-serif italic font-normal text-amber-300">Engineered for Teams.</span>
        </h2>
        <p className="text-zinc-400 text-sm sm:text-base leading-relaxed text-center max-w-[34ch] sm:max-w-xl mx-auto w-full">
          Inspect an illustrative workspace map, compare cached pulls vs. full-tree re-reads, and preview sample handoff summaries.
        </p>
      </div>

      {/* GitHub-Inspired Workspace Card Shell */}
      <div className="w-full rounded-2xl border border-zinc-800 bg-[#0d1117] shadow-[0_20px_60px_rgba(0,0,0,0.7)] overflow-hidden">
        {/* GitHub Repository Header Strip */}
        <div className="px-4 sm:px-6 py-3.5 bg-[#161b22] border-b border-[#30363d] flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
          <div className="flex items-center gap-2.5">
            <FolderGit2 className="w-4 h-4 text-[#58a6ff]" />
            <span className="text-[#58a6ff] font-semibold">acme-agency</span>
            <span className="text-[#8b949e]">/</span>
            <span className="text-[#f0f6fc] font-bold">production-saas-core</span>
            <span className="px-2 py-0.5 rounded-full text-[10px] border border-[#30363d] bg-[#21262d] text-[#8b949e] flex items-center gap-1 ml-1">
              <Unlock className="w-2.5 h-2.5 text-[#3fb950]" /> Public
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-md bg-[#21262d] border border-[#30363d] text-[#c9d1d9] flex items-center gap-1.5 text-[11px]">
              <GitBranch className="w-3 h-3 text-[#8b949e]" /> main
            </span>
            <span className="px-2 py-1 rounded-md bg-[#238636]/15 border border-[#238636]/40 text-[#3fb950] text-[11px] font-bold">
              Synced
            </span>
          </div>
        </div>

        {/* GitHub Navigation Tabs with Framer Motion layoutId underline */}
        <div className="relative px-4 sm:px-6 bg-[#0d1117] border-b border-[#30363d]">
          <div className="overflow-x-auto overscroll-x-contain no-scrollbar pr-3">
            <nav role="tablist" className="flex items-center gap-1 sm:gap-3 -mb-px min-w-max">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    className={'relative px-3.5 py-3 text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer touch-manipulation min-h-[44px] ' + (
                      isActive
                        ? 'text-[#f0f6fc] font-semibold'
                        : 'text-[#8b949e] hover:text-[#c9d1d9]'
                    )}
                  >
                    <Icon className={'w-4 h-4 ' + (isActive ? 'text-[#f0f6fc]' : 'text-[#8b949e]')} />
                    <span>{tab.label}</span>

                    {/* Fluid Framer Motion Tab Indicator */}
                    {isActive && (
                      <motion.div
                        layoutId="github-tab-underline"
                        className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#f78166]"
                        transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
          {/* Subtle right fade cue on mobile */}
          <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-[#0d1117] to-transparent sm:hidden" />
        </div>

        {/* Tab Content Canvas with Explicit Height to Prevent CLS */}
        <div className="p-5 sm:p-7 min-h-[380px] bg-[#0d1117]">
          <AnimatePresence mode="wait">
            {/* TAB 1: Code Map Preview (Animated Dark-Themed SVG Tree Diagram) */}
            {activeTab === 'codemap' && (
              <motion.div
                key="codemap"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.25, ease: 'easeOut' }}
                className="space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#30363d] text-xs font-mono">
                  <span className="text-[#8b949e] flex items-center gap-2">
                    <Layers className="w-3.5 h-3.5 text-[#58a6ff]" />
                    Indexed AST Topology Diagram
                  </span>
                  <span className="text-[#3fb950] font-semibold flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" /> 16 Regex Redaction Rules (Sample View)
                  </span>
                </div>

                {/* SVG Code Map Tree Diagram */}
                <div className="w-full h-64 rounded-xl bg-[#161b22] border border-[#30363d] p-4 relative overflow-hidden flex items-center justify-center">
                  <svg className="w-full h-full" viewBox="0 0 600 220" fill="none">
                    {/* Connecting Branch Lines */}
                    <path d="M 60 110 H 130" stroke="#30363d" strokeWidth="2" strokeDasharray="4 4" />
                    <path d="M 130 110 V 45 H 200" stroke="#30363d" strokeWidth="2" />
                    <path d="M 130 110 H 200" stroke="#30363d" strokeWidth="2" />
                    <path d="M 130 110 V 175 H 200" stroke="#30363d" strokeWidth="2" />

                    <path d="M 330 45 H 390" stroke="#58a6ff" strokeWidth="1.5" strokeOpacity="0.6" />
                    <path d="M 330 110 H 390" stroke="#f78166" strokeWidth="1.5" strokeOpacity="0.6" />
                    <path d="M 330 175 H 390" stroke="#3fb950" strokeWidth="1.5" strokeOpacity="0.6" />

                    {/* Root Node: Repository */}
                    <g transform="translate(10, 88)">
                      <rect width="95" height="44" rx="8" fill="#21262d" stroke="#58a6ff" strokeWidth="1.5" />
                      <text x="47" y="22" textAnchor="middle" fill="#f0f6fc" fontSize="11" fontFamily="monospace" fontWeight="bold">root /</text>
                      <text x="47" y="34" textAnchor="middle" fill="#8b949e" fontSize="9" fontFamily="monospace">142 files</text>
                    </g>

                    {/* Branch Node 1: src/app */}
                    <g transform="translate(200, 23)">
                      <rect width="130" height="44" rx="8" fill="#21262d" stroke="#30363d" strokeWidth="1" />
                      <text x="65" y="21" textAnchor="middle" fill="#58a6ff" fontSize="11" fontFamily="monospace" fontWeight="bold">📁 src/app/</text>
                      <text x="65" y="33" textAnchor="middle" fill="#8b949e" fontSize="9" fontFamily="monospace">23 routes</text>
                    </g>

                    {/* Branch Node 2: .cursor/rules */}
                    <g transform="translate(200, 88)">
                      <rect width="130" height="44" rx="8" fill="#21262d" stroke="#f78166" strokeWidth="1.5" />
                      <text x="65" y="21" textAnchor="middle" fill="#f78166" fontSize="11" fontFamily="monospace" fontWeight="bold">📄 .cursor/rules</text>
                      <text x="65" y="33" textAnchor="middle" fill="#8b949e" fontSize="9" fontFamily="monospace">alwaysApply: true</text>
                    </g>

                    {/* Branch Node 3: CLAUDE.md */}
                    <g transform="translate(200, 153)">
                      <rect width="130" height="44" rx="8" fill="#21262d" stroke="#30363d" strokeWidth="1" />
                      <text x="65" y="21" textAnchor="middle" fill="#3fb950" fontSize="11" fontFamily="monospace" fontWeight="bold">📄 CLAUDE.md</text>
                      <text x="65" y="33" textAnchor="middle" fill="#8b949e" fontSize="9" fontFamily="monospace">Synced commands</text>
                    </g>

                    {/* Target End Leaf: Claude Code MCP */}
                    <g transform="translate(390, 23)">
                      <rect width="180" height="44" rx="8" fill="#1f242c" stroke="#58a6ff" strokeWidth="1" strokeDasharray="3 3" />
                      <text x="90" y="21" textAnchor="middle" fill="#f0f6fc" fontSize="10" fontFamily="monospace">Claude Code CLI</text>
                      <text x="90" y="33" textAnchor="middle" fill="#58a6ff" fontSize="9" fontFamily="monospace">local stdio MCP</text>
                    </g>

                    {/* Target End Leaf: Cursor Composer */}
                    <g transform="translate(390, 88)">
                      <rect width="180" height="44" rx="8" fill="#1f242c" stroke="#f78166" strokeWidth="1" strokeDasharray="3 3" />
                      <text x="90" y="21" textAnchor="middle" fill="#f0f6fc" fontSize="10" fontFamily="monospace">Cursor Composer</text>
                      <text x="90" y="33" textAnchor="middle" fill="#f78166" fontSize="9" fontFamily="monospace">Strict Type Guardrails</text>
                    </g>

                    {/* Target End Leaf: Multi-Agent Lock */}
                    <g transform="translate(390, 153)">
                      <rect width="180" height="44" rx="8" fill="#1f242c" stroke="#3fb950" strokeWidth="1" strokeDasharray="3 3" />
                      <text x="90" y="21" textAnchor="middle" fill="#f0f6fc" fontSize="10" fontFamily="monospace">Write-Lock Engine</text>
                      <text x="90" y="33" textAnchor="middle" fill="#3fb950" fontSize="9" fontFamily="monospace">PID File Locking</text>
                    </g>
                  </svg>
                </div>
              </motion.div>
            )}

            {/* TAB 2: L2 Caching Chart (Visual Bar Chart Illustrating 92% Drop in Token Waste) */}
            {activeTab === 'cache' && (
              <motion.div
                key="cache"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.25, ease: 'easeOut' }}
                className="space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#30363d] text-xs font-mono">
                  <span className="text-[#8b949e] flex items-center gap-2">
                    <Database className="w-3.5 h-3.5 text-amber-400" />
                    Illustrative Example: Cached Context vs. Full-Tree Re-Reads
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-950/40 border border-amber-500/40 text-amber-300 font-bold">
                    Sample Illustration (Results Vary)
                  </span>
                </div>

                {/* Animated Comparison Bar Chart */}
                <div className="space-y-5 font-mono text-xs">
                  {/* Row 1: Uncached Raw Dump */}
                  <div className="space-y-2">
                    <div className="flex justify-between items-center text-zinc-300">
                      <span className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#f85149]" />
                        Without GitContextGen (Raw Full-Tree Re-Reads)
                      </span>
                      <span className="text-[#f85149] font-bold">Large repeated dumps (example)</span>
                    </div>
                    <div className="w-full h-8 rounded-lg bg-[#161b22] border border-[#30363d] p-1 overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: '100%' }}
                        transition={{ duration: 0.8, ease: 'easeOut' }}
                        className="h-full rounded-md bg-gradient-to-r from-red-600 to-rose-500 flex items-center justify-end pr-3 text-[11px] font-bold text-white shadow-sm"
                      >
                        100% Volume
                      </motion.div>
                    </div>
                  </div>

                  {/* Row 2: With GitContextGen L2 Cache */}
                  <div className="space-y-2">
                    <div className="flex justify-between items-center text-zinc-300">
                      <span className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#3fb950]" />
                        With GitContextGen L2 Cache (AST Boundary Pulls)
                      </span>
                      <span className="text-[#3fb950] font-bold">Compact targeted pulls (example)</span>
                    </div>
                    <div className="w-full h-8 rounded-lg bg-[#161b22] border border-[#30363d] p-1 overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: '8%' }}
                        transition={{ duration: 0.8, ease: 'easeOut', delay: 0.2 }}
                        className="h-full min-w-[50px] rounded-md bg-gradient-to-r from-emerald-500 to-teal-400 flex items-center justify-center text-[10px] font-bold text-zinc-950 shadow-sm"
                      >
                        8% (-92%)
                      </motion.div>
                    </div>
                  </div>
                </div>

                {/* Metric Summary Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs font-mono">
                  <div className="p-3.5 rounded-xl bg-[#161b22] border border-[#30363d]">
                    <span className="text-[#8b949e] text-[11px] block">Web Analysis Cache TTL</span>
                    <strong className="text-xl font-bold text-[#f0f6fc]">12 Hours</strong>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#161b22] border border-[#30363d]">
                    <span className="text-[#8b949e] text-[11px] block">Local CLI Disk Cache TTL</span>
                    <strong className="text-xl font-bold text-[#3fb950]">1 Hour</strong>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#161b22] border border-[#30363d]">
                    <span className="text-[#8b949e] text-[11px] block">Browser Session Cache</span>
                    <strong className="text-xl font-bold text-[#58a6ff]">1 Hour (Tab)</strong>
                  </div>
                </div>
              </motion.div>
            )}

            {/* TAB 3: Client Handoff Report (Jargon-Free Delivery Summary) */}
            {activeTab === 'handoff' && (
              <motion.div
                key="handoff"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.25, ease: 'easeOut' }}
                className="space-y-4 font-mono text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#30363d]">
                  <div>
                    <h4 className="text-[#f0f6fc] font-bold text-sm">Sprint Delivery Certification</h4>
                    <p className="text-[#8b949e] text-[11px]">Jargon-free client progress verification & AI handoff</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCopy('GitContextGen Sample Handoff Summary: Git-history deliverables, manifest-based OSV.dev advisory lookup, and synced rule files. Unexecuted checks are marked NOT RUN.', 'handoff-report')}
                    className="px-3.5 py-1.5 min-h-[36px] rounded-md bg-[#21262d] hover:bg-[#30363d] border border-[#30363d] text-[#c9d1d9] flex items-center gap-1.5 transition cursor-pointer touch-manipulation"
                  >
                    {copiedSection === 'handoff-report' ? <Check className="w-3.5 h-3.5 text-[#3fb950]" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSection === 'handoff-report' ? 'Copied' : 'Export Report'}</span>
                  </button>
                </div>

                <div className="p-4 rounded-xl bg-[#161b22] border border-[#30363d] space-y-3 font-sans">
                  <div className="flex items-center gap-2 text-[#3fb950] font-mono text-xs font-semibold">
                    <CheckCircle2 className="w-4 h-4" /> Sample Handoff Summary Preview
                  </div>

                  <div className="space-y-2 text-xs text-[#c9d1d9] leading-relaxed">
                    <div className="flex items-start gap-2">
                      <span className="text-[#3fb950] font-bold">✓</span>
                      <span><strong>Repository Layout:</strong> Summarizes routes, manifests, and recent git commits (sample preview).</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="text-[#3fb950] font-bold">✓</span>
                      <span><strong>Dependency Lookup:</strong> Checks parsed manifests against OSV.dev advisories; unexecuted tests/scans are marked NOT RUN.</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="text-[#3fb950] font-bold">✓</span>
                      <span><strong>License Metadata:</strong> Reports SPDX identifiers found in repository files when present.</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="text-[#3fb950] font-bold">✓</span>
                      <span><strong>AI Rule Files:</strong> Exports .cursor/rules/*.mdc, CLAUDE.md, and AGENTS.md for handoff continuity.</span>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
