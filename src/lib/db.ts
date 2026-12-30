// Server-only database access layer (not a Next.js 'use server' action endpoint)

import { createClient, createAdminClient, isSupabaseConfigured } from './supabase/server';
import {
  Project,
  DocAsset,
  Release,
  Subscriber,
  UserSubscription,
  SubscriptionTier,
  SubscriptionStatus,
  DfyOnboarding,
  AnalyzedCodebaseOutputs,
  RepositoryAnalysisResult,
  MemoryCategory,
  ProjectMemory,
  McpAccessToken,
} from './types';
import { MockStore } from './mockStore';
import { isTestHarnessEnabled } from './env';
import {
  L2CacheSanitizationError,
  sanitizeAnalysisResultForL2Cache,
} from './sanitizer/l2CacheSanitizer';

function withTimeout<T>(promise: PromiseLike<T>, ms: number = 1500, errorMsg: string = 'Timeout'): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(errorMsg)), ms)),
  ]);
}

function throwServiceUnavailable(message: string = 'Database service unavailable.'): never {
  const err = new Error(message) as Error & { status?: number };
  err.status = 503;
  throw err;
}

function throwDuplicateConflict(message: string = 'Duplicate project workspace.'): never {
  const err = new Error(message) as Error & { status?: number; code?: string };
  err.status = 409;
  err.code = '23505';
  throw err;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPostgresUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { code?: unknown }).code === '23505';
}

function assertDevMockStoreAllowed(): void {
  if (process.env.NODE_ENV === 'production') {
    throwServiceUnavailable('Database service unavailable in production.');
  }
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

const SAFE_PROJECT_LIST_COLUMNS =
  'id, user_id, repo_name, repo_url, slug, status, analysis_results, branding_color, audience_tone, created_at';

export async function getUserProjects(
  scopedUserId?: string,
  options?: { useAdmin?: boolean }
): Promise<Project[]> {
  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    if (!scopedUserId) return [];
    return MockStore.getProjects(scopedUserId).map(({ webhook_secret: _omit, ...safe }) => safe);
  }

  try {
    let supabase;
    let activeUserId: string | undefined;

    if (options?.useAdmin && scopedUserId) {
      supabase = createAdminClient();
      activeUserId = scopedUserId;
    } else {
      supabase = await createClient();
      const userRes = await supabase.auth.getUser();
      const user = userRes.data?.user;
      activeUserId = user?.id || (isTestHarnessEnabled() ? scopedUserId : undefined);
    }

    if (!activeUserId) {
      return [];
    }

    const { data, error } = await supabase
      .from('projects')
      .select(SAFE_PROJECT_LIST_COLUMNS)
      .eq('user_id', activeUserId)
      .order('created_at', { ascending: false });

    if (error) {
      console.warn('[Database] Supabase getUserProjects error:', error.message);
      throwServiceUnavailable('Unable to retrieve projects.');
    }

    return (data as Project[]) || [];
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] getUserProjects exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

export async function getProjectById(
  projectId: string,
  scopedUserId?: string,
  options?: { allowSlugFallback?: boolean }
): Promise<Project | null> {
  const cleanId = typeof projectId === 'string' ? projectId.trim() : '';
  if (!cleanId) return null;
  const allowSlugFallback = options?.allowSlugFallback ?? true;

  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    if (!scopedUserId) return null;
    const found = MockStore.getProjectById(cleanId, scopedUserId) || null;
    if (found && !allowSlugFallback && found.id !== cleanId) return null;
    return found;
  }

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    const activeUserId = user?.id || (isTestHarnessEnabled() ? scopedUserId : undefined);

    if (!activeUserId) {
      return null;
    }

    const isUuid = UUID_REGEX.test(cleanId);
    if (isUuid) {
      const { data, error } = await supabase
        .from('projects')
        .select('*')
        .eq('id', cleanId)
        .eq('user_id', activeUserId)
        .maybeSingle();

      if (error) {
        console.warn('[Database] getProjectById id lookup error:', { code: (error as { code?: string }).code });
        throwServiceUnavailable('Unable to retrieve project.');
      }

      if (data) {
        return data as Project;
      }
      if (!allowSlugFallback) {
        return null;
      }
    } else if (!allowSlugFallback) {
      return null;
    }

    const slugResult = await supabase
      .from('projects')
      .select('*')
      .eq('slug', cleanId)
      .eq('user_id', activeUserId)
      .maybeSingle();

    if (slugResult.error) {
      console.warn('[Database] getProjectById slug lookup error:', { code: (slugResult.error as { code?: string }).code });
      throwServiceUnavailable('Unable to retrieve project.');
    }

    return (slugResult.data as Project) || null;
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] getProjectById exception:', err instanceof Error ? err.name : 'unknown_error');
    throwServiceUnavailable('Database service unavailable.');
  }
}

