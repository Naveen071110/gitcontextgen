export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createProject, deleteProjectDb, getProjectById, getUserProjects } from '@/lib/db';
import { validateRepoCreationLimit } from '@/lib/entitlements';
import { parseGitHubUrl, fetchGitHubRepoDetails } from '@/lib/github';
import { analyzeCodebase } from '@/lib/analyzer/engine';
import { getUpstashRedis } from '@/lib/redis';
import { sanitizeSecrets } from '@/lib/sanitizer/engine';
import { isTestHarnessEnabled } from '@/lib/env';

const ALLOWED_AUDIENCE_TONES = new Set(['technical', 'executive', 'client', 'developer', 'marketing']);
const ALLOWED_STATUSES = new Set(['analyzing', 'completed', 'failed']);
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const projectCreateRateBuckets = new Map<string, { count: number; resetAt: number }>();

function stripSensitiveProjectFields<T extends Record<string, any>>(project: T): Omit<T, 'webhook_secret'> {
  if (!project || typeof project !== 'object') return project;
  const copy = { ...project };
  delete (copy as Record<string, unknown>).webhook_secret;
  return copy;
}

async function checkProjectCreateRateLimit(userId: string): Promise<boolean> {
  const redis = getUpstashRedis();
  if (redis) {
    try {
      const key = `rl:proj_create:${userId}`;
      const count = await redis.incr(key);
      if (count === 1) await redis.expire(key, 60);
      return count <= 20;
    } catch {
      // Fallback
    }
  }
  const now = Date.now();
  if (projectCreateRateBuckets.size > 2000) {
    for (const [k, v] of projectCreateRateBuckets.entries()) {
      if (now >= v.resetAt) projectCreateRateBuckets.delete(k);
    }
  }
  const bucket = projectCreateRateBuckets.get(userId);
  if (!bucket || now >= bucket.resetAt) {
    projectCreateRateBuckets.set(userId, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= 20) return false;
  bucket.count += 1;
  return true;
}

function scrubObjectStrings(value: unknown, depth = 0): unknown {
  if (depth > 8) return undefined;
  if (typeof value === 'string') return sanitizeSecrets(value);
  if (Array.isArray(value)) return value.slice(0, 500).map((item) => scrubObjectStrings(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = scrubObjectStrings(v, depth + 1);
    }
    return out;
  }
  return value;
}

function createRequestId(): string {
  return 'proj_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
}

async function resolveUser(req: Request) {
  // Test/Mock bypass header strictly when test harness is explicitly enabled
  if (isTestHarnessEnabled()) {
    const testUserId = req.headers.get('x-test-user-id') || req.headers.get('x-mock-user-id');
    if (testUserId) {
      return { id: testUserId, email: `${testUserId}@example.com` };
    }
  }

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    return user;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const user = await resolveUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized: Session missing or expired' }, { status: 401 });
  }

  try {
    const projects = await getUserProjects(user.id);
    const userProjects = projects
      .filter(p => p.user_id === user.id)
      .map((p) => stripSensitiveProjectFields(p));
    return NextResponse.json({ success: true, projects: userProjects });
  } catch (err: any) {
    const requestId = createRequestId();
    const status = err?.status === 503 ? 503 : 500;
    console.error(`[API /api/projects GET] [${requestId}]`, err);
    return NextResponse.json(
      { error: status === 503 ? 'Service temporarily unavailable.' : 'Failed to list projects.', requestId },
      { status }
    );
  }
}

