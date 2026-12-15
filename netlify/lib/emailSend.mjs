// Neoi real email send — server-side provider abstraction.
//
// Free route, no card/phone/domain purchase:
// - Brevo (primary): free 300/day, HTTPS API, one verified
//   single sender (e.g. museisabot@muse.ai) can send to any
//   recipient. Env: BREVO_API_KEY + NEOI_EMAIL_FROM.
// - Mailjet (alternate): free tier, HTTPS Send API v3.1, Basic
//   auth with an API key + secret key pair, From must be a
//   validated sender in that account. Env: MAILJET_API_KEY +
//   MAILJET_SECRET_KEY + NEOI_EMAIL_FROM (the validated sender).
// - Resend (alternate): free 100/day, 3000/month. Without a
//   verified domain the test sender onboarding@resend.dev can
//   only deliver to the Resend account email. Env:
//   RESEND_API_KEY (+ optional NEOI_EMAIL_FROM on a verified
//   domain; defaults to the test sender).
// NEOI_EMAIL_PROVIDER=brevo|mailjet|resend forces a provider;
// otherwise Brevo wins when its key is set, then Mailjet, then Resend.
// Keys live in Vercel env only — never frontend/repo/chat/logs.
export function emailSendConfig(env = process.env) {
  const forced = String(env.NEOI_EMAIL_PROVIDER ?? '').trim().toLowerCase();
  const brevoKey = env.BREVO_API_KEY || '';
  const mailjetKey = env.MAILJET_API_KEY || '';
  const mailjetSecret = env.MAILJET_SECRET_KEY || '';
  const resendKey = env.RESEND_API_KEY || '';
  const from = String(env.NEOI_EMAIL_FROM ?? '').trim();
  const fromName = String(env.NEOI_EMAIL_FROM_NAME ?? 'Axlion Neoi').trim() || 'Axlion Neoi';
  let provider = '';
  if (forced === 'brevo' || forced === 'mailjet' || forced === 'resend') provider = forced;
  else if (brevoKey) provider = 'brevo';
  else if (mailjetKey || mailjetSecret) provider = 'mailjet';
  else if (resendKey) provider = 'resend';
  const missing = [];
  if (!provider) missing.push('BREVO_API_KEY (or MAILJET_API_KEY + MAILJET_SECRET_KEY, or RESEND_API_KEY)');
  else if (provider === 'brevo') {
    if (!brevoKey) missing.push('BREVO_API_KEY');
    if (!from) missing.push('NEOI_EMAIL_FROM');
  } else if (provider === 'mailjet') {
    if (!mailjetKey) missing.push('MAILJET_API_KEY');
    if (!mailjetSecret) missing.push('MAILJET_SECRET_KEY');
    if (!from) missing.push('NEOI_EMAIL_FROM');
  } else if (!resendKey) missing.push('RESEND_API_KEY');
  return {
    provider, brevoKey, mailjetKey, mailjetSecret, resendKey, from, fromName,
    configured: Boolean(provider) && missing.length === 0,
    missing,
  };
}

function providerError(provider, status, data, text) {
  const nested = data?.Messages?.[0]?.Errors?.[0]?.ErrorMessage;
  const detail = data?.message || data?.name || nested || text.slice(0, 300);
  return new Error(`${provider} send failed (HTTP ${status}): ${detail}`);
}

/**
 * Send one plain-text email. Returns { provider, messageId }.
 * Throws exact provider errors; never fakes a send.
 */
export async function sendNeoiEmail(env, { to, subject, body }, deps = {}) {
  const cfg = emailSendConfig(env);
  if (!cfg.configured) {
    throw new Error(
      `Email provider not configured. Missing Vercel env: ${cfg.missing.join(', ')}. Nothing sent.`);
  }
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (!fetchImpl) throw new Error('No fetch available in this runtime.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 15000);
  try {
    if (cfg.provider === 'brevo') {
      const res = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'api-key': cfg.brevoKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: cfg.fromName, email: cfg.from },
          to: [{ email: to }],
          subject,
          textContent: body,
        }),
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = null; }
      if (!res.ok) throw providerError('Brevo', res.status, data, text);
      return { provider: 'brevo', messageId: String(data?.messageId ?? '') };
    }
    if (cfg.provider === 'mailjet') {
      const basic = Buffer.from(`${cfg.mailjetKey}:${cfg.mailjetSecret}`).toString('base64');
      const res = await fetchImpl('https://api.mailjet.com/v3.1/send', {
        method: 'POST',
        signal: controller.signal,
        headers: { authorization: `Basic ${basic}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          Messages: [{
            From: { Email: cfg.from, Name: cfg.fromName },
            To: [{ Email: to }],
            Subject: subject,
            TextPart: body,
          }],
        }),
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = null; }
      const first = data?.Messages?.[0];
      if (!res.ok || first?.Status === 'error') throw providerError('Mailjet', res.status, data, text);
      const sentTo = first?.To?.[0] ?? {};
      return { provider: 'mailjet', messageId: String(sentTo.MessageUUID ?? sentTo.MessageID ?? '') };
    }
    const from = cfg.from || 'onboarding@resend.dev';
    const headers = {
      authorization: `Bearer ${cfg.resendKey}`,
      'content-type': 'application/json',
    };
    if (deps.idempotencyKey) headers['Idempotency-Key'] = String(deps.idempotencyKey).slice(0, 256);
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        from: `${cfg.fromName} <${from}>`,
        to: [to],
        subject,
        text: body,
      }),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) throw providerError('Resend', res.status, data, text);
    return { provider: 'resend', messageId: String(data?.id ?? '') };
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error(`${cfg.provider} send timed out. Nothing confirmed sent.`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
