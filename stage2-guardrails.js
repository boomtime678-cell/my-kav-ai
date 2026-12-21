'use strict';
const crypto = require('node:crypto');

function sameSecret(value, expected) {
  if (typeof value !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(value), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function diagnosticAuthorized(getHeader, env = process.env) {
  const secret = String(env.DIAGNOSTICS_TOKEN || '');
  if (secret) return sameSecret(getHeader('x-diagnostics-token'), secret);
  return sameSecret(getHeader('x-songs-pass'), String(env.SONGS_PASS || ''));
}
function createRunGate({ now = Date.now, cooldown = 60000 } = {}) {
  let busy = false, last = -Infinity;
  return {
    acquire() {
      if (busy || now() - last < cooldown) return false;
      busy = true; last = now(); return true;
    },
    release() { busy = false; last = now(); }
  };
}
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])]));
  return v;
}
function createToolGuard(names, max = 8) {
  const allowed = new Set(names), seen = new Map();
  let count = 0;
  return {
    async run(name, args, fn) {
      if (!allowed.has(name)) return { error: 'tool not available' };
      const key = JSON.stringify([name, canonical(args || {})]);
      if (seen.has(key)) return seen.get(key);
      if (count >= max) return { error: 'tool limit reached; summarize existing results' };
      count++;
      // Cache before awaiting: duplicates in concurrent calls share the same outcome,
      // including a failure whose external side effects might be uncertain.
      const task = Promise.resolve().then(fn);
      seen.set(key, task);
      return task;
    },
    get exhausted() { return count >= max; }
  };
}
function modelText(result) {
  const parts = result?.candidates?.[0]?.content?.parts || [];
  return parts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('').trim();
}
function modelBlocked(result) {
  const reason = result?.promptFeedback?.blockReason;
  if (reason && reason !== 'BLOCK_REASON_UNSPECIFIED') return true;
  return ['SAFETY','RECITATION','BLOCKLIST','PROHIBITED_CONTENT','SPII','IMAGE_SAFETY','IMAGE_PROHIBITED_CONTENT'].includes(result?.candidates?.[0]?.finishReason);
}
function safeFallback(result) {
  if (modelText(result) || modelBlocked(result)) return result;
  return { candidates: [{ content: { role: 'model', parts: [{ text: 'לא הצלחתי להשלים תשובה. אם ביקשת פעולה, בדוק אם היא בוצעה לפני שתנסה שוב.' }] } }] };
}
function canPersistHistory(s) { return !!s && !s.personalTurn && !s.privateContext; }
function hideSecrets(value, secretValues = []) {
  let text = String(value ?? '');
  for (const raw of secretValues) {
    const secret = String(raw || '');
    if (secret.length >= 8) text = text.split(secret).join('[redacted]').split(encodeURIComponent(secret)).join('[redacted]');
  }
  return text.replace(/(?:AIza[0-9A-Za-z_-]{20,}|GOCSPX-[0-9A-Za-z_-]+|ya29\.[0-9A-Za-z._-]+|1\/\/[0-9A-Za-z_-]+|gsk_[0-9A-Za-z_-]+|Bearer\s+[0-9A-Za-z._~+\/-]+=*)/gi, '[redacted]')
    .replace(/([?&](?:token|access_token|refresh_token|key|client_secret|pass)=)[^&\s"'<>]+/gi, '$1[redacted]');
}
// A provider callback must carry the configured secret in the POST body only.
function webhookAuthorized(req, env = process.env) {
  const expected = env.YEMOT_WEBHOOK_SECRET;
  return typeof expected === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(expected)
    && req.method === 'POST'
    && !Object.prototype.hasOwnProperty.call(req.query || {}, 'KavWebhookSecret')
    && sameSecret(req.body?.KavWebhookSecret, expected);
}
function callbackId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) return 'x';
  return crypto.createHash('sha256').update(value).digest('hex');
}
function makeConfirmation(details, run, now = Date.now()) {
  if (typeof details !== 'string' || !details.trim() || details.length > 900
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(details)) return null;
  return { details, run, at: now, nonce: crypto.randomBytes(12).toString('hex'), stage: 'preview' };
}
function confirmationInput(action, params, allowed, ttl, now = Date.now()) {
  if (!action || !allowed || now - action.at > ttl || now < action.at) return 'cancel';
  const key = (action.stage === 'preview' ? 'V' : 'C') + action.nonce;
  if (!Object.prototype.hasOwnProperty.call(params, key)) return 'stale';
  const input = params[key];
  if (action.stage === 'preview') {
    if (input !== 'None') return 'cancel';
    action.stage = 'confirm';
    return 'prompt';
  }
  if (action.stage !== 'confirm') return 'cancel';
  action.stage = 'consumed';
  return input === '1' ? 'execute' : 'cancel';
}
module.exports = { webhookAuthorized, callbackId, makeConfirmation, confirmationInput, diagnosticAuthorized, createRunGate, createToolGuard, modelText, modelBlocked, safeFallback, canPersistHistory, hideSecrets };
