-- ==============================================================================
-- GitContextGen / DriftGuard - Production PostgreSQL Schema & Security Policies
-- Compatible with Supabase PostgreSQL & Auth (Row Level Security enabled)
-- ==============================================================================

-- 1. Projects Workspace Table
CREATE TABLE IF NOT EXISTS public.projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  repo_name TEXT,
  repo_url TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  status TEXT DEFAULT 'completed' CHECK (status IN ('analyzing', 'completed', 'failed')),
  analysis_results JSONB,
  branding_color TEXT DEFAULT '#6366f1',
  audience_tone TEXT DEFAULT 'technical' CHECK (audience_tone IN ('technical', 'marketing')),
  webhook_secret TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 2. Documentation Assets Table (Context Specs & Architecture Diagrams)
CREATE TABLE IF NOT EXISTS public.doc_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('context', 'architecture')),
  content TEXT NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 3. Releases Table (Automated Push Release Notes)
CREATE TABLE IF NOT EXISTS public.releases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  version_tag TEXT NOT NULL,
  commit_summary TEXT NOT NULL,
  generated_notes TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 4. Subscribers Table (Changelog Email Broadcast Recipients)
CREATE TABLE IF NOT EXISTS public.subscribers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  CONSTRAINT unique_project_subscriber UNIQUE (project_id, email)
);

-- ==============================================================================
-- Indexes for High-Performance Querying
-- ==============================================================================
CREATE INDEX IF NOT EXISTS idx_projects_user_id ON public.projects(user_id);
CREATE INDEX IF NOT EXISTS idx_projects_slug ON public.projects(slug);
CREATE INDEX IF NOT EXISTS idx_doc_assets_project_id ON public.doc_assets(project_id);
CREATE INDEX IF NOT EXISTS idx_releases_project_id ON public.releases(project_id);
CREATE INDEX IF NOT EXISTS idx_subscribers_project_id ON public.subscribers(project_id);

-- ==============================================================================
-- Row Level Security (RLS) Policies - Strict Tenant & User Isolation
-- ==============================================================================

-- Enable RLS on all tables
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doc_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscribers ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- Projects Policies
-- ------------------------------------------------------------------------------
-- Project Owners have full access to their own projects
CREATE POLICY "Users can manage their own projects"
  ON public.projects
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Restrict direct table SELECT to project owners only; prevent anon harvesting of webhook_secret & user_id
CREATE POLICY "Owners can view full project details"
  ON public.projects
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Security-invoker view exposing only safe non-secret columns under caller's projects RLS
DROP VIEW IF EXISTS public.public_projects;
CREATE VIEW public.public_projects
  WITH (security_invoker = true) AS
  SELECT id, repo_name, repo_url, slug, status, branding_color, audience_tone, created_at
  FROM public.projects;

REVOKE ALL ON public.public_projects FROM anon, PUBLIC;
GRANT SELECT ON public.public_projects TO authenticated;

-- ------------------------------------------------------------------------------
-- Doc Assets Policies
-- ------------------------------------------------------------------------------
-- Only workspace owners can insert/update/delete doc assets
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

-- Doc assets are private to project owners (service_role bypasses RLS when needed)

-- ------------------------------------------------------------------------------
-- Releases Policies
-- ------------------------------------------------------------------------------
-- Workspace owners can manage releases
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

-- Releases are private to project owners until public changelog is enabled via server queries

-- ------------------------------------------------------------------------------
-- Subscribers Policies
-- ------------------------------------------------------------------------------
-- Subscriber mutations must pass server-side validation/rate-limiting via service_role (never direct anon PostgREST writes)

-- Only workspace owners can view their subscriber email list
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

-- ==============================================================================
-- 5. User Subscriptions Table (Dodo Payments Entitlements & Tiers)
-- ==============================================================================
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

-- ==============================================================================
-- 6. Done-For-You (DFY) Team Onboarding Table ($299 Upsell)
-- ==============================================================================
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

CREATE INDEX IF NOT EXISTS idx_user_subscriptions_user_id ON public.user_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_subscriptions_tier ON public.user_subscriptions(tier);
CREATE INDEX IF NOT EXISTS idx_dfy_onboardings_user_id ON public.dfy_onboardings(user_id);

ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dfy_onboardings ENABLE ROW LEVEL SECURITY;

-- Subscriptions Policies
CREATE POLICY "Users can view their own subscription"
  ON public.user_subscriptions
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- DFY Onboardings Policies
CREATE POLICY "Users can view their own DFY onboarding status"
  ON public.dfy_onboardings
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);



-- ==============================================================================
-- 7. Public L2 Analysis Cache Store (12-Hour GitHub Rate-Limit Shield)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.cache_store (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  repo_key TEXT NOT NULL UNIQUE,
  analysis_results JSONB NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cache_store_repo_key ON public.cache_store(repo_key);
CREATE INDEX IF NOT EXISTS idx_cache_store_created_at ON public.cache_store(created_at);

ALTER TABLE public.cache_store ENABLE ROW LEVEL SECURITY;

-- Locked down: cache_store is read/written exclusively by server-side createAdminClient() (service_role)
REVOKE ALL ON public.cache_store FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.subscribers FROM anon, authenticated;

-- ==============================================================================
-- 8. Persistent Cloud Project Memories (Universal LLM Second Brain)
-- ==============================================================================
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

CREATE INDEX IF NOT EXISTS idx_project_memories_user_repo ON public.project_memories(user_id, repo_key, updated_at DESC);

ALTER TABLE public.project_memories ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own project memories"
  ON public.project_memories FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own project memories"
  ON public.project_memories FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own project memories"
  ON public.project_memories FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own project memories"
  ON public.project_memories FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- ==============================================================================
-- 9. Personal Remote MCP Access Tokens (SHA-256 Hashed Bearer Credentials)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.user_mcp_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  last_used_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_mcp_tokens_user ON public.user_mcp_tokens(user_id, created_at DESC);

ALTER TABLE public.user_mcp_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own MCP tokens"
  ON public.user_mcp_tokens FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Users can create their own MCP tokens"
  ON public.user_mcp_tokens FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own MCP tokens"
  ON public.user_mcp_tokens FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own MCP tokens"
  ON public.user_mcp_tokens FOR DELETE TO authenticated
  USING (auth.uid() = user_id);
