'use strict';

// Opt-in personal facts, separate from call transcripts.
// The adapter must implement read(key) -> Promise<string|null> and write(key,text) -> Promise<void>.
// Never store passwords, API tokens, payment details, or medical information here.
const MAX_FACTS = 20;
const MAX_FACT_LENGTH = 240;
const MAX_STORE_BYTES = 8000;
function callerKey(phone) {
  const p = String(phone || '').replace(/\D/g, '');
  if (!/^\d{7,15}$/.test(p)) return null;
  return 'personal-memory-v1-' + p;
}
function cleanFact(value) {
  const v = String(value || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!v || v.length > MAX_FACT_LENGTH) return null;
  if (/\b(?:AIza[\w-]{20,}|sk-[\w-]{12,}|1\/\/\S+)\b/.test(v)) return null;
  return v;
}
function parseStore(raw) {
  // Only the adapter's confirmed missing-file result means an empty store.
  if (raw == null) return [];
  if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > MAX_STORE_BYTES)
    throw new Error('invalid personal memory store');
  let v;
  try { v = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { throw new Error('invalid personal memory store'); }
  if (!Array.isArray(v) || v.length > MAX_FACTS || v.some(x => typeof x !== 'string' || cleanFact(x) !== x))
    throw new Error('invalid personal memory store');
  return v;
}
function createMemoryStore(adapter) {
  if (!adapter || typeof adapter.read !== 'function' || typeof adapter.write !== 'function') throw new TypeError('storage adapter required');
  // Per-caller queue avoids concurrent writes overwriting each other.
  const queue = new Map();
  const transact = (key, fn) => {
    const previous = queue.get(key) || Promise.resolve();
    const next = previous.catch(() => {}).then(fn);
    queue.set(key, next);
    next.finally(() => { if (queue.get(key) === next) queue.delete(key); }).catch(() => {});
    return next;
  };
  async function list(phone) {
    const key = callerKey(phone);
    return key ? parseStore(await adapter.read(key)) : [];
  }
  async function remember(phone, fact) {
    const key = callerKey(phone), value = cleanFact(fact);
    if (!key || !value) return { ok: false, reason: 'invalid' };
    return transact(key, async () => {
      const items = parseStore(await adapter.read(key));
      if (items.includes(value)) return { ok: true, count: items.length };
      if (items.length >= MAX_FACTS) return { ok: false, reason: 'full' };
      items.push(value);
      const encoded = JSON.stringify(items);
      if (Buffer.byteLength(encoded, 'utf8') > MAX_STORE_BYTES) return { ok: false, reason: 'full' };
      await adapter.write(key, encoded);
      return { ok: true, count: items.length };
    });
  }
  async function forget(phone, index) {
    const key = callerKey(phone);
    if (!key || !Number.isInteger(index) || index < 1) return false;
    return transact(key, async () => {
      const items = parseStore(await adapter.read(key));
      if (index > items.length) return false;
      items.splice(index - 1, 1);
      await adapter.write(key, JSON.stringify(items));
      return true;
    });
  }
  async function forgetAll(phone) {
    const key = callerKey(phone);
    if (!key) return false;
    return transact(key, async () => { await adapter.write(key, '[]'); return true; });
  }
  return { list, remember, forget, forgetAll };
}
module.exports = { callerKey, cleanFact, parseStore, createMemoryStore };
