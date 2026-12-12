export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { notFound } from 'next/navigation';
import { paymentsEnabled } from '@/lib/env';
import { createClient } from '@/lib/supabase/server';
import AgencyDashboardClient from './AgencyDashboardClient';

export default async function AgencyDashboardPage() {
  if (!paymentsEnabled()) {
    notFound();
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    notFound();
  }

  return <AgencyDashboardClient />;
}
