import Link from 'next/link';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import { ShieldCheck, Lock, EyeOff, Server, ArrowLeft } from 'lucide-react';
import { SUPPORT_EMAIL } from '@/lib/config';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy | GitContextGen',
  description: 'GitContextGen privacy commitments: transient source analysis, 12-hour database result caching, secret scrubbing, and local-first MCP memory.',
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
                Last updated: December 19, 2026 • Effective immediately
              </p>
            </div>
          </div>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono flex items-center gap-2">
              <EyeOff className="w-4 h-4 text-cyan-400" /> 1. Data Processing, Caching &amp; Persistence
            </h2>
            <p>
              GitContextGen processes public GitHub repositories by fetching repository manifests, file tree topology, README files, and recent commit metadata to synthesize structured context rules (<code className="text-cyan-300">CLAUDE.md</code>, <code className="text-cyan-300">.cursorrules</code>, <code className="text-cyan-300">AGENTS.md</code>).
            </p>
            <ul className="list-disc pl-6 space-y-1.5 text-xs text-zinc-400 font-mono">
              <li><strong>12-Hour Analysis Cache:</strong> Computed repository analysis results are cached for 12 hours in our database (<code className="text-zinc-300">cache_store</code>) to avoid redundant upstream API requests. Browser <code className="text-zinc-300">sessionStorage</code> may also hold public analysis results for up to 1 hour (cleared on tab close or sign-out).</li>
              <li><strong>Saved Workspaces &amp; Cloud Memory:</strong> When signed in, workspaces you save (<code className="text-zinc-300">projects</code>, <code className="text-zinc-300">doc_assets</code>), Second Brain memories (<code className="text-zinc-300">project_memories</code>), and SHA-256 hashed MCP bearer tokens (<code className="text-zinc-300">user_mcp_tokens</code>) persist in your account database until you delete or revoke them.</li>
              <li><strong>Remote MCP Endpoint:</strong> Requests to <code className="text-cyan-300">/api/mcp</code> authenticate using your revocable Bearer token (only its SHA-256 hash is stored server-side) or same-origin signed-in session.</li>
              <li><strong>GitHub OAuth Scope:</strong> Authentication requests only <code className="text-cyan-300">read:user</code> (profile identity). We do not request private repository access or repository write permissions during sign-in.</li>
              <li><strong>No Model Training:</strong> We do not clone full repositories to persistent disk archives, nor do we use your data to train ML models.</li>
            </ul>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-400" /> 2. Automated Secret Scrubbing
            </h2>
            <p>
              Prior to passing structural signatures or code manifests through deterministic parsers or AI synthesis, our web sanitizer applies 16 best-effort regex redaction rules (and the local CLI/MCP sanitizer applies 16 rules including bare database connection URIs and Bearer headers):
            </p>
            <ul className="list-disc pl-6 space-y-1 text-xs text-zinc-400 font-mono">
              <li>Stripe Live &amp; Test Keys, Dodo Keys &amp; Resend API Keys</li>
              <li>AWS Access Key IDs &amp; Env Credential Assignments (incl. <code className="text-zinc-300">DATABASE_URL=</code>)</li>
              <li>GitHub Tokens &amp; Personal Access Tokens (PATs)</li>
              <li>OpenAI, Anthropic, DeepSeek &amp; Google API Keys, Slack Tokens &amp; Signed JWTs</li>
              <li>Private Key blocks &amp; SSH Keys (plus <code className="text-zinc-300">postgres://</code>/<code className="text-zinc-300">mongodb://</code> URIs and Bearer headers in local CLI/MCP)</li>
            </ul>
            <p>
              Any matched string is replaced with a placeholder (such as <code className="text-rose-400 font-mono">[REDACTED_AWS_KEY]</code>, <code className="text-rose-400 font-mono">[REDACTED_GITHUB_TOKEN]</code>, or <code className="text-rose-400 font-mono">[REDACTED_SECRET]</code>) before downstream processing occurs.
            </p>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono flex items-center gap-2">
              <Server className="w-4 h-4 text-indigo-400" /> 3. Local-First SQLite MCP Memory
            </h2>
            <p>
              Our local Model Context Protocol (MCP) server stores memory on your machine at <code className="text-indigo-300 font-mono">.gitcontextgen/memory.db</code> using Node&apos;s SQLite driver (with atomic JSON fallback if unavailable). Optional cloud project memories saved through the web dashboard or <code className="text-indigo-300 font-mono">/api/mcp</code> are stored in your Supabase account scoped to your user ID and repository key.
            </p>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono">
              4. Third-Party Infrastructure &amp; Processors
            </h2>
            <p>
              Depending on the features used, limited request metadata or redacted repository summaries are processed by:
            </p>
            <ul className="list-disc pl-6 space-y-1 text-xs text-zinc-400 font-mono">
              <li><strong>GitHub:</strong> OAuth user authentication (<code className="text-zinc-300">read:user</code>) and public repository metadata retrieval.</li>
              <li><strong>DeepSeek:</strong> Optional AI architectural synthesis using sanitized, token-capped AST summaries.</li>
              <li><strong>Supabase:</strong> Authentication sessions, saved workspaces, cloud project memories, hashed MCP tokens, and 12-hour analysis cache storage.</li>
              <li><strong>Cloudflare:</strong> Edge hosting, request routing, and Turnstile bot verification.</li>
              <li><strong>Upstash Redis (when configured):</strong> Distributed rate limiting, budget counters, and LLM output caching.</li>
              <li><strong>Google OSV.dev:</strong> Public dependency package names and versions for CVE vulnerability lookups.</li>
              <li><strong>Kroki.io &amp; QuickChart.io:</strong> Deflated Mermaid architecture diagrams and readiness scorecard metrics when diagram/chart URLs are loaded.</li>
              <li><strong>Resend (when enabled):</strong> Transactional release notification email delivery if changelog subscriptions are active.</li>
              <li><strong>Dodo Payments (post-MVP when enabled):</strong> Payment checkout and subscription billing; GitContextGen never stores card numbers or bank details.</li>
            </ul>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono">
              5. Contact &amp; Data Deletion Requests
            </h2>
            <p>
              You can delete saved project workspaces directly from your dashboard at any time. For account metadata or deletion requests,{' '}
              {SUPPORT_EMAIL ? (
                <>
                  email us at{' '}
                  <a href={`mailto:${SUPPORT_EMAIL}`} className="text-cyan-400 underline underline-offset-4">
                    {SUPPORT_EMAIL}
                  </a>
                  .
                </>
              ) : (
                <>please contact the site administrator via our official support channel.</>
              )}
            </p>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
}
