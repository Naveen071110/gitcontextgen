import { NextResponse } from 'next/server';
import { changelogEnabled } from '@/lib/env';
import { generateReleaseNotes } from '@/lib/ai-engine';
import { getProjectById, addReleaseDb, getSubscribers } from '@/lib/db';
import { sendBroadcastEmail } from '@/lib/resend';

export const dynamic = 'force-dynamic';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Validates GitHub HMAC-SHA256 signature using Web Crypto API (Universal Edge & Node)
 */
async function verifyGitHubSignature(secret: string, headerSignature: string | null, rawBody: string): Promise<boolean> {
  if (!headerSignature || !headerSignature.startsWith('sha256=')) {
    return false;
  }
  const expectedSig = headerSignature.slice(7);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signatureBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody));
  const hexSignature = Array.from(new Uint8Array(signatureBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  if (expectedSig.length !== hexSignature.length) return false;
  let diff = 0;
  for (let i = 0; i < hexSignature.length; i++) {
    diff |= expectedSig.charCodeAt(i) ^ hexSignature.charCodeAt(i);
  }
  return diff === 0;
}

// Cache recent GitHub delivery IDs to defend against replay attacks (1-hour TTL)
const processedDeliveryIds = new Map<string, number>();

function checkAndRecordDelivery(deliveryId: string | null): boolean {
  if (!deliveryId) return true;
  const now = Date.now();
  for (const [id, ts] of processedDeliveryIds.entries()) {
    if (now - ts > 3600000) processedDeliveryIds.delete(id);
  }
  if (processedDeliveryIds.has(deliveryId)) return false;
  processedDeliveryIds.set(deliveryId, now);
  return true;
}

export async function POST(request: Request) {
  if (!changelogEnabled()) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  try {
    const url = new URL(request.url);
    const projectId = url.searchParams.get('project_id');
    const signature = request.headers.get('x-hub-signature-256');
    const deliveryId = request.headers.get('x-github-delivery');
    const webhookSecret = process.env.GITHUB_WEBHOOK_SECRET;

    // 0. Fail-Closed: Require configured webhook secret
    if (!webhookSecret) {
      console.error('FATAL: GITHUB_WEBHOOK_SECRET is not configured on server.');
      return NextResponse.json(
        { error: 'Server security configuration error: Webhook verification unavailable.' },
        { status: 500 }
      );
    }

    const rawBody = await request.text();

    // 1. Enforce HMAC Signature Security
    const isValid = await verifyGitHubSignature(webhookSecret, signature, rawBody);
    if (!isValid) {
      return NextResponse.json(
        { error: 'Unauthorized: Invalid or missing X-Hub-Signature-256 HMAC signature.' },
        { status: 401 }
      );
    }

    // 2. Defend against Webhook Replay Attacks
    if (deliveryId && !checkAndRecordDelivery(deliveryId)) {
      return NextResponse.json(
        { message: 'Duplicate webhook delivery acknowledged.' },
        { status: 200 }
      );
    }

    if (!projectId) {
      return NextResponse.json(
        { error: 'Missing required project_id query parameter.' },
        { status: 400 }
      );
    }

    const project = await getProjectById(projectId);
    if (!project) {
      return NextResponse.json(
        { error: 'Referenced project workspace not found.' },
        { status: 404 }
      );
    }

    let payload: any;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    // Check if event is a GitHub push event with commits
    const commits = payload.commits || [];
    const ref = payload.ref || 'refs/heads/main';

    if (commits.length === 0) {
      return NextResponse.json({
        message: 'No commits detected in payload. Webhook acknowledged.',
        received: true,
      });
    }

    const repoName = payload.repository?.full_name || project.repo_url.replace('https://github.com/', '');

    // 1. Format commit messages
    const formattedCommits = commits.map((c: any) => ({
      message: c.message || 'Updated code',
      author: c.author?.name || c.committer?.name || 'Developer',
      sha: c.id ? c.id.substring(0, 7) : undefined,
    }));

    // 2. Generate Release Notes using AI Engine (with Audience Tone setting)
    const tone = project?.audience_tone || 'technical';
    const generatedNotes = await generateReleaseNotes(repoName, formattedCommits, tone);

    // 3. Create Release entry
    const tag = `v1.${Date.now().toString().slice(-4)}`;
    const summary = formattedCommits[0]?.message || 'Automated GitHub push updates';

    const release = await addReleaseDb(projectId, tag, summary, generatedNotes);

    // 4. Broadcast via Email to all Subscribers individually for privacy & reliability
    const subscribers = await getSubscribers(projectId);
    const subscriberEmails = subscribers.map((s) => s.email).filter(Boolean);

    if (subscriberEmails.length > 0) {
      const emailHtml = `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; background: #0b0f19; color: #f8fafc; padding: 24px; border-radius: 12px;">
          <h1 style="color: #6366f1; margin-top: 0;">🚀 Automatic Release: ${escapeHtml(tag)}</h1>
          <p style="color: #94a3b8;">Repository: <strong>${escapeHtml(repoName)}</strong> (${escapeHtml(ref)})</p>
          <p style="color: #94a3b8;">Audience Tone: <strong>${escapeHtml(tone.toUpperCase())}</strong></p>
          <hr style="border-color: #1e293b;" />
          <div style="line-height: 1.6; font-size: 14px;">
            ${escapeHtml(generatedNotes).replace(/\n/g, '<br/>')}
          </div>
          <hr style="border-color: #1e293b; margin-top: 24px;" />
          <p style="font-size: 11px; color: #64748b;">GitContextGen • Automated Release Engine</p>
        </div>
      `;

      // Broadcast individual emails to prevent subscriber email disclosure
      await Promise.allSettled(
        subscriberEmails.slice(0, 50).map((email) =>
          sendBroadcastEmail({
            to: [email],
            subject: `[${repoName}] Automated Release ${tag} is live!`,
            html: emailHtml,
          })
        )
      );
    }

    return NextResponse.json({
      success: true,
      releaseId: release.id,
      versionTag: tag,
      subscribersNotified: subscriberEmails.length,
    });
  } catch (err: any) {
    const requestId = 'wh_gh_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
    console.error(`[GitHub Webhook] [${requestId}] Error handling push webhook:`, err);
    return NextResponse.json(
      { error: 'Webhook processing failed', requestId },
      { status: 500 }
    );
  }
}