export async function createProject(payload: {
  user_id: string;
  repo_url: string;
  slug: string;
  repo_name?: string;
  status?: 'analyzing' | 'completed' | 'failed';
  analysis_results?: AnalyzedCodebaseOutputs;
  branding_color?: string;
  audience_tone?: string;
}): Promise<Project> {
  const webhookSecret = 'whsec_' + crypto.randomUUID().slice(0, 12);
  const repoName = payload.repo_name || payload.repo_url.split('/').pop()?.replace(/\.git$/, '') || payload.slug;
  const status = payload.status || 'completed';

  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.saveProject({
      user_id: payload.user_id,
      repo_name: repoName,
      repo_url: payload.repo_url,
      slug: payload.slug,
      status,
      analysis_results: payload.analysis_results,
      branding_color: payload.branding_color || '#6366f1',
      audience_tone: (payload.audience_tone as any) || 'technical',
      webhook_secret: webhookSecret,
    });
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('projects')
      .insert({
        user_id: payload.user_id,
        repo_name: repoName,
        repo_url: payload.repo_url,
        slug: payload.slug,
        status,
        analysis_results: payload.analysis_results || null,
        branding_color: payload.branding_color || '#6366f1',
        audience_tone: payload.audience_tone || 'technical',
        webhook_secret: webhookSecret,
      })
      .select()
      .single();

    if (error) {
      if (isPostgresUniqueViolation(error)) {
        throwDuplicateConflict('Duplicate project workspace.');
      }
      console.warn('[Database] Supabase createProject error:', { code: (error as { code?: string }).code });
      throwServiceUnavailable('Failed to create project workspace.');
    }

    if (!data) {
      throwServiceUnavailable('Failed to create project workspace.');
    }

    return data as Project;
  } catch (err: any) {
    if (err?.status === 409 || err?.status === 503) throw err;
    if (isPostgresUniqueViolation(err)) {
      throwDuplicateConflict('Duplicate project workspace.');
    }
    console.warn('[Database] createProject exception:', err instanceof Error ? err.name : 'unknown_error');
    throwServiceUnavailable('Database service unavailable.');
  }
}

export async function updateProjectStatus(
  projectId: string,
  status: 'analyzing' | 'completed' | 'failed',
  analysisResults?: AnalyzedCodebaseOutputs,
  scopedUserId?: string,
  options?: { onlyIfIncomplete?: boolean }
): Promise<Project | null> {
  const cleanId = typeof projectId === 'string' ? projectId.trim() : '';
  if (!cleanId) return null;

  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    if (options?.onlyIfIncomplete) {
      if (!scopedUserId) return null;
      const existing = MockStore.getProjectById(cleanId, scopedUserId);
      if (!existing) return null;
      if (existing.status === 'completed' && existing.analysis_results != null) {
        return null;
      }
    }
    return MockStore.updateProject(
      cleanId,
      {
        status,
        ...(analysisResults !== undefined ? { analysis_results: analysisResults } : {}),
      },
      scopedUserId
    );
  }

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    const activeUserId = user?.id || (isTestHarnessEnabled() ? scopedUserId : undefined);
    if (!activeUserId) return null;
    if (!UUID_REGEX.test(cleanId)) return null;

    let query = supabase
      .from('projects')
      .update({
        status,
        ...(analysisResults !== undefined ? { analysis_results: analysisResults } : {}),
      })
      .eq('id', cleanId)
      .eq('user_id', activeUserId);

    if (options?.onlyIfIncomplete) {
      query = query.or('status.in.(analyzing,failed),status.is.null,analysis_results.is.null');
    }

    const { data, error } = await query.select().maybeSingle();

    if (error) {
      console.warn('[Database] updateProjectStatus error:', { code: (error as { code?: string }).code });
      throwServiceUnavailable('Failed to update project status.');
    }
    return (data as Project) || null;
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] updateProjectStatus exception:', err instanceof Error ? err.name : 'unknown_error');
    throwServiceUnavailable('Database service unavailable.');
  }
}

