import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createProject, getUserProjects } from '@/lib/db';
import { validateRepoCreationLimit } from '@/lib/entitlements';
import { isValidGitHubOwner, isValidGitHubRepo, parseGitHubUrl, sanitizeRedirectPath } from '@/lib/github';
import { APP_HOST, APP_ORIGIN } from '@/lib/config';

function resolveSafeRedirectOrigin(request: Request): string {
  if (process.env.NODE_ENV === 'development') {
    try {
      const reqUrl = new URL(request.url);
      if (
        reqUrl.host === APP_HOST ||
        /^localhost(?::\d+)?$/i.test(reqUrl.host) ||
        /^127\.0\.0\.1(?::\d+)?$/i.test(reqUrl.host)
      ) {
        return reqUrl.origin;
      }
    } catch {
      // Fall back to APP_ORIGIN
    }
  }
  return APP_ORIGIN;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const rawNext = searchParams.get('next');
  const saveOwner = searchParams.get('save_owner');
  const saveRepo = searchParams.get('save_repo');

  // Enforce safe relative path: single leading '/', reject '//', schemes, or backslashes
  let safeNext = sanitizeRedirectPath(rawNext, '/dashboard');

  const redirectOrigin = resolveSafeRedirectOrigin(request);

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      // Auto-save repository for guest on their first sign-up / login (strictly validated)
      if (isValidGitHubOwner(saveOwner) && isValidGitHubRepo(saveRepo)) {
        try {
          const { data: { user } } = await supabase.auth.getUser();
          if (user) {
            const repoUrl = `https://github.com/${saveOwner}/${saveRepo}`;
            const canonicalKey = `${saveOwner}/${saveRepo}`.toLowerCase();
            const existingProjects = await getUserProjects(user.id);
            const duplicate = existingProjects.find((p) => {
              const parsed = parseGitHubUrl(p.repo_url);
              return parsed && `${parsed.owner}/${parsed.repo}`.toLowerCase() === canonicalKey;
            });
            if (duplicate?.id) {
              safeNext = `/dashboard/${duplicate.id}`;
            } else {
              const limitCheck = await validateRepoCreationLimit(user.id);
              if (limitCheck.allowed) {
                const slug = `${saveRepo}-${Math.random().toString(36).substring(2, 7)}`.toLowerCase();
                const project = await createProject({
                  user_id: user.id,
                  repo_name: `${saveOwner}/${saveRepo}`,
                  repo_url: repoUrl,
                  slug,
                  status: 'analyzing',
                });
                if (project?.id) {
                  safeNext = `/dashboard/${project.id}`;
                }
              }
            }
          }
        } catch (saveErr) {
          console.warn('Could not auto-save guest workspace upon OAuth callback:', saveErr);
        }
      }

      return NextResponse.redirect(`${redirectOrigin}${safeNext}`);
    }
  }

  // Return the user to an error page with instructions
  return NextResponse.redirect(`${redirectOrigin}/auth/login?error=Could+not+authenticate+with+GitHub`);
}
