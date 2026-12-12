export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { notFound } from 'next/navigation';
import { changelogEnabled } from '@/lib/env';
import PublicChangelogClient from './PublicChangelogClient';

export default function PublicChangelogPage({ params }: { params: Promise<{ slug: string }> }) {
  if (!changelogEnabled()) {
    notFound();
  }

  return <PublicChangelogClient params={params} />;
}