export async function deleteProjectDb(projectId: string, scopedUserId?: string): Promise<boolean> {
  const cleanId = typeof projectId === 'string' ? projectId.trim() : '';
  if (!cleanId) return false;

  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return scopedUserId ? MockStore.deleteProject(cleanId, scopedUserId) : false;
  }

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    const activeUserId = user?.id || (isTestHarnessEnabled() ? scopedUserId : undefined);
    if (!activeUserId) return false;
    if (!UUID_REGEX.test(cleanId)) return false;

    const { data, error } = await supabase
      .from('projects')
      .delete()
      .eq('id', cleanId)
      .eq('user_id', activeUserId)
      .select('id');

    if (error) {
      console.warn('[Database] deleteProjectDb error:', { code: (error as { code?: string }).code });
      throwServiceUnavailable('Failed to delete project workspace.');
    }
    return Array.isArray(data) && data.length >= 1;
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] deleteProjectDb Supabase exception:', err instanceof Error ? err.name : 'unknown_error');
    throwServiceUnavailable('Database service unavailable.');
  }
}

// ---------------------------------------------------------------------------
// Doc Assets
// ---------------------------------------------------------------------------

export async function saveDocAssets(
  projectId: string,
  contextMarkdown: string,
  mermaidArchitecture: string,
  scopedUserId?: string
): Promise<void> {
  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    if (!scopedUserId || !MockStore.getProjectById(projectId, scopedUserId)) {
      return;
    }
    MockStore.saveProject({ id: projectId, user_id: scopedUserId }, contextMarkdown, mermaidArchitecture);
    return;
  }

  try {
    const supabase = await createClient();
    const assets: Array<{ project_id: string; type: string; content: string }> = [];
    if (contextMarkdown) assets.push({ project_id: projectId, type: 'context', content: contextMarkdown });
    if (mermaidArchitecture) assets.push({ project_id: projectId, type: 'architecture', content: mermaidArchitecture });

    if (assets.length > 0) {
      const { error } = await supabase.from('doc_assets').insert(assets);
      if (error) {
        console.warn('[Database] saveDocAssets Supabase warning:', error.message);
      }
    }
  } catch (err: any) {
    console.warn('[Database] saveDocAssets Supabase exception:', err?.message);
  }
}

export async function getDocAssets(projectId: string, scopedUserId?: string): Promise<DocAsset[]> {
  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return scopedUserId ? MockStore.getDocAssets(projectId, scopedUserId) : [];
  }

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    const activeUserId = user?.id || (isTestHarnessEnabled() ? scopedUserId : undefined);
    if (!activeUserId) return [];

    // Ensure caller owns the project before returning assets
    const ownProject = await getProjectById(projectId, activeUserId);
    if (!ownProject) return [];

    const { data, error } = await supabase
      .from('doc_assets')
      .select('*')
      .eq('project_id', projectId)
      .order('updated_at', { ascending: false });

    if (error) {
      console.warn('[Database] getDocAssets error:', error.message);
      return [];
    }

    return (data as DocAsset[]) || [];
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] getDocAssets Supabase exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

// ---------------------------------------------------------------------------
// Releases
// ---------------------------------------------------------------------------

