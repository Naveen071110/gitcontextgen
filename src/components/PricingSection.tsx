'use client';

import { useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { CheckCircle2, ArrowRight, Zap, ShieldCheck, Users, Clock } from 'lucide-react';

export default function PricingSection() {
  // Default toggle state is Annual (true)
  const [isAnnual, setIsAnnual] = useState<boolean>(true);

  // Free MVP launch tier + planned post-launch paid tiers (payments gated until launch phase 2)
  const freeMonthly = 0;

  const proMonthly = 24;
  const proAnnualMonthly = 19;
  const proAnnualBilled = 228;

  const agencyMonthly = 79;
  const agencyAnnualMonthly = 59;
  const agencyAnnualBilled = 708;

  return (
    <section id="pricing" className="flex flex-col items-center justify-center w-full max-w-6xl mx-auto px-4 sm:px-6 py-28 md:py-36 bg-[#030303] text-zinc-100 selection:bg-amber-400 selection:text-black">
      <div className="w-full flex flex-col items-center justify-center">
        
        {/* Section Header */}
        <div className="w-full max-w-3xl mx-auto flex flex-col items-center text-center mb-12">
          <div className="w-full flex justify-center mb-4">
            <div className="w-fit inline-flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-full bg-zinc-900/90 text-xs font-mono text-emerald-400 border border-zinc-800 shadow-[0_0_20px_rgba(16,185,129,0.08)]">
              <Zap className="w-3.5 h-3.5 text-emerald-400" /> Free MVP Access Active • Paid Plans Coming Soon
            </div>
          </div>
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-extrabold tracking-tight mb-4 text-white leading-tight text-center">
            Simple, Transparent Plans.{' '}
            <span className="font-serif italic font-normal text-amber-300">Build Faster.</span>
          </h2>
          <p className="text-zinc-400 text-sm sm:text-base leading-relaxed text-center max-w-xl mx-auto">
            Zero token waste. Eliminate context debt with instant local MCP servers and unified AI rule orchestration.
          </p>
        </div>

        {/* Step 3: Fixed-Dimension Proportional Flex Toggle Container (Enforces non-wrapping symmetry) */}
        <div className="w-full max-w-xs mx-auto h-11 relative flex justify-center items-center mb-16 z-20">
          <div className="relative inline-flex items-center h-11 p-1 rounded-full bg-zinc-900/90 border border-zinc-800 shadow-xl font-mono text-xs select-none touch-manipulation flex-nowrap shrink-0">
            {/* Monthly Button */}
            <button
              type="button"
              onClick={() => setIsAnnual(false)}
              className={`relative z-10 h-9 px-4 rounded-full font-bold transition-colors duration-200 cursor-pointer touch-manipulation flex items-center justify-center whitespace-nowrap min-h-[36px] ${
                !isAnnual ? 'text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {!isAnnual && (
                <motion.div
                  layoutId="pricing-active-pill"
                  className="absolute inset-0 rounded-full bg-zinc-100 shadow-md"
                  transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                />
              )}
              <span className="relative z-10">Billed Monthly</span>
            </button>

            {/* Billed Annually Button */}
            <button
              type="button"
              onClick={() => setIsAnnual(true)}
              className={`relative z-10 h-9 px-4 rounded-full font-bold transition-colors duration-200 cursor-pointer touch-manipulation flex items-center justify-center gap-1.5 whitespace-nowrap min-h-[36px] ${
                isAnnual ? 'text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {isAnnual && (
                <motion.div
                  layoutId="pricing-active-pill"
                  className="absolute inset-0 rounded-full bg-zinc-100 shadow-md"
                  transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                />
              )}
              <span className="relative z-10">Billed Annually</span>
              <span className={`relative z-10 px-1.5 py-0.5 rounded-full text-[9px] font-extrabold uppercase transition-colors ${
                isAnnual ? 'bg-amber-400 text-zinc-950' : 'bg-amber-400/20 text-amber-300'
              }`}>
                -25%
              </span>
            </button>
          </div>
        </div>

        {/* Step 4: Three High-Converting B2B Pricing Cards */}
        <div className="w-full max-w-6xl mx-auto mb-16">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 md:gap-8 items-stretch justify-center w-full text-left">
            
            {/* Card 1: Free Tier (Active MVP Launch Plan) */}
            <div className="p-5 sm:p-8 rounded-3xl bg-zinc-950/60 flex flex-col justify-between space-y-6 sm:space-y-8 border border-emerald-500/40 hover:border-emerald-500/60 transition-all duration-300">
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h3 className="text-xl sm:text-2xl font-bold text-white font-mono">Free Sandbox</h3>
                  <span className="px-3 py-1 rounded-md bg-emerald-500/15 text-emerald-300 text-xs font-mono font-bold shrink-0 border border-emerald-500/30">
                    Active Now
                  </span>
                </div>
                
                <div className="flex items-baseline gap-2 mb-1">
                  <span className="text-4xl sm:text-5xl font-extrabold text-white">
                    ${freeMonthly}
                  </span>
                  <span className="text-xs sm:text-sm font-normal text-zinc-400">/month</span>
                </div>
                
                <p className="text-xs font-mono text-emerald-400/90 mb-4 min-h-[1.25rem]">
                  Free MVP access — no credit card required
                </p>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed mb-4">
                  For solo developers and builders wanting clean, structured AI context files on demand.
                </p>
                
                <div className="h-px bg-zinc-800/80 my-4 sm:my-6" />
                
                <ul className="space-y-2.5 sm:space-y-3.5 text-xs sm:text-sm text-zinc-300 font-mono leading-relaxed">
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> 1 Active Saved Workspace + Public Sandbox
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Unified CLAUDE.md, .cursorrules &amp; AGENTS.md
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Automatic AST Tech Stack Detection
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Local Heuristic Analysis Engine
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Free Local Stdio MCP Server &amp; SQLite Memory
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Basic Mermaid.js Architecture Diagrams
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Non-Coder Step-by-Step Workflow Guide
                  </li>
                </ul>
              </div>

              <Link
                href="/#hero"
                className="w-full min-h-[44px] py-3.5 rounded-xl bg-zinc-100 hover:bg-white active:scale-[0.99] text-zinc-950 text-center font-mono text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-2 shadow-lg cursor-pointer touch-manipulation"
              >
                Start Free Sandbox <ArrowRight className="w-4 h-4" />
              </Link>
            </div>

            {/* Card 2: Pro Builder (For Elite Freelancers & Power Users) — Refined Razor-Thin Highlight */}
            <div className="p-5 sm:p-8 rounded-3xl bg-gradient-to-b from-zinc-900/40 to-black flex flex-col justify-between space-y-6 sm:space-y-8 border border-zinc-700/80 shadow-[0_0_20px_rgba(24,24,27,0.5)] relative transition-all duration-300">
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h3 className="text-xl sm:text-2xl font-bold text-white font-mono">Pro Builder</h3>
                  <span className="px-3 py-1 rounded-md bg-amber-400/10 text-amber-300 text-xs font-mono font-bold shrink-0 border border-amber-400/30">
                    Elite Freelancers
                  </span>
                </div>
                
                <div className="flex items-baseline gap-2 mb-1">
                  <span className="text-4xl sm:text-5xl font-extrabold text-white">
                    ${isAnnual ? proAnnualMonthly : proMonthly}
                  </span>
                  <span className="text-xs sm:text-sm font-normal text-zinc-400">/month</span>
                </div>
                
                <p className="text-xs font-mono text-amber-400/90 mb-4 min-h-[1.25rem]">
                  {isAnnual ? `Billed $${proAnnualBilled} annually (Save $60)` : 'Billed monthly, cancel anytime'}
                </p>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed mb-4">
                  For professional developers using Cursor Composer, Claude Code CLI, and Windsurf on production apps.
                </p>
                
                <div className="h-px bg-zinc-800/80 my-4 sm:my-6" />
                
                <ul className="space-y-2.5 sm:space-y-3.5 text-xs sm:text-sm text-zinc-200 font-mono leading-relaxed">
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" /> Everything in Free Sandbox
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" /> Up to 5 Saved Cloud Workspaces (Planned)
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" /> Higher Cloud Memory &amp; Remote MCP Limits (Planned)
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Priority Queue for AI-Enhanced Analysis (Planned)
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" /> 150 AI-Enhanced Analyses / month (Planned)
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" /> Bidirectional CLAUDE.md &amp; .mdc Sync
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" /> 12-Hour Analysis Cache (Lower API Churn)
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" /> Automated OSV.dev Vulnerability Audits &amp; SPDX
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" /> Kroki Vector SVG Architecture Exports
                  </li>
                </ul>

                <div className="mt-5 pt-3.5 border-t border-zinc-800/80 text-xs font-mono text-zinc-400 flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Paid billing launches post-MVP</span>
                </div>
              </div>

              <div
                aria-disabled="true"
                className="w-full min-h-[44px] py-3.5 rounded-xl bg-zinc-900 border border-amber-400/30 text-amber-300 text-center font-mono text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-default select-none"
              >
                <Clock className="w-4 h-4" /> Coming Soon
              </div>
            </div>

            {/* Card 3: Agency Team (For Dev Agencies & WordPress Shops) */}
            <div className="p-5 sm:p-8 rounded-3xl bg-zinc-950/60 flex flex-col justify-between space-y-6 sm:space-y-8 border border-zinc-900 hover:border-zinc-800 transition-all duration-300">
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h3 className="text-xl sm:text-2xl font-bold text-white font-mono">Agency Team</h3>
                  <span className="px-3 py-1 rounded-md bg-emerald-500/10 text-emerald-300 text-xs font-mono font-bold shrink-0 border border-emerald-500/30">
                    WordPress & Agencies
                  </span>
                </div>
                
                <div className="flex items-baseline gap-2 mb-1">
                  <span className="text-4xl sm:text-5xl font-extrabold text-white">
                    ${isAnnual ? agencyAnnualMonthly : agencyMonthly}
                  </span>
                  <span className="text-xs sm:text-sm font-normal text-zinc-400">/month</span>
                </div>
                
                <p className="text-xs font-mono text-emerald-400/90 mb-4 min-h-[1.25rem]">
                  {isAnnual ? `Billed $${agencyAnnualBilled} annually (Save $240)` : 'Billed monthly, cancel anytime'}
                </p>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed mb-4">
                  For software agencies managing dozens of client projects, microservices, and WordPress architectures.
                </p>
                
                <div className="h-px bg-zinc-800/80 my-4 sm:my-6" />
                
                <ul className="space-y-2.5 sm:space-y-3.5 text-xs sm:text-sm text-zinc-300 font-mono leading-relaxed">
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Everything in Pro Builder
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Unlimited Public Repositories (Private Repos Coming Soon)
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" /> Higher AI-Enhanced Analysis Quotas (Planned)
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Branded Executive Client Handover (.xlsx &amp; Web)
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" /> Shared Team Memory Sync (Roadmap)
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Pre-Configured WordPress AI Presets (WPCS &amp; DB)
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Multi-Agent Context Splitting (Subagents)
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Context Drift &amp; Orphaned Ref Audits
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Dedicated Cache &amp; Priority Support (Planned)
                  </li>
                </ul>

                <div className="mt-5 pt-3.5 border-t border-zinc-800/80 text-xs font-mono text-zinc-400 flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Agency workspaces launch post-MVP</span>
                </div>
              </div>

              <div
                aria-disabled="true"
                className="w-full min-h-[44px] py-3.5 rounded-xl bg-zinc-900 border border-zinc-700 text-center font-mono text-xs sm:text-sm text-zinc-300 font-bold flex items-center justify-center gap-2 cursor-default select-none"
              >
                <Clock className="w-4 h-4" /> Coming Soon
              </div>
            </div>


          </div>
        </div>

        {/* Step 5: Done-For-You (DFY) Setup Add-On (Planned Post-MVP) */}
        <div id="dfy-setup" className="w-full max-w-4xl mx-auto rounded-2xl bg-zinc-950/80 border border-zinc-900 hover:border-zinc-800 p-8 flex flex-col md:flex-row items-center justify-between gap-8 text-left shadow-2xl mb-14 relative overflow-hidden transition-all duration-300 scroll-mt-28">
          <div className="space-y-3 max-w-xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-400/10 text-amber-300 text-[11px] font-mono font-bold border border-amber-400/30">
              <Users className="w-3.5 h-3.5 text-amber-400" /> Done-For-You Team Integration Pack
            </div>
            <h3 className="text-xl sm:text-2xl font-extrabold text-white font-mono">
              Need Us to Configure Everything For You?
            </h3>
            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed font-sans">
              Our core engineering team will hop on a 1-on-1 implementation call with your developers to audit your major repositories, optimize your custom context rules, and configure your local MCP servers for maximum token efficiency.
            </p>
          </div>

          <div className="flex flex-col items-center md:items-end gap-3 shrink-0 w-full md:w-auto">
            <div className="text-center md:text-right">
              <div className="text-3xl sm:text-4xl font-black text-white font-mono">
                $299
              </div>
              <span className="text-[11px] text-zinc-500 font-mono">One-Time Implementation Add-On</span>
            </div>
            
            <div
              aria-disabled="true"
              className="w-full md:w-auto min-h-[44px] px-7 py-3 rounded-xl bg-zinc-900 border border-amber-400/30 text-amber-300 text-xs sm:text-sm font-bold font-mono flex items-center justify-center gap-2 cursor-default select-none"
            >
              <Clock className="w-4 h-4" /> Coming Soon
            </div>
          </div>
        </div>

        {/* 100% Zero-Risk Guarantee */}
        <div className="w-full max-w-4xl mx-auto rounded-2xl bg-zinc-950 border border-zinc-900 p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 text-left shadow-2xl">
          <div className="flex items-center gap-4">
            <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800 shrink-0">
              <ShieldCheck className="w-6 h-6 text-amber-400" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-white font-mono uppercase tracking-wider flex items-center gap-2">
                Free Public Sandbox • Payments Coming Soon
              </h4>
              <p className="text-xs text-zinc-400 font-mono mt-1 leading-relaxed">
                Analyze public GitHub repositories for free during the MVP beta. Paid team tiers and hosted billing will launch separately after MVP validation.
              </p>
            </div>
          </div>
        </div>

      </div>
    </section>
  );
}
