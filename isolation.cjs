'use strict';
// Isolated Kav AI deployment. No secret values belong in the repository.
const crypto = require('node:crypto');
function canonicalPhone(v) {
  const n = String(v || '').replace(/[^0-9]/g, '');
  const local = n.startsWith('972') ? '0' + n.slice(3) : n;
  return /^0[0-9]{8,9}$/.test(local) ? local : '';
}
function equal(a, b) {
  const x = Buffer.from(typeof a === 'string' ? a : '');
  const y = Buffer.from(typeof b === 'string' ? b : '');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function config(env = process.env) {
  if (env.KAV_ACTIVE !== '1') throw Error('KAV_ACTIVE must be enabled explicitly');
  const number = canonicalPhone(env.KAV_SYSTEM_NUMBER);
  const owner = canonicalPhone(env.KAV_OWNER_PHONE);
  const raw = String(env.YEMOT_TOKEN || '');
  if (!number || !owner || !raw.includes(':') || canonicalPhone(raw.split(':')[0]) !== number || !raw.split(':').slice(1).join(':').trim()) throw Error('Dedicated Yemot number, matching credential and owner required');
  if (!/^[a-zA-Z0-9_-]{32,128}$/.test(env.KAV_WEBHOOK_SECRET || '')) throw Error('Strong webhook secret required');
  if (!env.GEMINI_API_KEYS || !env.GEMINI_TTS_KEYS) throw Error('Both separate Gemini key settings are required');
  if (env.EXT_PATH !== '5' || env.HISTORY_EXT !== '9' || env.EXTENSIONS) throw Error('Only extensions 5 and 9 are allowed');
  if (env.KAV_GOOGLE_ENABLED !== '1' && ['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GOOGLE_REFRESH_TOKEN'].some(k=>env[k])) throw Error('Google authorization must be separately enabled');
  if (env.KAV_GOOGLE_ENABLED === '1' && !/^\d{6,}$/.test(env.PERSONAL_PIN || '')) throw Error('A personal PIN of six or more digits is required');
  if (env.KAV_GOOGLE_ENABLED === '1' && canonicalPhone(env.PERSONAL_PHONES) !== owner) throw Error('Personal access must be limited to the one owner');
  return { number, owner, secret: env.KAV_WEBHOOK_SECRET };
}
function guard(c) {
  let minute = -1, count = 0;
  return (req, res, next) => {
    if (req.path === '/' && req.method === 'GET') return next();
    const ext = req.path === '/yemot' ? '5' : req.path === '/history' ? '9' : null;
    if (!ext || !['GET','POST'].includes(req.method)) return res.status(404).type('text/plain').send('not found');
    const q = {...req.query, ...req.body};
    const did = canonicalPhone(q.ApiDID);
    const real = canonicalPhone(q.ApiRealDID);
    const extension = typeof q.ApiExtension === 'string' ? q.ApiExtension.replace(/^\/+|\/+$/g, '') : '';
    if (!equal(q.kav_secret, c.secret) || (did !== c.number && real !== c.number) || canonicalPhone(q.ApiPhone) !== c.owner || extension !== ext || typeof q.ApiCallId !== 'string' || !/^[a-zA-Z0-9-]{10,128}$/.test(q.ApiCallId)) return res.status(403).type('text/plain').send('id_list_message=t-אין הרשאה לקו');
    const m = Math.floor(Date.now()/60000);
    if (m !== minute) { minute=m; count=0; }
    if (++count > 240) return res.status(429).type('text/plain').send('id_list_message=t-נא להמתין ולנסות שוב');
    return next();
  };
}
module.exports = {canonicalPhone, config, guard};
