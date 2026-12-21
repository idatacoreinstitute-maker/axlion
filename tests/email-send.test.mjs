import test from 'node:test';
import assert from 'node:assert/strict';
import {
  approveJob, createSharedComputer, executeApprovedJob,
  proposeJob, registerNeois, validateToolCall,
} from '../shared/neoiCloud.mjs';
import { emailSendConfig, sendNeoiEmail } from '../netlify/lib/emailSend.mjs';
import { handleNeoiCloud } from '../netlify/lib/neoiCloud.mjs';

function stateWithWebi() {
  const s = createSharedComputer('owner-1');
  return registerNeois(s, [{ id: 'webi', name: 'Webi', specialty: 'web + email' }]).state;
}
const msg = { to: 'museisabot@muse.ai', subject: 'Arkon test', body: 'Hello from Webi.' };

test('email.send validated, route1 only', () => {
  assert.equal(validateToolCall('webi', 'email.send', msg).tool, 'email.send');
  assert.match(validateToolCall('webi', 'email.send', { ...msg, to: 'nope' }).error, /not a valid/);
  const proposed = proposeJob(stateWithWebi(), {
    neoiId: 'webi', tool: 'email.send', args: msg, lane: 'runner',
  });
  assert.match(proposed.error, /route 1/);
});

test('send only after Approve; unapproved job cannot execute', async () => {
  let calls = 0;
  const proposed = proposeJob(stateWithWebi(), {
    neoiId: 'webi', tool: 'email.send', args: msg,
  });
  const early = await executeApprovedJob(proposed.state, proposed.job.id, {
    sendEmail: async () => { calls += 1; return { provider: 'brevo', messageId: 'm1' }; },
  });
  assert.match(early.error, /only approved jobs execute/);
  assert.equal(calls, 0);
  const approved = approveJob(proposed.state, proposed.job.id);
  const done = await executeApprovedJob(approved.state, proposed.job.id, {
    sendEmail: async (m) => {
      calls += 1;
      assert.deepEqual(m, msg);
      return { provider: 'brevo', messageId: 'm1' };
    },
  });
  assert.equal(calls, 1);
  assert.equal(done.job.status, 'done');
  assert.match(done.job.output, /Email sent to museisabot@muse\.ai.*via brevo, message id m1/);
  assert.equal(done.state.drafts.length, 0);
});

test('no provider env: honest draft fallback, not sent', async () => {
  const proposed = proposeJob(stateWithWebi(), {
    neoiId: 'webi', tool: 'email.send', args: msg,
  });
  const approved = approveJob(proposed.state, proposed.job.id);
  const done = await executeApprovedJob(approved.state, proposed.job.id, {});
  assert.equal(done.job.status, 'done');
  assert.match(done.job.output, /Email NOT sent.*no email provider configured.*Draft saved/);
  assert.equal(done.state.drafts.length, 1);
  assert.equal(done.state.drafts[0].status, 'draft');
});

test('provider failure: job failed, draft preserved, exact error', async () => {
  const proposed = proposeJob(stateWithWebi(), {
    neoiId: 'webi', tool: 'email.send', args: msg,
  });
  const approved = approveJob(proposed.state, proposed.job.id);
  const done = await executeApprovedJob(approved.state, proposed.job.id, {
    sendEmail: async () => { throw new Error('Brevo send failed (HTTP 401): bad key'); },
  });
  assert.equal(done.job.status, 'failed');
  assert.match(done.job.error, /Email NOT sent.*HTTP 401.*Draft saved/);
  assert.equal(done.state.drafts.length, 1);
});

