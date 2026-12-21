'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const G = require('./stage2-guardrails');
const server = fs.readFileSync(require.resolve('./server.js'), 'utf8');
const section = (a,b) => { const i=server.indexOf(a), j=server.indexOf(b,i+a.length); assert.ok(i>=0 && j>i); return server.slice(i,j); };
test('diagnostics deny absent, empty, wrong, and legacy header when dedicated secret exists', () => {
  const get = h => k => h[k];
  const env = { DIAGNOSTICS_TOKEN: 'test-only-diagnostics', SONGS_PASS: 'test-only-music' };
  assert.equal(G.diagnosticAuthorized(get({}), {}), false);
  assert.equal(G.diagnosticAuthorized(get({'x-diagnostics-token':'wrong'}), env), false);
  assert.equal(G.diagnosticAuthorized(get({'x-songs-pass':'test-only-music'}), env), false);
  assert.equal(G.diagnosticAuthorized(get({'x-diagnostics-token':'test-only-diagnostics'}), env), true);
  assert.equal(G.diagnosticAuthorized(get({'x-songs-pass':'test-only-music'}), {SONGS_PASS:'test-only-music'}), true);
});
test('selftest concurrency and cooldown', () => {
  let t=0; const gate=G.createRunGate({now:()=>t,cooldown:60});
  assert.equal(gate.acquire(),true); t=100; assert.equal(gate.acquire(),false);
  gate.release(); t=159; assert.equal(gate.acquire(),false); t=160; assert.equal(gate.acquire(),true);
});
test('tool calls are allowlisted, bounded, and deduplicated including concurrent calls', async () => {
  let calls=0;const guard=G.createToolGuard(['contacts_search','mail_send'],2);
  const fn=async()=>({n:++calls});
  const [a,b]=await Promise.all([guard.run('contacts_search',{z:1,a:'name'},fn),guard.run('contacts_search',{a:'name',z:1},fn)]);
  assert.deepEqual(a,b);assert.equal(calls,1);
  assert.equal((await guard.run('unlisted',{},fn)).error,'tool not available');
  await guard.run('mail_send',{},fn);
  assert.equal((await guard.run('contacts_search',{a:'different'},fn)).error,'tool limit reached; summarize existing results');
  assert.equal(calls,2);
});
test('rejected ambiguous call is not replayed', async()=>{
  let n=0;const guard=G.createToolGuard(['mail_send']);
  const fn=()=>{n++;throw Error('uncertain transport failure');};
  await assert.rejects(guard.run('mail_send',{},fn));
  await assert.rejects(guard.run('mail_send',{},fn));
  assert.equal(n,1);
});
test('model fallback cannot claim success and does not retry safety blocks',()=>{
  const blocked={promptFeedback:{blockReason:'SAFETY'}};
  assert.equal(G.safeFallback(blocked),blocked);
  assert.equal(G.modelBlocked({candidates:[{finishReason:'PROHIBITED_CONTENT'}]}),true);
  assert.match(G.modelText(G.safeFallback({})),/בדוק אם היא בוצעה/);
  const good={candidates:[{content:{parts:[{thought:true,text:'hidden'},{text:'hello'}]}}]};
  assert.equal(G.modelText(good),'hello');assert.equal(G.safeFallback(good),good);
});
test('history excludes private turns and subsequent followups',()=>{
  for(const state of [{personalTurn:true},{privateContext:true},{personalTurn:true,privateContext:true}])
    assert.equal(G.canPersistHistory(state),false);
  assert.equal(G.canPersistHistory({}),true);
});
test('redacts secret-shaped and configured values',()=>{
  const output=G.hideSecrets('https://example.test/?token=private-value GOCSPX-fake-test-only Bearer abc.def test-only-config',['test-only-config']);
  for (const value of ['private-value','GOCSPX-fake-test-only','abc.def','test-only-config']) assert.ok(!output.includes(value));
});
test('actual askModel prevents duplicate tool dispatch and recovers from empty response',async()=>{
  const replies=[{candidates:[{content:{parts:[{functionCall:{name:'contacts_search',args:{query:'test'}}}]}}]},
    {candidates:[{content:{parts:[{functionCall:{name:'contacts_search',args:{query:'test'}}}]}}]}, {}, {}];
  let n=0; const requests=[];
  const ctx={...G,HAS_PERSONAL:true,HAS_SEARCH:false,HAS_FOUND:false,HAS_DRIVE:false,HAS_PODCAST:false,MUSIC_ON:false,HAS_MEDIA:false,
    PERSONAL_HINT:'',PERSONAL_HINT2:'',GX:{hint:()=>''},GC:{hint:()=>''},ADMIN_HINT:'',PODCAST_HINT:'',SONG_HINT:'',DRIVE_PROG_HINT:'',
    isAdmin:()=>false,PERSONAL_DECLS:[{name:'contacts_search'}],PERSONAL_NAMES:new Set(['contacts_search']),
    personalCall:async()=>{n++;return {results:[]};},textGen:async(body)=>{requests.push(body);return replies.shift();}};
  const ask=vm.runInNewContext(section('async function askModel(', '\nfunction wav(')+'\naskModel',ctx);
  const result=await ask('system',[],Date.now()+10000,{auth:true});
  assert.equal(n,1);assert.equal(requests.length,4);assert.equal(requests.at(-1).tools,undefined);
  assert.match(G.modelText(result),/לא הצלחתי להשלים/);
});
test('actual model safety block does not issue a retry',async()=>{
  let n=0;const blocked={promptFeedback:{blockReason:'SAFETY'}};
  const ctx={...G,HAS_PERSONAL:false,HAS_SEARCH:false,HAS_FOUND:false,HAS_DRIVE:false,HAS_PODCAST:false,MUSIC_ON:false,HAS_MEDIA:false,isAdmin:()=>false,textGen:async()=>{n++;return blocked;}};
  const ask=vm.runInNewContext(section('async function askModel(', '\nfunction wav(')+'\naskModel',ctx);
  assert.equal(await ask('system',[],Date.now()+10000,{}),blocked);assert.equal(n,1);
});
test('selftest and error routes enforce middleware and do not accept GET selftest',()=>{
  assert.match(server,/app\.post\('\/selftest', diagAuth,/);
  assert.doesNotMatch(server,/app\.get\('\/selftest'/);
  assert.match(server,/app\.get\('\/errors', diagAuth,/);
});
test('history route requires PIN before loading data, with separate session namespace',async()=>{
  let handler,loaded=0,asked=0,steps=0;
  const calls=Object.create(null);
  const ctx={app:{all:(path,fn)=>{handler=fn;}},idOf:q=>q.ApiCallId||'x',phoneOf:q=>q.ApiPhone||'',sp:x=>x,HD:'/9',calls,
    EXT_FIRST:{sys:''},newSession:(d,sys,g,extra)=>({...extra,mode:''}),memoryCallerAllowed:s=>s.ph==='test-phone',
    canRequestPin:()=>true,pinAsk:s=>{asked++;s.mode='pin';return 'PIN';},PIN_ASK:'PIN',
    pinStep:async(s,q)=>{steps++; if(q.ok){s.auth=true;s.mode='';loaded++;return 'LIST';}return 'DENIED';},
    historyStep:async()=>{loaded++;return 'LIST';},endCall:()=>{},problemSay:()=>'',console:{log(){},error(){}}};
  vm.runInNewContext(section("app.all('/history'",'// the opening message'),ctx);
  const send=async(q)=>{let val;await handler({query:q,body:{}},{type(){return this;},send(v){val=v;return this;}});return val;};
  assert.match(await send({ApiCallId:'test',ApiPhone:'other-phone'}),/אין הרשאה/);
  assert.equal(loaded,0);
  assert.equal(await send({ApiCallId:'owner',ApiPhone:'test-phone'}),'PIN');
  assert.equal(asked,1);assert.equal(loaded,0);
  assert.match(await send({ApiCallId:'owner',ApiPhone:'other-phone'}),/אין הרשאה/);
  assert.equal(await send({ApiCallId:'owner',ApiPhone:'test-phone',ok:true}),'LIST');
  assert.equal(steps,1);assert.equal(loaded,1);
  assert.ok(calls['history:owner']);assert.equal(calls.owner,undefined);
});

test('real mailSendTool consumes draft before an ambiguous network failure', async()=>{
 const s={pending:{n:1,at:Date.now(),to:'example@example.invalid',subject:'test',body:'test'},n:2};
 let attempts=0;
 const ctx={Date,Buffer,MAIL_SEND_MAX:5,GMAIL_API:'https://example.invalid/',buildMime:()=> 'test',
   gReq:async()=>{attempts++;throw Error('connection lost');},console:{log(){}}};
 const send=vm.runInNewContext(section('async function mailSendTool(', '\n// ===== שלב 1')+'\nmailSendTool',ctx);
 await assert.rejects(send(s,{},Date.now()+1000));
 assert.equal(s.pending,null);
 assert.match((await send(s,{},Date.now()+1000)).error,/no draft/);
 assert.equal(attempts,1);
});
test('real pinStep permits history only after valid PIN and rejects skip',async()=>{
 let loaded=0;const ctx={phoneKey:x=>x,digitsOf:x=>x||'',memoryCallerAllowed:()=>true,canRequestPin:()=>true,
   pinEq:x=>x==='test-pin'.replace(/\\D/g,''),pinFails:{},Date,sp:x=>x,console:{log(){},error(){}},
   historyStep:()=>{loaded++;return 'LIST';},pinAsk:()=> 'RETRY'};
 // pinStep normalizes to digits; use a fictitious PIN.
 ctx.pinEq=x=>x==='9876';
 const pin=vm.runInNewContext(section('function pinStep(', '\n// ----')+'\npinStep',ctx);
 const s={ph:'test',p:'P',historyAuth:true};
 assert.match(pin(s,{P:''},'x'),/לא ניתן לפתוח/);assert.equal(loaded,0);
 const other={ph:'test',p:'P',historyAuth:true};
 assert.equal(pin(other,{P:'9876'},'x'),'LIST');assert.equal(loaded,1);assert.equal(other.auth,true);
});
