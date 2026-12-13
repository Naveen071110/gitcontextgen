-- ==============================================================================
-- Migration: Phase A - Persistent Cloud Project Memories (RLS Owner-Isolated)
-- Safe & idempotent: can be executed repeatedly in Supabase SQL Editor.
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

DROP POLICY IF EXISTS "Users can view their own project memories" ON public.project_memories;
CREATE POLICY "Users can view their own project memories"
  ON public.project_memories FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own project memories" ON public.project_memories;
CREATE POLICY "Users can insert their own project memories"
  ON public.project_memories FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own project memories" ON public.project_memories;
CREATE POLICY "Users can update their own project memories"
  ON public.project_memories FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own project memories" ON public.project_memories;
CREATE POLICY "Users can delete their own project memories"
  ON public.project_memories FOR DELETE TO authenticated
  USING (auth.uid() = user_id);
