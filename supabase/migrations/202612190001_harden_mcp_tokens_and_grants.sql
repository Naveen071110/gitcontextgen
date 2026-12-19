-- ==============================================================================
-- Migration: Phase 1 Hardening — MCP token column privileges, 5-token DB cap,
-- least-privilege grants, and case-insensitive subscriber uniqueness.
-- Safe & idempotent: can be executed repeatedly in Supabase SQL Editor.
-- ==============================================================================

-- 1. Revoke anonymous & PUBLIC access across private tables
REVOKE ALL ON public.projects FROM anon, PUBLIC;
REVOKE ALL ON public.doc_assets FROM anon, PUBLIC;
REVOKE ALL ON public.releases FROM anon, PUBLIC;
REVOKE ALL ON public.subscribers FROM anon, PUBLIC;
REVOKE ALL ON public.user_subscriptions FROM anon, PUBLIC;
REVOKE ALL ON public.dfy_onboardings FROM anon, PUBLIC;
REVOKE ALL ON public.cache_store FROM anon, authenticated, PUBLIC;
REVOKE ALL ON public.project_memories FROM anon, PUBLIC;
REVOKE ALL ON public.user_mcp_tokens FROM anon, PUBLIC;

-- 2. Billing tables are read-only for authenticated users (writes strictly service_role)
REVOKE INSERT, UPDATE, DELETE ON public.user_subscriptions FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.dfy_onboardings FROM authenticated;

-- 3. Remove unused UPDATE policy/grant on user_mcp_tokens and hide token_hash from client SELECT
DROP POLICY IF EXISTS "Users can update their own MCP tokens" ON public.user_mcp_tokens;
REVOKE SELECT, UPDATE ON public.user_mcp_tokens FROM authenticated;
GRANT SELECT (id, user_id, label, token_prefix, last_used_at, created_at)
  ON public.user_mcp_tokens TO authenticated;

-- 4. Enforce maximum of 5 MCP tokens per user at the database layer (prevents PostgREST bypass)
CREATE OR REPLACE FUNCTION public.enforce_max_mcp_tokens_per_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO existing_count
  FROM public.user_mcp_tokens
  WHERE user_id = NEW.user_id;

  IF existing_count >= 5 THEN
    RAISE EXCEPTION 'Maximum of 5 active MCP access tokens allowed per account.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_max_mcp_tokens ON public.user_mcp_tokens;
CREATE TRIGGER trg_enforce_max_mcp_tokens
  BEFORE INSERT ON public.user_mcp_tokens
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_max_mcp_tokens_per_user();

-- 5. Case-insensitive unique index for subscribers (prevents duplicate emails by casing)
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscribers_project_lower_email
  ON public.subscribers (project_id, lower(email));