export async function getReleases(projectId: string): Promise<Release[]> {
  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.getReleases(projectId);
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('releases')
      .select('*')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('getReleases error:', error.message);
      return [];
    }
    return (data as Release[]) || [];
  } catch (err: any) {
    console.warn('[Database] getReleases exception:', err?.message);
    return [];
  }
}

export async function addReleaseDb(
  projectId: string,
  versionTag: string,
  commitSummary: string,
  generatedNotes: string
): Promise<Release> {
  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.addRelease(projectId, versionTag, commitSummary, generatedNotes);
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('releases')
      .insert({ project_id: projectId, version_tag: versionTag, commit_summary: commitSummary, generated_notes: generatedNotes })
      .select()
      .single();

    if (!error && data) return data as Release;
    throwServiceUnavailable('Failed to record release.');
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] addReleaseDb exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

// ---------------------------------------------------------------------------
// Subscribers
// ---------------------------------------------------------------------------

export async function getSubscribers(projectId: string): Promise<Subscriber[]> {
  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.getSubscribers(projectId);
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('subscribers')
      .select('*')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false });

    if (!error && Array.isArray(data)) return data as Subscriber[];
    return [];
  } catch (err: any) {
    console.warn('[Database] getSubscribers exception:', err?.message);
    return [];
  }
}

export async function addSubscriberDb(projectId: string, email: string): Promise<Subscriber | null> {
  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.addSubscriber(projectId, email);
  }

  try {
    const supabase = createAdminClient();
    const { data: existing } = await supabase
      .from('subscribers')
      .select('*')
      .eq('project_id', projectId)
      .ilike('email', email)
      .maybeSingle();
    if (existing) return existing as Subscriber;

    const { data, error } = await supabase
      .from('subscribers')
      .insert({ project_id: projectId, email })
      .select()
      .single();

    if (error) {
      console.error('addSubscriber error:', error.message);
      return null;
    }
    return data as Subscriber;
  } catch (err: any) {
    console.warn('[Database] addSubscriberDb exception:', err?.message);
    return null;
  }
}

// ---------------------------------------------------------------------------
// User Subscriptions (Dodo Payments Tiers & Entitlements)
// ---------------------------------------------------------------------------

export async function getUserSubscriptionDb(userId: string): Promise<UserSubscription | null> {
  if (!isSupabaseConfigured()) {
    if (process.env.NODE_ENV === 'production') {
      return null;
    }
    return MockStore.getUserSubscription(userId);
  }

  try {
    const supabase = createAdminClient();
    const { data, error } = await supabase
      .from('user_subscriptions')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      console.warn('[Database] getUserSubscriptionDb warning:', error.message);
      return null;
    }
    return (data as UserSubscription) || null;
  } catch (err: any) {
    console.warn('[Database] getUserSubscriptionDb exception:', err?.message);
    return null;
  }
}

export async function upsertUserSubscriptionDb(payload: {
  user_id: string;
  tier: SubscriptionTier;
  status?: SubscriptionStatus;
  customer_id?: string;
  subscription_id?: string;
  current_period_end?: string;
}): Promise<UserSubscription | null> {
  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.upsertUserSubscription(payload);
  }

  try {
    const supabase = createAdminClient();
    const { data, error } = await supabase
      .from('user_subscriptions')
      .upsert(
        {
          user_id: payload.user_id,
          tier: payload.tier,
          status: payload.status || 'active',
          customer_id: payload.customer_id,
          subscription_id: payload.subscription_id,
          current_period_end: payload.current_period_end,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      )
      .select()
      .single();

    if (!error && data) {
      return data as UserSubscription;
    }
    console.warn('[Database] Supabase upsertUserSubscriptionDb error:', error?.message);
    throwServiceUnavailable('Failed to update subscription.');
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] upsertUserSubscriptionDb exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

export async function countUserProjects(userId: string): Promise<number> {
  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.getProjects(userId).length;
  }

  try {
    const supabase = createAdminClient();
    const { count, error } = await supabase
      .from('projects')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId);

    if (!error && typeof count === 'number') {
      return count;
    }
    console.warn('[Database] countUserProjects error:', error?.message);
    throwServiceUnavailable('Failed to count projects.');
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] countUserProjects exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

