-- Phase C: Personal Remote MCP Access Tokens (SHA-256 Hashed Bearer Credentials)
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

DROP POLICY IF EXISTS "Users can view their own MCP tokens" ON public.user_mcp_tokens;
CREATE POLICY "Users can view their own MCP tokens"
  ON public.user_mcp_tokens FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can create their own MCP tokens" ON public.user_mcp_tokens;
CREATE POLICY "Users can create their own MCP tokens"
  ON public.user_mcp_tokens FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own MCP tokens" ON public.user_mcp_tokens;
CREATE POLICY "Users can update their own MCP tokens"
  ON public.user_mcp_tokens FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own MCP tokens" ON public.user_mcp_tokens;
CREATE POLICY "Users can delete their own MCP tokens"
  ON public.user_mcp_tokens FOR DELETE TO authenticated
  USING (auth.uid() = user_id);
