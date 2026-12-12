export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { isTestHarnessEnabled } from '@/lib/env';
import DashboardClient from './DashboardClient';

export default async function DashboardPage() {
  if (!isTestHarnessEnabled()) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      redirect('/auth/login?redirect=/dashboard');
    }
  }

  return <DashboardClient />;
}
