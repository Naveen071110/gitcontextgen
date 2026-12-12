export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { isTestHarnessEnabled } from '@/lib/env';
import ProjectDetailClient from './ProjectDetailClient';

export default async function ProjectDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const resolved = await params;

  if (!isTestHarnessEnabled()) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      redirect(`/auth/login?redirect=${encodeURIComponent(`/dashboard/${resolved.id}`)}`);
    }
  }

  return <ProjectDetailClient params={params} />;
}
