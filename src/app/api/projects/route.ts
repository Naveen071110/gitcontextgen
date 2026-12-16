export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createProject, deleteProjectDb, getProjectById, getUserProjects } from '@/lib/db';
import { validateRepoCreationLimit } from '@/lib/entitlements';
import { parseGitHubUrl, fetchGitHubRepoDetails } from '@/lib/github';
import { analyzeCodebase } from '@/lib/analyzer/engine';
import { isTestHarnessEnabled } from '@/lib/env';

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
    const userProjects = projects.filter(p => p.user_id === user.id);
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

  const repoUrl = rawUrl.trim();
  const parsed = parseGitHubUrl(repoUrl);
  if (!parsed || !parsed.owner || !parsed.repo) {
    return NextResponse.json(
      { error: 'Malformed repository URL. Must be a valid GitHub repository URL (e.g., https://github.com/owner/repo).' },
      { status: 400 }
    );
  }

  // Check for duplicate repository in user's existing projects
  const existingProjects = await getUserProjects(user.id);
  const isDuplicate = existingProjects.some(
    p => p.user_id === user.id && p.repo_url.toLowerCase() === repoUrl.toLowerCase()
  );
  if (isDuplicate) {
    return NextResponse.json(
      { error: `Duplicate repository: You have already added ${repoUrl} to your workspace.` },
      { status: 400 }
    );
  }

  // Tier limit enforcement
  const limitCheck = await validateRepoCreationLimit(user.id);
  if (!limitCheck.allowed) {
    return NextResponse.json({ error: limitCheck.error || 'Plan limit reached. Upgrade to add more repositories.' }, { status: 403 });
  }

  const slug = `${parsed.repo}-${Math.random().toString(36).substring(2, 7)}`.toLowerCase();

  try {
    let analysisResults = body?.analysis_results;
    if (!analysisResults) {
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
      }
    }

    const project = await createProject({
      user_id: user.id,
      repo_name: body?.repo_name || parsed.repo,
      repo_url: repoUrl,
      slug,
      status: body?.status || 'completed',
      analysis_results: analysisResults,
      branding_color: body?.branding_color || '#6366f1',
      audience_tone: body?.audience_tone || 'technical',
    });

    return NextResponse.json({ success: true, project }, { status: 201 });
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

    return NextResponse.json({ success: true, project });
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