// ---------------------------------------------------------------------------
// Done-For-You (DFY) Team Onboardings
// ---------------------------------------------------------------------------

export async function addDfyOnboardingDb(payload: {
  user_id?: string;
  payment_id: string;
  customer_email?: string;
  customer_name?: string;
}): Promise<DfyOnboarding | null> {
  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.addDfyOnboarding(payload);
  }

  try {
    const supabase = createAdminClient();
    const { data, error } = await supabase
      .from('dfy_onboardings')
      .insert({
        user_id: payload.user_id,
        payment_id: payload.payment_id,
        customer_email: payload.customer_email,
        customer_name: payload.customer_name,
        status: 'pending_scheduling',
      })
      .select()
      .single();

    if (!error && data) {
      return data as DfyOnboarding;
    }
    console.warn('[Database] Supabase addDfyOnboardingDb error:', error?.message);
    throwServiceUnavailable('Failed to record onboarding request.');
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] addDfyOnboardingDb exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

// ---------------------------------------------------------------------------
// L2 Database Caching for Public Analysis (12-Hour TTL)
// Shields outbound requests against GitHub REST API rate limits
// ---------------------------------------------------------------------------

const L2_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 Hours

export async function getL2CachedAnalysis(
  owner: string,
  repo: string
): Promise<RepositoryAnalysisResult | null> {
  const repoKey = `${owner}/${repo}`.toLowerCase();

  if (!isSupabaseConfigured()) {
    if (process.env.NODE_ENV === 'production') {
      return null;
    }
    return MockStore.getL2Cache(repoKey, L2_CACHE_TTL_MS);
  }

  try {
    const admin = createAdminClient();

    try {
      const { data: cacheRecord, error: cacheError } = await withTimeout(
        admin
          .from('cache_store')
          .select('analysis_results, created_at')
          .eq('repo_key', repoKey)
          .maybeSingle(),
        1500,
        'cache_store query timeout'
      );

      if (!cacheError && cacheRecord && cacheRecord.analysis_results) {
        const createdAt = new Date(cacheRecord.created_at).getTime();
        if (Date.now() - createdAt < L2_CACHE_TTL_MS) {
          return cacheRecord.analysis_results as RepositoryAnalysisResult;
        }
      }
    } catch {
      // Non-blocking timeout or missing table
    }
  } catch (err: any) {
    console.warn('[L2 Cache] Supabase lookup error:', err?.message);
  }

  return null;
}

export async function saveL2CachedAnalysis(
  owner: string,
  repo: string,
  data: RepositoryAnalysisResult
): Promise<void> {
  if (typeof owner !== 'string' || typeof repo !== 'string' || !owner.trim() || !repo.trim()) {
    console.warn('[L2 Cache] Refused to cache payload due to invalid repository key.');
    throw new L2CacheSanitizationError('unsupported_value', 'Invalid L2 cache repository identifier.');
  }

  const sanitized = sanitizeAnalysisResultForL2Cache(data);
  if (!sanitized.ok) {
    console.warn('[L2 Cache] Refused to cache payload due to sanitization failure:', {
      reason: sanitized.reason,
    });
    throw new L2CacheSanitizationError(sanitized.reason, sanitized.message);
  }

  const repoKey = `${owner.trim()}/${repo.trim()}`.toLowerCase();

  if (!isSupabaseConfigured()) {
    if (process.env.NODE_ENV !== 'production') {
      MockStore.setL2Cache(repoKey, sanitized.value);
    }
    return;
  }

  try {
    const admin = createAdminClient();
    await withTimeout(
      admin
        .from('cache_store')
        .upsert(
          {
            repo_key: repoKey,
            analysis_results: sanitized.value,
            created_at: new Date().toISOString(),
          },
          { onConflict: 'repo_key' }
        ),
      1500,
      'cache_store upsert timeout'
    );
  } catch (err: any) {
    console.warn('[L2 Cache] Could not persist to Supabase cache_store:', err?.message);
  }
}