export async function POST(req: Request) {
  const user = await resolveUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized: You must be logged in to add a repository.' }, { status: 401 });
  }

  if (!await checkProjectCreateRateLimit(user.id)) {
    return NextResponse.json(
      { error: 'Too many project creation requests. Please wait a minute and try again.' },
      { status: 429 }
    );
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const rawUrl = body?.repo_url || body?.repoUrl;
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return NextResponse.json({ error: 'Repository URL is required and cannot be empty.' }, { status: 400 });
  }

  const repoUrlInput = rawUrl.trim();
  const parsed = parseGitHubUrl(repoUrlInput);
  if (!parsed || !parsed.owner || !parsed.repo) {
    return NextResponse.json(
      { error: 'Malformed repository URL. Must be a valid GitHub repository URL (e.g., https://github.com/owner/repo).' },
      { status: 400 }
    );
  }
  const canonicalRepoUrl = `https://github.com/${parsed.owner}/${parsed.repo}`;

  if (body?.branding_color !== undefined && (typeof body.branding_color !== 'string' || !HEX_COLOR_REGEX.test(body.branding_color))) {
    return NextResponse.json({ error: 'Invalid branding_color. Must be a 6-digit hex color (e.g. #6366f1).' }, { status: 400 });
  }
  if (body?.audience_tone !== undefined && (typeof body.audience_tone !== 'string' || !ALLOWED_AUDIENCE_TONES.has(body.audience_tone))) {
    return NextResponse.json({ error: 'Invalid audience_tone.' }, { status: 400 });
  }
  if (body?.status !== undefined && (typeof body.status !== 'string' || !ALLOWED_STATUSES.has(body.status))) {
    return NextResponse.json({ error: 'Invalid project status.' }, { status: 400 });
  }
  if (body?.repo_name !== undefined && (typeof body.repo_name !== 'string' || body.repo_name.trim().length === 0 || body.repo_name.length > 120)) {
    return NextResponse.json({ error: 'Invalid repo_name (must be 1-120 characters).' }, { status: 400 });
  }

  const slug = `${parsed.repo}-${Math.random().toString(36).substring(2, 7)}`.toLowerCase();

  try {
    // Check for duplicate repository using canonical owner/repo identity
    const existingProjects = await getUserProjects(user.id);
    const isDuplicate = existingProjects.some((p) => {
      if (p.user_id !== user.id) return false;
      const existingParsed = parseGitHubUrl(p.repo_url);
      if (existingParsed) {
        return `${existingParsed.owner}/${existingParsed.repo}`.toLowerCase() === `${parsed.owner}/${parsed.repo}`.toLowerCase();
      }
      return p.repo_url.toLowerCase() === canonicalRepoUrl.toLowerCase();
    });
    if (isDuplicate) {
      return NextResponse.json(
        { error: `Duplicate repository: You have already added ${canonicalRepoUrl} to your workspace.` },
        { status: 400 }
      );
    }

    // Tier limit enforcement
    const limitCheck = await validateRepoCreationLimit(user.id);
    if (!limitCheck.allowed) {
      return NextResponse.json({ error: limitCheck.error || 'Plan limit reached. Upgrade to add more repositories.' }, { status: 403 });
    }

    let analysisResults = body?.analysis_results;
    let resolvedStatus = body?.status || 'completed';

    if (analysisResults !== undefined) {
      if (!analysisResults || typeof analysisResults !== 'object' || Array.isArray(analysisResults)) {
        return NextResponse.json({ error: 'analysis_results must be a JSON object.' }, { status: 400 });
      }
      const serialized = JSON.stringify(analysisResults);
      if (serialized.length > 2_000_000) {
        return NextResponse.json({ error: 'analysis_results exceeds maximum payload size (2 MB).' }, { status: 413 });
      }
      analysisResults = scrubObjectStrings(analysisResults);
    } else {
      try {
        const repoInfo = await fetchGitHubRepoDetails(parsed.owner, parsed.repo);
        const generated = analyzeCodebase({
          repoName: repoInfo.repo,
          owner: repoInfo.owner,
          repo: repoInfo.repo,
          defaultBranch: repoInfo.defaultBranch,
          fileTreeSummary: repoInfo.fileTreeSummary,
          readmeContent: repoInfo.readmeContent,
          manifestContent: repoInfo.manifestContent,
          parsedDependencies: repoInfo.parsedDependencies,
          recentCommits: repoInfo.recentCommits,
        });
        analysisResults = {
          ...generated,
          defaultBranch: repoInfo.defaultBranch,
          fileTreeSummary: repoInfo.fileTreeSummary,
          commitSha: repoInfo.recentCommits?.[0]?.sha,
          totalFiles: repoInfo.totalFiles,
          skippedFilesCount: repoInfo.skippedFilesCount,
          sanitizedSecretsCount: repoInfo.sanitizedSecretsCount,
          sanitizedSecretTypes: repoInfo.sanitizedSecretTypes,
          licenseSpdx: repoInfo.licenseSpdx || undefined,
        };
      } catch (err) {
        console.warn('Could not auto-generate analysis_results during project creation:', err);
        resolvedStatus = 'failed';
      }
    }

    const project = await createProject({
      user_id: user.id,
      repo_name: body?.repo_name ? body.repo_name.trim() : parsed.repo,
      repo_url: canonicalRepoUrl,
      slug,
      status: resolvedStatus,
      analysis_results: analysisResults,
      branding_color: body?.branding_color || '#6366f1',
      audience_tone: body?.audience_tone || 'technical',
    });

    return NextResponse.json({ success: true, project: stripSensitiveProjectFields(project) }, { status: 201 });
  } catch (err: any) {
    const requestId = createRequestId();
    const status = err?.status === 503 ? 503 : 500;
    console.error(`[API /api/projects POST] [${requestId}]`, err);
    return NextResponse.json(
      { error: status === 503 ? 'Service temporarily unavailable.' : 'Failed to create project.', requestId },
      { status }
    );
  }
}

