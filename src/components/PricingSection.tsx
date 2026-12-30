'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, ShieldCheck, Users, Clock, Sparkles } from 'lucide-react';

export default function PricingSection() {
  // Default toggle state is Annual (true) — preview only; billing remains disabled until launch
  const [isAnnual, setIsAnnual] = useState<boolean>(true);

  return (
    <section id="pricing" className="flex flex-col items-center justify-center w-full max-w-6xl mx-auto px-4 sm:px-6 py-28 md:py-36 bg-[#030303] text-zinc-100 selection:bg-amber-400 selection:text-black">
      <div className="w-full flex flex-col items-center justify-center">

        {/* Section Header */}
        <div className="w-full max-w-3xl mx-auto flex flex-col items-center text-center mb-12">
          <div className="w-full flex justify-center mb-4">
            <div className="w-fit inline-flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-full bg-zinc-900/90 text-xs font-mono text-amber-300 border border-zinc-800 shadow-[0_0_20px_rgba(251,191,36,0.08)]">
              <Sparkles className="w-3.5 h-3.5 text-amber-300" /> Paid Plans Coming Soon • No Public Free Plan
            </div>
          </div>
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-extrabold tracking-tight mb-4 text-white leading-tight text-center">
            Simple, Transparent Plans.{' '}
            <span className="font-serif italic font-normal text-amber-300">Build Faster.</span>
          </h2>
          <p className="text-zinc-400 text-sm sm:text-base leading-relaxed text-center max-w-xl mx-auto">
            AI-powered repository analysis with clear monthly AI usage allowances. Final pricing and usage limits will be published when billing launches.
          </p>
        </div>

        {/* Billing Cycle Preview Toggle */}
        <div className="w-full max-w-xs mx-auto min-h-11 relative flex justify-center items-center mb-16 z-20 px-1">
          <div className="relative inline-flex items-center h-11 p-1 rounded-full bg-zinc-900/90 border border-zinc-800 shadow-xl font-mono text-[11px] sm:text-xs select-none touch-manipulation flex-nowrap shrink-0 max-w-full">
            <button
              type="button"
              onClick={() => setIsAnnual(false)}
              className={`relative z-10 h-9 px-2.5 sm:px-4 rounded-full font-bold transition-colors duration-200 cursor-pointer touch-manipulation flex items-center justify-center whitespace-nowrap min-h-[36px] ${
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
              <span className="relative z-10">Monthly</span>
            </button>

            <button
              type="button"
              onClick={() => setIsAnnual(true)}
              className={`relative z-10 h-9 px-2.5 sm:px-4 rounded-full font-bold transition-colors duration-200 cursor-pointer touch-manipulation flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap min-h-[36px] ${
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
              <span className="relative z-10">Annual</span>
            </button>
          </div>
        </div>

        {/* Three Planned Paid Tiers (Starter / Pro / Team — Positioning Only, Billing Disabled) */}
        <div className="w-full max-w-6xl mx-auto mb-16">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 md:gap-8 items-stretch justify-center w-full text-left">

            {/* Card 1: Starter */}
            <div className="p-5 sm:p-8 rounded-3xl bg-zinc-950/60 flex flex-col justify-between space-y-6 sm:space-y-8 border border-zinc-800 hover:border-zinc-700 transition-all duration-300">
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h3 className="text-xl sm:text-2xl font-bold text-white font-mono">Starter</h3>
                  <span className="px-3 py-1 rounded-md bg-zinc-800/80 text-zinc-300 text-xs font-mono font-bold shrink-0 border border-zinc-700">
                    Individuals
                  </span>
                </div>

                <div className="flex items-baseline gap-2 mb-1">
                  <span className="text-2xl sm:text-3xl font-extrabold text-white font-mono">
                    Pricing Announced at Launch
                  </span>
                </div>

                <p className="text-xs font-mono text-zinc-400 mb-4 min-h-[1.25rem]">
                  {isAnnual ? 'Annual billing cycle (planned)' : 'Monthly billing cycle (planned)'}
                </p>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed mb-4">
                  For individual developers generating structured repository context and clear AI coding instructions.
                </p>

                <div className="h-px bg-zinc-800/80 my-4 sm:my-6" />

                <ul className="space-y-2.5 sm:space-y-3.5 text-xs sm:text-sm text-zinc-300 font-mono leading-relaxed">
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> AI-powered repository analysis
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Monthly AI usage allowance
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Core repository insights
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> CLAUDE.md and AGENTS.md generation
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Standard repository limits
                  </li>
                </ul>

                <div className="mt-5 pt-3.5 border-t border-zinc-800/80 text-xs font-mono text-zinc-400 flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <span>Billing is not yet active</span>
                </div>
              </div>

              <div
                aria-disabled="true"
                className="w-full min-h-[44px] py-3.5 rounded-xl bg-zinc-900 border border-zinc-700 text-zinc-300 text-center font-mono text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-default select-none"
              >
                <Clock className="w-4 h-4" /> Coming Soon
              </div>
            </div>

            {/* Card 2: Pro */}
            <div className="p-5 sm:p-8 rounded-3xl bg-gradient-to-b from-zinc-900/40 to-black flex flex-col justify-between space-y-6 sm:space-y-8 border border-amber-400/30 shadow-[0_0_20px_rgba(24,24,27,0.5)] relative transition-all duration-300">
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h3 className="text-xl sm:text-2xl font-bold text-white font-mono">Pro</h3>
                  <span className="px-3 py-1 rounded-md bg-amber-400/10 text-amber-300 text-xs font-mono font-bold shrink-0 border border-amber-400/30">
                    Power Users
                  </span>
                </div>

                <div className="flex items-baseline gap-2 mb-1">
                  <span className="text-2xl sm:text-3xl font-extrabold text-white font-mono">
                    Pricing Announced at Launch
                  </span>
                </div>

                <p className="text-xs font-mono text-amber-400/90 mb-4 min-h-[1.25rem]">
                  {isAnnual ? 'Annual billing cycle (planned)' : 'Monthly billing cycle (planned)'}
                </p>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed mb-4">
                  For active developers working across larger repositories who need greater analysis capacity.
                </p>

                <div className="h-px bg-zinc-800/80 my-4 sm:my-6" />

                <ul className="space-y-2.5 sm:space-y-3.5 text-xs sm:text-sm text-zinc-200 font-mono leading-relaxed">
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" /> Everything in Starter
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" /> Higher monthly AI usage allowance
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" /> Advanced AI analysis (planned)
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" /> Larger repository support (planned)
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" /> Higher concurrent analysis capacity (planned)
                  </li>
                </ul>

                <div className="mt-5 pt-3.5 border-t border-zinc-800/80 text-xs font-mono text-zinc-400 flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Billing is not yet active</span>
                </div>
              </div>

              <div
                aria-disabled="true"
                className="w-full min-h-[44px] py-3.5 rounded-xl bg-zinc-900 border border-amber-400/30 text-amber-300 text-center font-mono text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-default select-none"
              >
                <Clock className="w-4 h-4" /> Coming Soon
              </div>
            </div>

            {/* Card 3: Team */}
            <div className="p-5 sm:p-8 rounded-3xl bg-zinc-950/60 flex flex-col justify-between space-y-6 sm:space-y-8 border border-zinc-900 hover:border-zinc-800 transition-all duration-300">
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h3 className="text-xl sm:text-2xl font-bold text-white font-mono">Team</h3>
                  <span className="px-3 py-1 rounded-md bg-emerald-500/10 text-emerald-300 text-xs font-mono font-bold shrink-0 border border-emerald-500/30">
                    Development Teams
                  </span>
                </div>

                <div className="flex items-baseline gap-2 mb-1">
                  <span className="text-2xl sm:text-3xl font-extrabold text-white font-mono">
                    Pricing Announced at Launch
                  </span>
                </div>

                <p className="text-xs font-mono text-emerald-400/90 mb-4 min-h-[1.25rem]">
                  {isAnnual ? 'Annual billing cycle (planned)' : 'Monthly billing cycle (planned)'}
                </p>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed mb-4">
                  For engineering teams and agencies coordinating repository context across shared projects.
                </p>

                <div className="h-px bg-zinc-800/80 my-4 sm:my-6" />

                <ul className="space-y-2.5 sm:space-y-3.5 text-xs sm:text-sm text-zinc-300 font-mono leading-relaxed">
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Everything in Pro
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Shared team usage allowance (planned)
                  </li>
                  <li className="flex items-center gap-3 font-semibold text-white">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Multiple team members (planned)
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Centralized usage visibility (planned)
                  </li>
                  <li className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> Team-level usage controls (planned)
                  </li>
                </ul>

                <div className="mt-5 pt-3.5 border-t border-zinc-800/80 text-xs font-mono text-zinc-400 flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Team controls launch with billing</span>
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

        {/* Done-For-You (DFY) Setup Add-On (Planned Post-Launch) */}
        <div id="dfy-setup" className="w-full max-w-4xl mx-auto rounded-2xl bg-zinc-950/80 border border-zinc-900 hover:border-zinc-800 p-8 flex flex-col md:flex-row items-center justify-between gap-8 text-left shadow-2xl mb-14 relative overflow-hidden transition-all duration-300 scroll-mt-28">
          <div className="space-y-3 max-w-xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-400/10 text-amber-300 text-[11px] font-mono font-bold border border-amber-400/30">
              <Users className="w-3.5 h-3.5 text-amber-400" /> Done-For-You Team Onboarding (Planned)
            </div>
            <h3 className="text-xl sm:text-2xl font-extrabold text-white font-mono">
              Need Guided Setup for Your Team?
            </h3>
            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed font-sans">
              Optional guided implementation to configure repository context files and local MCP workflows for your team.
            </p>
          </div>

          <div className="flex flex-col items-center md:items-end gap-3 shrink-0 w-full md:w-auto">
            <div className="text-center md:text-right">
              <div className="text-xl sm:text-2xl font-bold text-white font-mono">
                One-Time Add-On
              </div>
              <span className="text-[11px] text-zinc-500 font-mono">Pricing announced at launch</span>
            </div>

            <div
              aria-disabled="true"
              className="w-full md:w-auto min-h-[44px] px-7 py-3 rounded-xl bg-zinc-900 border border-amber-400/30 text-amber-300 text-xs sm:text-sm font-bold font-mono flex items-center justify-center gap-2 cursor-default select-none"
            >
              <Clock className="w-4 h-4" /> Coming Soon
            </div>
          </div>
        </div>

        {/* Paid-Only & Usage Transparency Notice */}
        <div className="w-full max-w-4xl mx-auto rounded-2xl bg-zinc-950 border border-zinc-900 p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 text-left shadow-2xl">
          <div className="flex items-center gap-4">
            <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800 shrink-0">
              <ShieldCheck className="w-6 h-6 text-amber-400" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-white font-mono uppercase tracking-wider flex items-center gap-2">
                Subscription Plans &amp; AI Usage Credits Coming Soon
              </h4>
              <p className="text-xs text-zinc-400 font-mono mt-1 leading-relaxed">
                Hosted AI-powered repository analysis will require an active paid plan and available AI usage credits once billing launches. Pre-paid additional AI usage credits and exact monthly usage allowances will be published prior to checkout activation.
              </p>
            </div>
          </div>
        </div>

      </div>
    </section>
  );
}
