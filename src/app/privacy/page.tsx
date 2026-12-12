import Link from 'next/link';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import { ShieldCheck, Lock, EyeOff, Server, ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy | GitContextGen',
  description: 'GitContextGen privacy commitments: zero-retention code analysis, automated secret redaction, and local-first memory.',
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[#030303] text-zinc-100 flex flex-col font-sans selection:bg-amber-400 selection:text-black">
      <Navbar />

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-20 mt-12">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-xs font-mono text-zinc-400 hover:text-white transition-colors mb-8 group"
        >
          <ArrowLeft className="w-3.5 h-3.5 group-hover:-translate-x-1 transition-transform" />
          <span>Back to Sandbox</span>
        </Link>

        <div className="border border-white/10 rounded-2xl bg-[#0b0f19]/80 backdrop-blur-xl p-8 sm:p-12 shadow-2xl space-y-8">
          <div className="flex items-center gap-3 border-b border-white/10 pb-6">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white font-mono">
                Privacy Policy
              </h1>
              <p className="text-xs text-zinc-400 font-mono mt-1">
                Last updated: October 27, 2026 • Effective immediately
              </p>
            </div>
          </div>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono flex items-center gap-2">
              <EyeOff className="w-4 h-4 text-cyan-400" /> 1. Zero-Retention Code Philosophy
            </h2>
            <p>
              GitContextGen is engineered under a strict <strong>Zero-Retention</strong> architecture. When you analyze a public or private GitHub repository, our analysis engines process the repository manifests, file tree topology, and metadata in transient memory to extract architectural rules (<code className="text-cyan-300">CLAUDE.md</code>, <code className="text-cyan-300">.cursorrules</code>, <code className="text-cyan-300">AGENTS.md</code>).
            </p>
            <p>
              We do <strong>not</strong> clone your complete repository source files to permanent disk storage, nor do we use your proprietary codebase, intellectual property, or code logic to train public or proprietary machine learning models.
            </p>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-400" /> 2. Automated Secret Scrubbing
            </h2>
            <p>
              Prior to passing structural signatures or code manifests through deterministic parsers or LLM accelerators, our AST scanner applies deterministic regex redaction filters (<code className="text-amber-300">safeSanitizeSecrets</code>) targeting 12+ classes of high-entropy credentials:
            </p>
            <ul className="list-disc pl-6 space-y-1 text-xs text-zinc-400 font-mono">
              <li>Stripe Live &amp; Test Secret Keys</li>
              <li>AWS Access Key IDs &amp; Secret Access Keys</li>
              <li>GitHub Personal Access Tokens (PATs) &amp; OAuth Credentials</li>
              <li>OpenAI, Anthropic &amp; DeepSeek API Keys</li>
              <li>RSA, EC, OpenSSH, DSA &amp; PGP Private Key blocks</li>
              <li>Database Connection Strings (<code className="text-zinc-300">postgres://</code>, <code className="text-zinc-300">mongodb://</code>)</li>
            </ul>
            <p>
              Any identified secret is immediately replaced with <code className="text-rose-400 font-mono">[REDACTED_SECRET]</code> in memory before any downstream processing occurs.
            </p>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono flex items-center gap-2">
              <Server className="w-4 h-4 text-indigo-400" /> 3. Local-First SQLite MCP Memory
            </h2>
            <p>
              Our Model Context Protocol (MCP) server stores memory locally on your machine at <code className="text-indigo-300 font-mono">.gitcontextgen/memory.db</code> using a local SQLite driver. Your persistent agent memories, tool conventions, and architectural notes never leave your local development environment unless explicitly configured by your team.
            </p>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono">
              4. Payment Processing &amp; Billing
            </h2>
            <p>
              All billing transactions and subscriptions are securely processed by our merchant partner <strong>Dodo Payments</strong>. GitContextGen does not store or process your credit card numbers, CVVs, or primary bank details.
            </p>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono">
              5. Contact &amp; Data Deletion Requests
            </h2>
            <p>
              You may request immediate deletion of your account metadata and generated project snapshots at any time by emailing us at <a href="mailto:support@gitcontextgen.com" className="text-cyan-400 underline underline-offset-4">support@gitcontextgen.com</a>.
            </p>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
}