test('config: Brevo primary, Resend alternate, missing names only', () => {
  assert.deepEqual(emailSendConfig({}).missing, ['BREVO_API_KEY (or MAILJET_API_KEY + MAILJET_SECRET_KEY, or ELASTICEMAIL_API_KEY, or AGENTMAIL_API_KEY + AGENTMAIL_INBOX_ID, or RESEND_API_KEY)']);
  assert.equal(emailSendConfig({ BREVO_API_KEY: 'x' }).configured, false);
  assert.deepEqual(emailSendConfig({ BREVO_API_KEY: 'x' }).missing, ['NEOI_EMAIL_FROM']);
  const brevo = emailSendConfig({ BREVO_API_KEY: 'x', NEOI_EMAIL_FROM: 'museisabot@muse.ai', RESEND_API_KEY: 'y' });
  assert.equal(brevo.provider, 'brevo');
  assert.equal(brevo.configured, true);
  const mailjet = emailSendConfig({ MAILJET_API_KEY: 'k', MAILJET_SECRET_KEY: 's', NEOI_EMAIL_FROM: 'idatacoreinstitute@gmail.com', RESEND_API_KEY: 'y' });
  assert.equal(mailjet.provider, 'mailjet');
  assert.equal(mailjet.configured, true);
  assert.deepEqual(emailSendConfig({ MAILJET_API_KEY: 'k' }).missing, ['MAILJET_SECRET_KEY', 'NEOI_EMAIL_FROM']);
  const elastic = emailSendConfig({ ELASTICEMAIL_API_KEY: 'e', NEOI_EMAIL_FROM: 'webi@example.com', RESEND_API_KEY: 'y' });
  assert.equal(elastic.provider, 'elastic');
  assert.equal(elastic.configured, true);
  assert.deepEqual(emailSendConfig({ NEOI_EMAIL_PROVIDER: 'elastic' }).missing, ['ELASTICEMAIL_API_KEY', 'NEOI_EMAIL_FROM']);
  assert.equal(emailSendConfig({ NEOI_EMAIL_PROVIDER: 'elasticemail', ELASTIC_EMAIL_API_KEY: 'e', NEOI_EMAIL_FROM: 'webi@example.com' }).provider, 'elastic');
  const agentmail = emailSendConfig({ AGENTMAIL_API_KEY: 'am_test', AGENTMAIL_INBOX_ID: 'webi@agentmail.to', RESEND_API_KEY: 'y' });
  assert.equal(agentmail.provider, 'agentmail');
  assert.equal(agentmail.configured, true);
  assert.deepEqual(emailSendConfig({ NEOI_EMAIL_PROVIDER: 'agentmail' }).missing, ['AGENTMAIL_API_KEY', 'AGENTMAIL_INBOX_ID']);
  const resend = emailSendConfig({ RESEND_API_KEY: 'y' });
  assert.equal(resend.provider, 'resend');
  assert.equal(resend.configured, true);
});

test('Brevo request shape (mock fetch, no real send)', async () => {
  let seen;
  const out = await sendNeoiEmail(
    { BREVO_API_KEY: 'test-key', NEOI_EMAIL_FROM: 'museisabot@muse.ai' }, msg,
    { fetchImpl: async (url, init) => {
      seen = { url, init };
      return { ok: true, status: 201, text: async () => JSON.stringify({ messageId: '<abc@brevo>' }) };
    } },
  );
  assert.equal(seen.url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(seen.init.headers['api-key'], 'test-key');
  const body = JSON.parse(seen.init.body);
  assert.equal(body.sender.email, 'museisabot@muse.ai');
  assert.equal(body.to[0].email, 'museisabot@muse.ai');
  assert.equal(body.textContent, msg.body);
  assert.deepEqual(out, { provider: 'brevo', messageId: '<abc@brevo>' });
});

test('Resend request shape + exact provider error', async () => {
  let seen;
  const out = await sendNeoiEmail({ RESEND_API_KEY: 're_test' }, msg, {
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return { ok: true, status: 200, text: async () => JSON.stringify({ id: 're_123' }) };
    },
  });
  assert.equal(seen.url, 'https://api.resend.com/emails');
  assert.match(JSON.parse(seen.init.body).from, /onboarding@resend\.dev/);
  assert.deepEqual(out, { provider: 'resend', messageId: 're_123' });
  await assert.rejects(
    sendNeoiEmail({ RESEND_API_KEY: 're_test' }, msg, {
      fetchImpl: async () => ({
        ok: false, status: 403,
        text: async () => JSON.stringify({ message: 'You can only send testing emails to your own email address' }),
      }),
    }),
    /Resend send failed \(HTTP 403\): You can only send testing/,
  );
});

test('status reports email env names, never values', async () => {
  const res = await handleNeoiCloud(
    { headers: {}, body: JSON.stringify({ action: 'status' }) },
    { BREVO_API_KEY: 'secret-value', NEOI_EMAIL_FROM: 'museisabot@muse.ai' },
  );
  const data = JSON.parse(res.body);
  assert.equal(data.emailConfigured, true);
  assert.equal(data.emailProvider, 'brevo');
  assert.ok(!res.body.includes('secret-value'));
});

