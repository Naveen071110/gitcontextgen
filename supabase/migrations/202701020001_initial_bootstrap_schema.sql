-- ==============================================================================
-- Migration: 202701020001_initial_bootstrap_schema.sql
-- Purpose:   Consolidated, hardened initial bootstrap schema for an EMPTY
--            public schema on Supabase PostgreSQL 17.x (GitContextGen).
--
-- Relationship to historical migrations (do NOT rewrite or falsely mark applied):
--   The five historical files (202612120001 through 202612190001) assume the
--   base tables already exist and cannot run standalone on an empty database.
--   This bootstrap migration supersedes them for initial empty-DB provisioning
--   and incorporates every security hardening control from all five files, plus:
--     1. Widened projects.audience_tone CHECK to match src/app/api/projects/route.ts
--        ('technical', 'executive', 'client', 'developer', 'marketing').
--     2. Single clean owner-only FOR ALL policy on public.projects (drops
--        duplicate SELECT policy "Owners can view full project details").
--     3. Explicit least-privilege GRANT/REVOKE statements on all 9 tables and
--        public.public_projects (never relies on implicit default privileges).
--     4. Hardened public.enforce_max_mcp_tokens_per_user(): SECURITY DEFINER,
--        SET search_path = '', pg_advisory_xact_lock per user (closes TOCTOU
--        race on concurrent inserts), and REVOKE EXECUTE from PUBLIC, anon,
--        authenticated.
--     5. Portable, idempotent REVOKE EXECUTE on existing Supabase event-trigger
--        function public.rls_auto_enable() from PUBLIC, anon, authenticated
--        (preserves ddl_command_end trigger ensure_rls running as owner).
--
-- Status: PREPARED ONLY — NOT YET APPLIED. Requires explicit founder approval.
-- Safe & idempotent on empty or previously bootstrapped databases.
-- No DROP TABLE statements; no destructive data operations.
-- Transaction note: omit explicit BEGIN/COMMIT so Supabase apply_migration /
--   CLI runners control the transaction boundary. Wrap manually in
--   BEGIN; ... COMMIT; if pasting into SQL Editor.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Projects Workspace Table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  repo_name TEXT,
  repo_url TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  status TEXT DEFAULT 'completed' CHECK (status IN ('analyzing', 'completed', 'failed')),
  analysis_results JSONB,
  branding_color TEXT DEFAULT '#6366f1',
  audience_tone TEXT DEFAULT 'technical'
    CONSTRAINT projects_audience_tone_check
    CHECK (audience_tone IN ('technical', 'executive', 'client', 'developer', 'marketing')),
  webhook_secret TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Ensure widened audience_tone constraint also applies if table existed from legacy schema.sql
ALTER TABLE public.projects
  DROP CONSTRAINT IF EXISTS projects_audience_tone_check;
ALTER TABLE public.projects
  ADD CONSTRAINT projects_audience_tone_check
  CHECK (audience_tone IN ('technical', 'executive', 'client', 'developer', 'marketing'));

-- ------------------------------------------------------------------------------
-- 2. Documentation Assets Table (Context Specs & Architecture Diagrams)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.doc_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('context', 'architecture')),
  content TEXT NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- ------------------------------------------------------------------------------
-- 3. Releases Table (Automated Push Release Notes)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.releases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  version_tag TEXT NOT NULL,
  commit_summary TEXT NOT NULL,
  generated_notes TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- ------------------------------------------------------------------------------
-- 4. Subscribers Table (Changelog Email Broadcast Recipients)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subscribers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  CONSTRAINT unique_project_subscriber UNIQUE (project_id, email)
);

-- ------------------------------------------------------------------------------
-- 5. User Subscriptions Table (Dodo Payments Entitlements & Tiers)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  customer_id TEXT,
  subscription_id TEXT UNIQUE,
  tier TEXT NOT NULL DEFAULT 'FREE' CHECK (tier IN ('FREE', 'STARTER', 'PRO', 'AGENCY')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_hold', 'cancelled', 'expired')),
  current_period_end TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  CONSTRAINT unique_user_subscription UNIQUE (user_id)
);

-- ------------------------------------------------------------------------------
-- 6. Done-For-You (DFY) Team Onboarding Table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dfy_onboardings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  payment_id TEXT UNIQUE,
  customer_email TEXT,
  customer_name TEXT,
  status TEXT NOT NULL DEFAULT 'pending_scheduling' CHECK (status IN ('pending_scheduling', 'scheduled', 'completed', 'refunded')),
  meeting_url TEXT,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- ------------------------------------------------------------------------------
