'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { callerKey, cleanFact, parseStore, createMemoryStore } = require('./personal-memory');
test('caller isolation and persistence across store instances', async () => {
  const db = new Map();
  const adapter = { read: async k => db.get(k), write: async (k,v) => { db.set(k,v); } };
  const a = createMemoryStore(adapter);
  assert.equal((await a.remember('0500000091','אני אוהב היסטוריה')).ok, true);
  assert.deepEqual(await createMemoryStore(adapter).list('0500000091'), ['אני אוהב היסטוריה']);
  assert.deepEqual(await a.list('0500000092'), []);
});
test('invalid caller and secret-shaped data rejected', async () => {
  assert.equal(callerKey(''), null);
  assert.equal(cleanFact('AIza'+'x'.repeat(30)), null);
  const s = createMemoryStore({ read: async () => '', write: async () => {} });
  assert.equal((await s.remember('', 'שלום')).ok, false);
});
test('forget one and all', async () => {
  const db = new Map();
  const s = createMemoryStore({ read: async k => db.get(k), write: async (k,v) => { db.set(k,v); } });
  await s.remember('0500000091','א');
  await s.remember('0500000091','ב');
  assert.equal(await s.forget('0500000091',1), true);
  assert.deepEqual(await s.list('0500000091'), ['ב']);
  assert.equal(await s.forgetAll('0500000091'), true);
  assert.deepEqual(await s.list('0500000091'), []);
});
test('malformed storage fails closed', () => {
  assert.deepEqual(parseStore('{bad'), []);
  assert.deepEqual(parseStore(JSON.stringify({foo:'bar'})), []);
});
test('first save: missing file (null) creates one write', async () => {
  const writes = [];
  const s = createMemoryStore({ read: async () => null, write: async (k, v) => { writes.push([k, v]); } });
  assert.equal((await s.remember('0500000091', 'אני אוהב היסטוריה')).ok, true);
  assert.equal(writes.length, 1);
  assert.deepEqual(await createMemoryStore({ read: async () => null, write: async () => {} }).list('0500000091'), []);
});
test('provider error on read: no write happens', async () => {
  const writes = [];
  const s = createMemoryStore({ read: async () => { throw new Error('denied'); }, write: async (k, v) => { writes.push(v); } });
  await assert.rejects(() => s.remember('0500000091', 'שלום'));
  assert.equal(writes.length, 0);
});