test('Mailjet request shape + exact provider error (mock fetch, no real send)', async () => {
  let seen;
  const env = { MAILJET_API_KEY: 'mj-key', MAILJET_SECRET_KEY: 'mj-secret', NEOI_EMAIL_FROM: 'idatacoreinstitute@gmail.com' };
  const out = await sendNeoiEmail(env, msg, {
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return { ok: true, status: 200, text: async () => JSON.stringify({
        Messages: [{ Status: 'success', To: [{ Email: msg.to, MessageUUID: 'uuid-1', MessageID: 123 }] }],
      }) };
    },
  });
  assert.equal(seen.url, 'https://api.mailjet.com/v3.1/send');
  assert.equal(seen.init.headers.authorization,
    `Basic ${Buffer.from('mj-key:mj-secret').toString('base64')}`);
  const body = JSON.parse(seen.init.body);
  assert.equal(body.Messages[0].From.Email, 'idatacoreinstitute@gmail.com');
  assert.equal(body.Messages[0].To[0].Email, msg.to);
  assert.equal(body.Messages[0].TextPart, msg.body);
  assert.deepEqual(out, { provider: 'mailjet', messageId: 'uuid-1' });
  await assert.rejects(
    sendNeoiEmail(env, msg, {
      fetchImpl: async () => ({
        ok: false, status: 401,
        text: async () => JSON.stringify({ Messages: [{ Status: 'error',
          Errors: [{ ErrorMessage: 'API key authentication failed' }] }] }),
      }),
    }),
    /Mailjet send failed \(HTTP 401\): API key authentication failed/,
  );
});

test('Elastic Email v4 request shape + exact provider error (mock fetch, no real send)', async () => {
  let seen;
  const env = { ELASTICEMAIL_API_KEY: 'ee-key', NEOI_EMAIL_FROM: 'webi@example.com' };
  const out = await sendNeoiEmail(env, msg, {
    idempotencyKey: 'job-1',
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return { ok: true, status: 200, text: async () => JSON.stringify({ TransactionID: 'tx-1', MessageID: 'ee-msg-1' }) };
    },
  });
  assert.equal(seen.url, 'https://api.elasticemail.com/v4/emails/transactional');
  assert.equal(seen.init.headers['X-ElasticEmail-ApiKey'], 'ee-key');
  assert.equal(seen.init.headers['Idempotency-Key'], 'job-1');
  const body = JSON.parse(seen.init.body);
  assert.deepEqual(body.Recipients.To, [msg.to]);
  assert.match(body.Content.From, /webi@example\.com/);
  assert.equal(body.Content.Subject, msg.subject);
  assert.deepEqual(body.Content.Body, [{ ContentType: 'PlainText', Content: msg.body, Charset: 'utf-8' }]);
  assert.deepEqual(out, { provider: 'elastic', messageId: 'ee-msg-1' });
  await assert.rejects(
    sendNeoiEmail(env, msg, {
      fetchImpl: async () => ({
        ok: false, status: 400,
        text: async () => JSON.stringify({ error: 'Sender domain is not verified' }),
      }),
    }),
    /Elastic Email send failed \(HTTP 400\): Sender domain is not verified/,
  );
});

test('AgentMail request shape + exact provider error (mock fetch, no real send)', async () => {
  let seen;
  const env = { AGENTMAIL_API_KEY: 'am_test', AGENTMAIL_INBOX_ID: 'webi@agentmail.to' };
  const out = await sendNeoiEmail(env, msg, {
    idempotencyKey: 'job-2',
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return { ok: true, status: 200, text: async () => JSON.stringify({ message_id: '<am1@agentmail.to>', thread_id: 'th-1' }) };
    },
  });
  assert.equal(seen.url, 'https://api.agentmail.to/v0/inboxes/webi%40agentmail.to/messages/send');
  assert.equal(seen.init.headers.authorization, 'Bearer am_test');
  assert.equal(seen.init.headers['Idempotency-Key'], 'job-2');
  assert.deepEqual(JSON.parse(seen.init.body), { to: [msg.to], subject: msg.subject, text: msg.body });
  assert.deepEqual(out, { provider: 'agentmail', messageId: '<am1@agentmail.to>' });
  await assert.rejects(
    sendNeoiEmail(env, msg, {
      fetchImpl: async () => ({
        ok: false, status: 403,
        text: async () => JSON.stringify({ message: 'missing_permission' }),
      }),
    }),
    /AgentMail send failed \(HTTP 403\): missing_permission/,
  );
});
