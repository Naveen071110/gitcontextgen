export interface SendEmailPayload {
  to: string[];
  subject: string;
  html: string;
  from?: string;
}

export async function sendBroadcastEmail(payload: SendEmailPayload): Promise<{ success: boolean; data?: any; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = (payload.from || process.env.EMAIL_FROM || process.env.RESEND_FROM_EMAIL || '').trim();

  if (!apiKey || !fromEmail) {
    console.warn('[Resend Disabled] Email sending skipped (RESEND_API_KEY or EMAIL_FROM is not configured).');
    return {
      success: false,
      error: 'Email sending is not configured.',
    };
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
      }),
      signal: AbortSignal.timeout(10000),
    });

    const data = await response.json();

    if (!response.ok) {
      return {
        success: false,
        error: data.message || `Resend API returned status ${response.status}`,
      };
    }

    return { success: true, data };
  } catch (err: any) {
    console.error('Error dispatching email via Resend API:', err);
    return { success: false, error: err?.message || 'Failed to send email broadcast.' };
  }
}