-- 7. Public L2 Analysis Cache Store (12-Hour GitHub Rate-Limit Shield)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cache_store (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  repo_key TEXT NOT NULL UNIQUE,
  analysis_results JSONB NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- ------------------------------------------------------------------------------
-- 8. Persistent Cloud Project Memories (Universal LLM Second Brain)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_memories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  repo_key TEXT NOT NULL,
  topic TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'architecture' CHECK (category IN ('architecture', 'bug_fix', 'convention', 'env_config')),
  content TEXT NOT NULL,
  commit_sha TEXT,
  source_agent TEXT NOT NULL DEFAULT 'manual',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- ------------------------------------------------------------------------------
-- 9. Personal Remote MCP Access Tokens (SHA-256 Hashed Bearer Credentials)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_mcp_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  last_used_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- ==============================================================================
-- Indexes
-- ==============================================================================
CREATE INDEX IF NOT EXISTS idx_projects_user_id ON public.projects(user_id);
CREATE INDEX IF NOT EXISTS idx_doc_assets_project_id ON public.doc_assets(project_id);
CREATE INDEX IF NOT EXISTS idx_releases_project_id ON public.releases(project_id);
CREATE INDEX IF NOT EXISTS idx_subscribers_project_id ON public.subscribers(project_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscribers_project_lower_email ON public.subscribers(project_id, lower(email));
CREATE INDEX IF NOT EXISTS idx_user_subscriptions_tier ON public.user_subscriptions(tier);
CREATE INDEX IF NOT EXISTS idx_dfy_onboardings_user_id ON public.dfy_onboardings(user_id);
CREATE INDEX IF NOT EXISTS idx_cache_store_created_at ON public.cache_store(created_at);
CREATE INDEX IF NOT EXISTS idx_project_memories_user_repo ON public.project_memories(user_id, repo_key, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_mcp_tokens_user ON public.user_mcp_tokens(user_id, created_at DESC);

-- ==============================================================================
-- Row Level Security (RLS) Enablement (All 9 Public Tables)
-- ==============================================================================
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doc_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscribers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dfy_onboardings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cache_store ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_mcp_tokens ENABLE ROW LEVEL SECURITY;

-- ==============================================================================
-- Row Level Security (RLS) Policies — Strict Tenant & User Isolation
-- ==============================================================================

-- Projects: single owner-only FOR ALL policy (removes redundant duplicate SELECT policy)
DROP POLICY IF EXISTS "Public can view project basic metadata" ON public.projects;
DROP POLICY IF EXISTS "Owners can view full project details" ON public.projects;
DROP POLICY IF EXISTS "Users can manage their own projects" ON public.projects;
CREATE POLICY "Users can manage their own projects"
  ON public.projects
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Security-invoker view exposing only safe non-secret columns under caller's projects RLS
DROP VIEW IF EXISTS public.public_projects;
CREATE VIEW public.public_projects
  WITH (security_invoker = true) AS
  SELECT id, repo_name, repo_url, slug, status, branding_color, audience_tone, created_at
  FROM public.projects;

-- Doc Assets: private to project owners (service_role bypasses RLS when needed)
DROP POLICY IF EXISTS "Public can view doc assets" ON public.doc_assets;
DROP POLICY IF EXISTS "Owners can manage doc assets" ON public.doc_assets;
CREATE POLICY "Owners can manage doc assets"
  ON public.doc_assets
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.projects
      WHERE projects.id = doc_assets.project_id
        AND projects.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.projects
      WHERE projects.id = doc_assets.project_id
        AND projects.user_id = auth.uid()
    )
  );

-- Releases: private to project owners until public changelog is enabled via server queries
DROP POLICY IF EXISTS "Public can view releases" ON public.releases;
DROP POLICY IF EXISTS "Owners can manage releases" ON public.releases;
CREATE POLICY "Owners can manage releases"
  ON public.releases
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.projects
      WHERE projects.id = releases.project_id
        AND projects.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.projects
      WHERE projects.id = releases.project_id
        AND projects.user_id = auth.uid()
    )
  );

-- Subscribers: owner SELECT only; mutations strictly via server-side service_role
DROP POLICY IF EXISTS "Public can subscribe to project releases" ON public.subscribers;
DROP POLICY IF EXISTS "Owners can view subscribers" ON public.subscribers;
CREATE POLICY "Owners can view subscribers"
  ON public.subscribers
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.projects
      WHERE projects.id = subscribers.project_id
        AND projects.user_id = auth.uid()
    )
  );

-- User Subscriptions: owner SELECT only; billing writes strictly via service_role
DROP POLICY IF EXISTS "Users can view their own subscription" ON public.user_subscriptions;
CREATE POLICY "Users can view their own subscription"
  ON public.user_subscriptions
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- DFY Onboardings: owner SELECT only; payment writes strictly via service_role
DROP POLICY IF EXISTS "Users can view their own DFY onboarding status" ON public.dfy_onboardings;
CREATE POLICY "Users can view their own DFY onboarding status"
  ON public.dfy_onboardings
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Cache Store: zero client policies; server-only via createAdminClient() (service_role)
DROP POLICY IF EXISTS "Public write cached analyses" ON public.cache_store;
DROP POLICY IF EXISTS "Public update cached analyses" ON public.cache_store;
DROP POLICY IF EXISTS "Public read cached analyses" ON public.cache_store;