// ---------------------------------------------------------------------------
// Persistent Cloud Project Memories (Universal LLM Second Brain)
// ---------------------------------------------------------------------------

export async function getProjectMemoriesDb(
  scopedUserId: string,
  repoKey?: string,
  options?: { useAdmin?: boolean; limit?: number }
): Promise<ProjectMemory[]> {
  if (!scopedUserId) return [];
  const normalizedRepo = repoKey?.trim().toLowerCase();
  const limit = Math.min(Math.max(options?.limit ?? 30, 1), 100);

  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.getMemories(scopedUserId, normalizedRepo).slice(0, limit);
  }

  try {
    const supabase = options?.useAdmin ? createAdminClient() : await createClient();
    let query = supabase
      .from('project_memories')
      .select('id, user_id, repo_key, topic, category, content, commit_sha, source_agent, created_at, updated_at')
      .eq('user_id', scopedUserId)
      .order('updated_at', { ascending: false })
      .limit(limit);

    if (normalizedRepo) {
      query = query.eq('repo_key', normalizedRepo);
    }

    const { data, error } = await query;
    if (error) {
      console.warn('[Database] getProjectMemoriesDb error:', error.message);
      throwServiceUnavailable('Unable to retrieve project memories.');
    }
    return (data as ProjectMemory[]) || [];
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] getProjectMemoriesDb exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

export async function addProjectMemoryDb(
  scopedUserId: string,
  payload: {
    repo_key: string;
    topic: string;
    category: MemoryCategory;
    content: string;
    commit_sha?: string;
    source_agent?: string;
  },
  options?: { useAdmin?: boolean }
): Promise<ProjectMemory> {
  if (!scopedUserId) throwServiceUnavailable('User identity required.');
  const normalizedRepo = payload.repo_key.trim().toLowerCase();

  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.addMemory(scopedUserId, {
      repo_key: normalizedRepo,
      topic: payload.topic,
      category: payload.category,
      content: payload.content,
      commit_sha: payload.commit_sha,
      source_agent: payload.source_agent || 'manual',
    });
  }

  try {
    const supabase = options?.useAdmin ? createAdminClient() : await createClient();
    const { data, error } = await supabase
      .from('project_memories')
      .insert({
        user_id: scopedUserId,
        repo_key: normalizedRepo,
        topic: payload.topic,
        category: payload.category,
        content: payload.content,
        commit_sha: payload.commit_sha || null,
        source_agent: payload.source_agent || 'manual',
      })
      .select('id, user_id, repo_key, topic, category, content, commit_sha, source_agent, created_at, updated_at')
      .single();

    if (!error && data) return data as ProjectMemory;
    console.warn('[Database] addProjectMemoryDb error:', error?.message);
    throwServiceUnavailable('Failed to save project memory.');
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] addProjectMemoryDb exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

export async function deleteProjectMemoryDb(scopedUserId: string, memoryId: string): Promise<boolean> {
  if (!scopedUserId || !memoryId) return false;

  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.deleteMemory(scopedUserId, memoryId);
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase
      .from('project_memories')
      .delete()
      .eq('id', memoryId)
      .eq('user_id', scopedUserId);

    if (error) {
      console.warn('[Database] deleteProjectMemoryDb error:', error.message);
      throwServiceUnavailable('Failed to delete project memory.');
    }
    return true;
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] deleteProjectMemoryDb exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

// ---------------------------------------------------------------------------
// Personal Remote MCP Access Tokens (SHA-256 Hashed Bearer Auth)
// ---------------------------------------------------------------------------

