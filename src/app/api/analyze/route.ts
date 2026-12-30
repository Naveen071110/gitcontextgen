export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import { analyzeRepositoryAction } from '@/lib/actions';
import { isValidGitHubOwner, isValidGitHubRepo, withTimeout } from '@/lib/github';
import { createClient } from '@/lib/supabase/server';
import { isAuthorizedFounderTestUser } from '@/lib/env';

function generateRequestId(): string {
  return 'req_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
}

export async function GET() {
  const requestId = generateRequestId();
  return NextResponse.json(
    { error: 'Method Not Allowed. Use POST /api/analyze.', requestId },
    { status: 405, headers: { Allow: 'POST' } }
  );
}

export async function POST(req: Request) {
  const requestId = generateRequestId();
  try {
    // Strictly authenticate via server-side Supabase session BEFORE body parsing,
    // analysis, cache access, GitHub fetches, or AI calls. Never trust client-supplied identity.
    let verifiedUserId: string;
    try {
      const supabase = await createClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user || !user.id) {
        return NextResponse.json(
          { error: 'Unauthorized: Please sign in with GitHub to access AI analysis.', requestId },
          { status: 401 }
        );
      }
      verifiedUserId = user.id;
    } catch {
      return NextResponse.json(
        { error: 'Unauthorized: Authentication verification failed.', requestId },
        { status: 401 }
      );
    }

    if (!isAuthorizedFounderTestUser(verifiedUserId)) {
      return NextResponse.json(
        { error: 'Forbidden: AI analysis is currently restricted to authorized testing accounts.', requestId },
        { status: 403 }
      );
    }

    let body: Record<string, unknown> = {};
    try {
      const parsed = await req.json();
      body = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body', requestId }, { status: 400 });
    }

    let targetUrl =
      (typeof body.url === 'string' && body.url) ||
      (typeof body.repoUrl === 'string' && body.repoUrl) ||
      (typeof body.repo_url === 'string' && body.repo_url) ||
      null;
    if (!targetUrl && typeof body.owner === 'string' && typeof body.repo === 'string') {
      if (!isValidGitHubOwner(body.owner) || !isValidGitHubRepo(body.repo)) {
        return NextResponse.json(
          { error: 'Invalid GitHub owner or repository name.', requestId },
          { status: 400 }
        );
      }
      targetUrl = `https://github.com/${body.owner}/${body.repo}`;
    }
    if (!targetUrl) {
      return NextResponse.json(
        { error: 'Repository URL is required. Provide { "url": "https://github.com/owner/repo" }', requestId },
        { status: 400 }
      );
    }

    const forwarded = req.headers.get('x-forwarded-for');
    const userIp = forwarded
      ? forwarded.split(',')[0].trim()
      : req.headers.get('x-real-ip') || req.headers.get('cf-connecting-ip') || '127.0.0.1';
    const turnstileToken =
      req.headers.get('cf-turnstile-token') ||
      (typeof body.turnstileToken === 'string' ? body.turnstileToken : undefined);

    const result = await withTimeout(
      analyzeRepositoryAction(targetUrl, undefined, { userIp, turnstileToken }),
      35_000,
      'GitHub took too long to respond. Please try the analysis again.'
    );

    if (!result.success || !result.data) {
      const errStatus =
        result.status === 401 || result.status === 403 || result.status === 400
          ? result.status
          : 422;
      return NextResponse.json({ error: result.error || 'Failed to analyze repository', requestId, progress: 'failed' }, { status: errStatus });
    }

    return NextResponse.json({
      success: true,
      data: result.data,
      cached: result.cached,
      analysisEngine: result.data.analysisEngine || 'local',
      deepseekEnhanced: result.data.deepseekEnhanced || false,
      progress: 'complete',
      requestId,
    });
  } catch (err: unknown) {
    const e = err as { name?: string; status?: number; message?: string };
    const isTimeout =
      e?.name === 'TimeoutError' ||
      e?.status === 504 ||
      e?.message?.toLowerCase().includes('timed out') ||
      e?.message?.toLowerCase().includes('too long');

    const statusCode = isTimeout ? 504 : e?.status || 500;
    const errorMsg = isTimeout
      ? 'GitHub took too long to respond. Please try the analysis again.'
      : 'Internal server error during analysis';

    console.error(`[API /api/analyze] [${requestId}]`, err);
    return NextResponse.json({ error: errorMsg, requestId, progress: 'failed' }, { status: statusCode });
  }
}
