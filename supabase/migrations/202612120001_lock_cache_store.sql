-- ==============================================================================
-- Migration: C-02 Lock cache_store and eliminate permissive USING(true)/WITH CHECK(true) RLS policies
-- Safe & idempotent: can be executed repeatedly in Supabase SQL Editor.
-- ==============================================================================

-- 1. Ensure RLS is enabled on every public table
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doc_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscribers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dfy_onboardings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cache_store ENABLE ROW LEVEL SECURITY;

-- 2. Lock down public.cache_store (server-only via service_role / createAdminClient)
DROP POLICY IF EXISTS "Public write cached analyses" ON public.cache_store;
DROP POLICY IF EXISTS "Public update cached analyses" ON public.cache_store;
DROP POLICY IF EXISTS "Public read cached analyses" ON public.cache_store;
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.cache_store FROM anon, authenticated;

-- 3. Remove permissive public INSERT (WITH CHECK (true)) on public.subscribers
DROP POLICY IF EXISTS "Public can subscribe to project releases" ON public.subscribers;
REVOKE INSERT, UPDATE, DELETE ON public.subscribers FROM anon, authenticated;

-- 4. Remove overly broad public SELECT (USING (true)) policies on projects, doc_assets, releases
DROP POLICY IF EXISTS "Public can view project basic metadata" ON public.projects;
DROP POLICY IF EXISTS "Public can view doc assets" ON public.doc_assets;
DROP POLICY IF EXISTS "Public can view releases" ON public.releases;

-- 5. Ensure owner-only SELECT exists on public.projects and safe public view exists without webhook_secret/user_id
DROP POLICY IF EXISTS "Owners can view full project details" ON public.projects;
CREATE POLICY "Owners can view full project details"
  ON public.projects
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP VIEW IF EXISTS public.public_projects;
CREATE VIEW public.public_projects
  WITH (security_invoker = true) AS
  SELECT id, repo_name, repo_url, slug, status, branding_color, audience_tone, created_at
  FROM public.projects;

REVOKE ALL ON public.public_projects FROM anon, PUBLIC;
GRANT SELECT ON public.public_projects TO authenticated;
