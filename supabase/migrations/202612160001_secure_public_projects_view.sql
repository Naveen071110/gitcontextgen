-- ==============================================================================
-- Migration: P0-2 Secure public.public_projects view with security_invoker = true
-- Prevents RLS bypass & anonymous enumeration of user projects via PostgREST.
-- Safe & idempotent: can be executed repeatedly in Supabase SQL Editor.
-- ==============================================================================

DROP VIEW IF EXISTS public.public_projects;

CREATE VIEW public.public_projects
  WITH (security_invoker = true) AS
  SELECT id, repo_name, repo_url, slug, status, branding_color, audience_tone, created_at
  FROM public.projects;

REVOKE ALL ON public.public_projects FROM anon, PUBLIC;
GRANT SELECT ON public.public_projects TO authenticated;
