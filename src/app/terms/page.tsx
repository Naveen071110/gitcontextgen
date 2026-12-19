import Link from 'next/link';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import { FileText, ArrowLeft, CheckCircle2, AlertCircle } from 'lucide-react';
import { APP_HOST, SUPPORT_EMAIL } from '@/lib/config';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Terms of Service | GitContextGen',
  description: 'GitContextGen terms of service, merchant billing terms with Dodo Payments, license grants, and acceptable usage policy.',
};

export default function TermsPage() {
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
            <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white font-mono">
                Terms of Service
              </h1>
              <p className="text-xs text-zinc-400 font-mono mt-1">
                Last updated: December 19, 2026 • Effective immediately
              </p>
            </div>
          </div>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" /> 1. Acceptance of Terms
            </h2>
            <p>
              By accessing GitContextGen (available at <code className="text-cyan-300">{APP_HOST}</code> or our official MCP tools), you agree to be bound by these Terms of Service and all applicable laws and regulations. If you do not agree with any of these terms, you are prohibited from using or accessing this service.
            </p>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" /> 2. License Grant &amp; Intellectual Property
            </h2>
            <p>
              GitContextGen grants you a revocable, non-exclusive, non-transferable license to access our platform, MCP servers, and CLI tools in accordance with your active tier (<code className="text-zinc-200 font-mono">FREE</code>, or paid tiers once available).
            </p>
            <p>
              Generated rule artifacts, architecture maps, and documentation dossiers (<code className="text-cyan-300">CLAUDE.md</code>, <code className="text-cyan-300">.cursorrules</code>, <code className="text-cyan-300">AGENTS.md</code>, executive <code className="text-emerald-300">.xlsx</code> workbooks) may be used freely by you, subject to any copyright or open-source license terms governing the underlying repository you analyzed.
            </p>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-400" /> 3. Subscriptions &amp; Billing Terms
            </h2>
            <p>
              <strong>Beta Status:</strong> Paid subscriptions and checkout are currently disabled during the public beta. When billing launches, payments, recurring subscriptions, and invoicing will be fulfilled by <strong>Dodo Payments</strong> under the following terms:
            </p>
            <ul className="list-disc pl-6 space-y-1 text-xs text-zinc-400 font-mono">
              <li><strong>Billing Cycles:</strong> Monthly subscriptions renew automatically every 30 days; annual subscriptions renew every 365 days until cancelled.</li>
              <li><strong>Cancellation:</strong> You may cancel your subscription at any time via your self-service Customer Billing Portal. Access remains active through the end of your prepaid period.</li>
              <li><strong>Refund Policy:</strong> If you are dissatisfied with a paid subscription within 14 days of purchase,{' '}
                {SUPPORT_EMAIL ? (
                  <>contact <a href={`mailto:${SUPPORT_EMAIL}`} className="text-cyan-400 underline">{SUPPORT_EMAIL}</a> for a full refund.</>
                ) : (
                  <>contact our support team via our official support channel for a full refund.</>
                )}
              </li>
            </ul>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" /> 4. Acceptable Use Policy
            </h2>
            <p>
              You agree not to misuse GitContextGen by attempting to:
            </p>
            <ul className="list-disc pl-6 space-y-1 text-xs text-zinc-400 font-mono">
              <li>Reverse engineer, bypass rate limiters, or tamper with license authentication keys.</li>
              <li>Analyze repositories containing malware, spyware, or malicious code designed to exploit host systems.</li>
              <li>Overload our infrastructure via automated botting or unauthenticated high-frequency scraping.</li>
            </ul>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono">
              5. Limitation of Liability
            </h2>
            <p>
              GitContextGen provides automated architectural context and code analysis on an &ldquo;as is&rdquo; basis. In no event shall GitContextGen or its contributors be liable for any indirect, incidental, or consequential damages resulting from the use of synthesized code rules or automated release deployments.
            </p>
          </section>

          <section className="space-y-4 text-sm text-zinc-300 leading-relaxed font-sans">
            <h2 className="text-lg font-bold text-white font-mono">
              6. Governing Law &amp; Inquiries
            </h2>
            <p>
              These terms are governed by the laws of India and applicable international digital commerce standards.{' '}
              {SUPPORT_EMAIL ? (
                <>For legal questions or support, email <a href={`mailto:${SUPPORT_EMAIL}`} className="text-cyan-400 underline underline-offset-4">{SUPPORT_EMAIL}</a>.</>
              ) : (
                <>For legal questions or support, please reach out through our official support channel.</>
              )}
            </p>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
}