export async function DELETE(req: Request) {
  const user = await resolveUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized: Session missing or expired.' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  let projectId = searchParams.get('id');

  if (!projectId) {
    try {
      const body = await req.json();
      projectId = body?.id || body?.projectId;
    } catch {}
  }

  if (!projectId) {
    return NextResponse.json({ error: 'Project ID is required.' }, { status: 400 });
  }

  try {
    const project = await getProjectById(projectId, user.id);
    if (!project) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }

    // Cross-user ownership security boundary: User cannot delete a project owned by someone else!
    if (project.user_id !== user.id) {
      return NextResponse.json(
        { error: 'Forbidden: You do not have permission to modify or delete this project.' },
        { status: 403 }
      );
    }

    const success = await deleteProjectDb(projectId, user.id);
    return NextResponse.json({ success });
  } catch (err: any) {
    const requestId = createRequestId();
    const status = err?.status === 503 ? 503 : 500;
    console.error(`[API /api/projects DELETE] [${requestId}]`, err);
    return NextResponse.json(
      { error: status === 503 ? 'Service temporarily unavailable.' : 'Failed to delete project.', requestId },
      { status }
    );
  }
}

export async function PATCH(req: Request) {
  const user = await resolveUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized: Session missing or expired.' }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const projectId = body?.id || body?.projectId;
  if (!projectId) {
    return NextResponse.json({ error: 'Project ID is required.' }, { status: 400 });
  }

  try {
    const project = await getProjectById(projectId, user.id);
    if (!project) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }

    // Cross-user ownership security boundary: User cannot write to a project owned by someone else!
    if (project.user_id !== user.id) {
      return NextResponse.json(
        { error: 'Forbidden: You do not have permission to modify this project.' },
        { status: 403 }
      );
    }

    return NextResponse.json(
      { error: 'Project update via PATCH is not implemented yet. Use re-sync in the workspace.' },
      { status: 501 }
    );
  } catch (err: any) {
    const requestId = createRequestId();
    const status = err?.status === 503 ? 503 : 500;
    console.error(`[API /api/projects PATCH] [${requestId}]`, err);
    return NextResponse.json(
      { error: status === 503 ? 'Service temporarily unavailable.' : 'Failed to update project.', requestId },
      { status }
    );
  }
}
