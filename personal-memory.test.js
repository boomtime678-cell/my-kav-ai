'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { callerKey, cleanFact, parseStore, createMemoryStore } = require('./personal-memory');
test('caller isolation and persistence across store instances', async () => {
  const db = new Map();
  const adapter = { read: async k => db.get(k), write: async (k,v) => { db.set(k,v); } };
  const a = createMemoryStore(adapter);
  assert.equal((await a.remember('0501234567','אני אוהב היסטוריה')).ok, true);
  assert.deepEqual(await createMemoryStore(adapter).list('0501234567'), ['אני אוהב היסטוריה']);
  assert.deepEqual(await a.list('0507654321'), []);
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
  await s.remember('0501234567','א');
  await s.remember('0501234567','ב');
  assert.equal(await s.forget('0501234567',1), true);
  assert.deepEqual(await s.list('0501234567'), ['ב']);
  assert.equal(await s.forgetAll('0501234567'), true);
  assert.deepEqual(await s.list('0501234567'), []);
});
test('malformed storage fails closed', () => {
  assert.deepEqual(parseStore('{bad'), []);
  assert.deepEqual(parseStore(JSON.stringify({foo:'bar'})), []);
});