-- Project Memories: strict per-user CRUD isolation
DROP POLICY IF EXISTS "Users can view their own project memories" ON public.project_memories;
CREATE POLICY "Users can view their own project memories"
  ON public.project_memories
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own project memories" ON public.project_memories;
CREATE POLICY "Users can insert their own project memories"
  ON public.project_memories
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own project memories" ON public.project_memories;
CREATE POLICY "Users can update their own project memories"
  ON public.project_memories
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own project memories" ON public.project_memories;
CREATE POLICY "Users can delete their own project memories"
  ON public.project_memories
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- User MCP Tokens: owner SELECT (non-hash columns only), INSERT, DELETE; no UPDATE
DROP POLICY IF EXISTS "Users can view their own MCP tokens" ON public.user_mcp_tokens;
CREATE POLICY "Users can view their own MCP tokens"
  ON public.user_mcp_tokens
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can create their own MCP tokens" ON public.user_mcp_tokens;
CREATE POLICY "Users can create their own MCP tokens"
  ON public.user_mcp_tokens
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own MCP tokens" ON public.user_mcp_tokens;

DROP POLICY IF EXISTS "Users can delete their own MCP tokens" ON public.user_mcp_tokens;
CREATE POLICY "Users can delete their own MCP tokens"
  ON public.user_mcp_tokens
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- ==============================================================================
-- Least-Privilege Explicit Grants (Do Not Rely on Implicit Default Privileges)
-- ==============================================================================
REVOKE ALL ON TABLE
  public.projects,
  public.doc_assets,
  public.releases,
  public.subscribers,
  public.user_subscriptions,
  public.dfy_onboardings,
  public.cache_store,
  public.project_memories,
  public.user_mcp_tokens
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.public_projects FROM PUBLIC, anon, authenticated;

-- Authenticated owner-scoped grants (further restricted by RLS above)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.projects TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.doc_assets TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.releases TO authenticated;
GRANT SELECT ON TABLE public.subscribers TO authenticated;
GRANT SELECT ON TABLE public.user_subscriptions TO authenticated;
GRANT SELECT ON TABLE public.dfy_onboardings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.project_memories TO authenticated;

-- user_mcp_tokens: hide token_hash from client SELECT; disallow client UPDATE
GRANT INSERT, DELETE ON TABLE public.user_mcp_tokens TO authenticated;
GRANT SELECT (id, user_id, label, token_prefix, last_used_at, created_at)
  ON TABLE public.user_mcp_tokens TO authenticated;

-- public_projects view: authenticated SELECT only (executes under caller's projects RLS)
GRANT SELECT ON public.public_projects TO authenticated;

-- service_role: explicit server-side access (bypasses RLS)
GRANT ALL ON TABLE
  public.projects,
  public.doc_assets,
  public.releases,
  public.subscribers,
  public.user_subscriptions,
  public.dfy_onboardings,
  public.cache_store,
  public.project_memories,
  public.user_mcp_tokens
TO service_role;

GRANT SELECT ON public.public_projects TO service_role;

-- ==============================================================================
-- Hardened Trigger Function: 5-Token Per-User Cap on public.user_mcp_tokens
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.enforce_max_mcp_tokens_per_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  existing_count INTEGER;
BEGIN
  -- Serialize concurrent token creation per user to close COUNT(*) TOCTOU race
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.user_id::pg_catalog.text, 0::bigint)
  );

  SELECT COUNT(*) INTO existing_count
  FROM public.user_mcp_tokens
  WHERE user_id = NEW.user_id;

  IF existing_count >= 5 THEN
    RAISE EXCEPTION 'Maximum of 5 active MCP access tokens allowed per account.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.enforce_max_mcp_tokens_per_user()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_max_mcp_tokens ON public.user_mcp_tokens;
CREATE TRIGGER trg_enforce_max_mcp_tokens
  BEFORE INSERT ON public.user_mcp_tokens
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_max_mcp_tokens_per_user();

-- ==============================================================================
-- Hardening: Revoke Direct RPC Execute on Supabase Event Trigger Function
-- Preserves ddl_command_end trigger (ensure_rls) which executes as owner.
-- Guarded with to_regprocedure so migration stays portable on fresh PostgreSQL.
-- ==============================================================================
DO $$
BEGIN
  IF pg_catalog.to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated';
  END IF;
END;
$$;
