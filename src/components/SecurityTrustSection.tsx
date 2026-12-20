import { ShieldCheck, Lock, EyeOff, FileText, CheckCircle2, AlertTriangle, Scale } from 'lucide-react';

export default function SecurityTrustSection() {
  const securityPillars = [
    {
      icon: <Lock className="w-5 h-5 text-emerald-400" />,
      title: 'Transient Repo Tree & Manifest Parsing',
      description: 'Public file trees and manifests are parsed on demand at the edge without cloning full source archives to persistent disk.',
    },
    {
      icon: <EyeOff className="w-5 h-5 text-cyan-400" />,
      title: '12-Hour Sanitized Cache & Explicit Saves',
      description: 'Redacted analysis summaries cache for 12 hours (cache_store). Account workspaces are saved only when you click Save, and are never used to train models.',
    },
    {
      icon: <ShieldCheck className="w-5 h-5 text-indigo-400" />,
      title: 'Secret & .env Sanitization',
      description: 'Best-effort regex scanning applies 16 redaction rules covering API keys, tokens, private keys, and .env assignments before AI synthesis or caching.',
    },
    {
      icon: <AlertTriangle className="w-5 h-5 text-amber-400" />,
      title: 'Google OSV.dev CVE Boundary Audits',
      description: 'Parsed manifests are audited against Google’s open vulnerability database (OSV.dev) to flag known dependency risks.',
    },
    {
      icon: <Scale className="w-5 h-5 text-purple-400" />,
      title: 'SPDX License Compliance Guardrails',
      description: 'Detects repository SPDX licenses (MIT, Apache-2.0, GPL-3.0, AGPL) and notes distribution guardrails in your context rules.',
    },
    {
      icon: <FileText className="w-5 h-5 text-teal-400" />,
      title: 'Read-Only Public GitHub Access',
      description: 'OAuth sign-in requests minimal read:user identity only. Export generated rules or write them locally via CLI so you stay in full control.',
    },
  ];

  return (
    <section id="security" className="flex flex-col items-center justify-center w-full max-w-6xl mx-auto px-4 sm:px-6 py-28 md:py-36 bg-black text-white">
      <div className="w-full flex flex-col items-center justify-center">
        
        {/* Header */}
        <div className="w-full max-w-3xl mx-auto flex flex-col items-center text-center mb-20">
          <div className="w-full flex justify-center mb-6">
            <div className="w-fit inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-white/[0.04] text-xs font-mono text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5" /> Security & Governance
            </div>
          </div>
          <h2 className="text-3xl sm:text-5xl font-extrabold tracking-tight mb-6 text-white leading-tight text-center">
            Transparent, Read-Only &amp;{' '}
            <span className="font-serif italic font-normal text-white/80">Secret-Scrubbed.</span>
          </h2>
          <p className="text-white/60 text-base sm:text-lg leading-relaxed text-center">
            Built from the ground up for strict privacy, read-only repository analysis, Google OSV.dev vulnerability detection, and zero lock-in.
          </p>
        </div>

        {/* Security Cards Grid */}
        <div className="w-full max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 text-left">
          {securityPillars.map((item, idx) => (
            <div
              key={idx}
              className="p-7 rounded-2xl bg-white/[0.02] space-y-4 shadow-2xl relative overflow-hidden group hover:bg-white/[0.04] transition-all duration-300 border border-white/5 hover:border-white/15"
            >
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                  {item.icon}
                </div>
                <h3 className="text-base font-bold text-white font-mono">{item.title}</h3>
              </div>

              <p className="text-xs text-white/70 font-sans leading-relaxed">
                {item.description}
              </p>

              <div className="pt-2 text-[11px] font-mono text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" /> Built-in Guardrail
              </div>
            </div>
          ))}
        </div>

      </div>
    </section>
  );
}