export async function hashMcpToken(rawToken: string): Promise<string> {
  const bytes = new TextEncoder().encode(rawToken);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateRawMcpToken(): { rawToken: string; tokenPrefix: string } {
  const randomBytes = new Uint8Array(24);
  crypto.getRandomValues(randomBytes);
  const hex = Array.from(randomBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const rawToken = `gcg_mcp_${hex}`;
  return {
    rawToken,
    tokenPrefix: rawToken.slice(0, 14) + '...',
  };
}

export async function listMcpTokensDb(scopedUserId: string): Promise<McpAccessToken[]> {
  if (!scopedUserId) return [];

  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.listMcpTokens(scopedUserId);
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('user_mcp_tokens')
      .select('id, user_id, label, token_prefix, last_used_at, created_at')
      .eq('user_id', scopedUserId)
      .order('created_at', { ascending: false });

    if (error) {
      console.warn('[Database] listMcpTokensDb error:', error.message);
      throwServiceUnavailable('Unable to retrieve MCP access tokens.');
    }
    return (data as McpAccessToken[]) || [];
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] listMcpTokensDb exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

export async function createMcpTokenDb(
  scopedUserId: string,
  label: string
): Promise<{ token: McpAccessToken; rawToken: string }> {
  if (!scopedUserId) throwServiceUnavailable('User identity required.');
  const existing = await listMcpTokensDb(scopedUserId);
  if (existing.length >= 5) {
    throw new Error('Maximum of 5 active MCP access tokens allowed per account.');
  }

  const { rawToken, tokenPrefix } = generateRawMcpToken();
  const tokenHash = await hashMcpToken(rawToken);
  const cleanLabel = label.trim().slice(0, 64) || 'Default MCP Token';

  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    const token = MockStore.createMcpToken(scopedUserId, {
      label: cleanLabel,
      token_prefix: tokenPrefix,
      token_hash: tokenHash,
    });
    return { token, rawToken };
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('user_mcp_tokens')
      .insert({
        user_id: scopedUserId,
        label: cleanLabel,
        token_prefix: tokenPrefix,
        token_hash: tokenHash,
      })
      .select('id, user_id, label, token_prefix, last_used_at, created_at')
      .single();

    if (!error && data) {
      return { token: data as McpAccessToken, rawToken };
    }
    console.warn('[Database] createMcpTokenDb error:', error?.message);
    throwServiceUnavailable('Failed to create MCP access token.');
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] createMcpTokenDb exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

export async function revokeMcpTokenDb(scopedUserId: string, tokenId: string): Promise<boolean> {
  if (!scopedUserId || !tokenId) return false;

  if (!isSupabaseConfigured()) {
    assertDevMockStoreAllowed();
    return MockStore.revokeMcpToken(scopedUserId, tokenId);
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase
      .from('user_mcp_tokens')
      .delete()
      .eq('id', tokenId)
      .eq('user_id', scopedUserId);

    if (error) {
      console.warn('[Database] revokeMcpTokenDb error:', error.message);
      throwServiceUnavailable('Failed to revoke MCP access token.');
    }
    return true;
  } catch (err: any) {
    if (err?.status === 503) throw err;
    console.warn('[Database] revokeMcpTokenDb exception:', err?.message);
    throwServiceUnavailable('Database service unavailable.');
  }
}

export async function resolveUserByMcpTokenDb(
  rawToken: string
): Promise<{ userId: string; tokenId: string } | null> {
  if (!rawToken || !rawToken.startsWith('gcg_mcp_') || rawToken.length < 24 || rawToken.length > 128) {
    return null;
  }

  const tokenHash = await hashMcpToken(rawToken);

  if (!isSupabaseConfigured()) {
    if (process.env.NODE_ENV === 'production') return null;
    const match = MockStore.resolveMcpToken(tokenHash);
    return match ? { userId: match.user_id, tokenId: match.token_id } : null;
  }

  try {
    const supabase = createAdminClient();
    const { data, error } = await supabase
      .from('user_mcp_tokens')
      .select('id, user_id')
      .eq('token_hash', tokenHash)
      .single();

    if (error || !data?.user_id) {
      return null;
    }

    // Best-effort last_used_at stamp without blocking MCP response
    supabase
      .from('user_mcp_tokens')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', data.id)
      .then(() => {}, () => {});

    return { userId: data.user_id as string, tokenId: data.id as string };
  } catch (err: any) {
    console.warn('[Database] resolveUserByMcpTokenDb exception:', err?.message);
    return null;
  }
}
