export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import { analyzeRepositoryAction } from '@/lib/actions';
import { isValidGitHubOwner, isValidGitHubRepo, withTimeout } from '@/lib/github';
import { createClient } from '@/lib/supabase/server';
import { getUserSubscriptionDb } from '@/lib/db';
import { isTestHarnessEnabled } from '@/lib/env';

function generateRequestId(): string {
  return 'req_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
}

async function extractClientMetadata(req: Request, body?: any) {
  const forwarded = req.headers.get('x-forwarded-for');
  const userIp = forwarded
    ? forwarded.split(',')[0].trim()
    : req.headers.get('x-real-ip') || req.headers.get('cf-connecting-ip') || '127.0.0.1';
  const turnstileToken = req.headers.get('cf-turnstile-token') || body?.turnstileToken || undefined;

  let userId: string | undefined;
  let userTier: 'FREE' | 'STARTER' | 'PRO' | 'AGENCY' | undefined;

  if (!isTestHarnessEnabled()) {
    // Strictly ignore client-supplied userId / userTier whenever test harness is disabled (P1-2 Anti-Spoofing Guard)
    try {
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        userId = user.id;
        const sub = await getUserSubscriptionDb(user.id);
        userTier = (sub?.tier as 'FREE' | 'STARTER' | 'PRO' | 'AGENCY') || 'FREE';
      } else {
        userTier = 'FREE';
      }
    } catch {
      userTier = 'FREE';
    }
  } else {
    // In dev / test, allow fallback to client body values for integration test harnesses
    userId = body?.userId || undefined;
    userTier = body?.userTier || undefined;
    if (!userId) {
      try {
        const supabase = await createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          userId = user.id;
          const sub = await getUserSubscriptionDb(user.id);
          userTier = (sub?.tier as 'FREE' | 'STARTER' | 'PRO' | 'AGENCY') || 'FREE';
        }
      } catch {
        // Non-fatal fallback in test/dev
      }
    }
  }

  return { userIp, turnstileToken, userId, userTier };
}

export async function GET(req: Request) {
  const requestId = generateRequestId();
  try {
    const { searchParams } = new URL(req.url);
    const repoUrl = searchParams.get('url') || searchParams.get('repoUrl');
    const owner = searchParams.get('owner');
    const repo = searchParams.get('repo');
    const clientMeta = await extractClientMetadata(req);

    let targetUrl = repoUrl;
    if (!targetUrl && owner && repo) {
      if (!isValidGitHubOwner(owner) || !isValidGitHubRepo(repo)) {
        return NextResponse.json(
          { error: 'Invalid GitHub owner or repository name.', requestId },
          { status: 400 }
        );
      }
      targetUrl = `https://github.com/${owner}/${repo}`;
    }

    if (!targetUrl) {
      return NextResponse.json(
        { error: 'Missing repository target. Provide ?url=https://github.com/owner/repo or ?owner=...&repo=...', requestId },
        { status: 400 }
      );
    }

    const result = await withTimeout(
      analyzeRepositoryAction(targetUrl, undefined, clientMeta),
      35_000,
      'GitHub took too long to respond. Please try the analysis again.'
    );

    if (!result.success || !result.data) {
      return NextResponse.json({ error: result.error || 'Failed to analyze repository', requestId, progress: 'failed' }, { status: 422 });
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
  } catch (err: any) {
    const isTimeout =
      err?.name === 'TimeoutError' ||
      err?.status === 504 ||
      err?.message?.toLowerCase().includes('timed out') ||
      err?.message?.toLowerCase().includes('too long');

    const statusCode = isTimeout ? 504 : err?.status || 500;
    const errorMsg = isTimeout
      ? 'GitHub took too long to respond. Please try the analysis again.'
      : 'Internal server error during analysis';

    console.error(`[API /api/analyze] [${requestId}]`, err);
    return NextResponse.json({ error: errorMsg, requestId, progress: 'failed' }, { status: statusCode });
  }
}

export async function POST(req: Request) {
  const requestId = generateRequestId();
  try {
    let body: any = {};
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body', requestId }, { status: 400 });
    }

    let targetUrl = body.url || body.repoUrl || body.repo_url || null;
    if (!targetUrl && body.owner && body.repo) {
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

    const clientMeta = await extractClientMetadata(req, body);
    const result = await withTimeout(
      analyzeRepositoryAction(targetUrl, undefined, clientMeta),
      35_000,
      'GitHub took too long to respond. Please try the analysis again.'
    );

    if (!result.success || !result.data) {
      return NextResponse.json({ error: result.error || 'Failed to analyze repository', requestId, progress: 'failed' }, { status: 422 });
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
  } catch (err: any) {
    const isTimeout =
      err?.name === 'TimeoutError' ||
      err?.status === 504 ||
      err?.message?.toLowerCase().includes('timed out') ||
      err?.message?.toLowerCase().includes('too long');

    const statusCode = isTimeout ? 504 : err?.status || 500;
    const errorMsg = isTimeout
      ? 'GitHub took too long to respond. Please try the analysis again.'
      : 'Internal server error during analysis';

    console.error(`[API /api/analyze] [${requestId}]`, err);
    return NextResponse.json({ error: errorMsg, requestId, progress: 'failed' }, { status: statusCode });
  }
}
