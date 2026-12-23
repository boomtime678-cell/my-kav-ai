'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const G = require('./stage2-guardrails');
const server = fs.readFileSync(require.resolve('./server.js'), 'utf8');
const section = (a,b) => { const i=server.indexOf(a), j=server.indexOf(b,i+a.length); assert.ok(i>=0 && j>i); return server.slice(i,j); };
test('explicit memory recall reports failures, retries fresh reads and marks context private', async()=>{
  let calls=0;
  const ctx={memoryCallerAllowed:()=>true, personalMemory:{list:async()=>{if(++calls===1)throw new Error('provider unavailable');return ['test fact'];}},
    console:{error(){}},ansFor:(s,a)=>a,sp:x=>x};
  vm.runInNewContext(section('async function loadPersonalMemory(s)','function routeMemoryCommand(s'),ctx);
  const s={auth:true,ph:'test',personalMemoryLoaded:true,personalFacts:['stale'],save:{}};
  assert.match(await ctx.memoryAnswer(s,'מה אתה זוכר עליי'),/לא הצלחתי/);
  assert.equal(s.personalMemoryLoaded,false);assert.equal(s.privateContext,true);assert.equal(s.save,null);
  assert.match(await ctx.memoryAnswer(s,'מה אתה זוכר עליי'),/test fact/);assert.equal(calls,2);
});
test('failed general memory load is not cached as empty',async()=>{
  let calls=0;const ctx={memoryCallerAllowed:()=>true,personalMemory:{list:async()=>{if(++calls===1)throw Error('temporary');return ['fact'];}},console:{error(){}}};
  vm.runInNewContext(section('async function loadPersonalMemory(s)','const MEMORY_COMMAND'),ctx);
  const s={auth:true};assert.equal((await ctx.loadPersonalMemory(s)).length,0);assert.equal(s.personalMemoryLoaded,undefined);
  assert.equal((await ctx.loadPersonalMemory(s))[0],'fact');assert.equal(s.personalMemoryLoaded,true);
});
test('memory clear is not reported successful if remote file retains data',async()=>{
  const ctx={memoryCallerAllowed:()=>true,personalMemory:{forgetAll:async()=>true,list:async()=>['old']},console:{error(){}},ansFor:(s,a)=>a,sp:x=>x};
  vm.runInNewContext(section('async function loadPersonalMemory(s)','function routeMemoryCommand(s'),ctx);
  const s={auth:true};assert.match(await ctx.memoryAnswer(s,'מחק את כל הזיכרונות שלי'),/לא הצלחתי/);
  assert.equal(s.personalMemoryLoaded,false);
});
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
    memoryCallerAllowed:()=>true,isAdmin:()=>false,PERSONAL_DECLS:[{name:'contacts_search'}],PERSONAL_NAMES:new Set(['contacts_search']),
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
  const ctx={webhookAuthorized:()=>true,app:{all:(path,fn)=>{handler=fn;}},idOf:q=>q.ApiCallId||'x',phoneOf:q=>q.ApiPhone||'',sp:x=>x,HD:'/9',calls,
    EXT_FIRST:{sys:''},newSession:(d,sys,g,extra)=>({...extra,mode:''}),memoryCallerAllowed:s=>s.ph==='test-phone',
    canRequestPin:()=>true,pinAsk:s=>{asked++;s.mode='pin';return 'PIN';},PIN_ASK:'PIN',
    pinStep:async(s,q)=>{steps++; if(q.ok){s.auth=true;s.mode='';loaded++;return 'LIST';}return 'DENIED';},
    historyStep:async()=>{loaded++;return 'LIST';},endCall:()=>{},problemSay:()=>'',console:{log(){},error(){}}};
  vm.runInNewContext(section("app.all('/history'",'// the opening message'),ctx);
  const send=async(q)=>{let val;await handler({query:{},body:q},{type(){return this;},send(v){val=v;return this;}});return val;};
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

test('Yemot authentication fails closed and accepts only a valid POST body secret',()=>{
  const env={YEMOT_WEBHOOK_SECRET:'A'.repeat(43)};
  const req={method:'POST',query:{},body:{KavWebhookSecret:env.YEMOT_WEBHOOK_SECRET}};
  assert.equal(G.webhookAuthorized(req,env),true);
  assert.equal(G.webhookAuthorized(req,{}),false);
  assert.equal(G.webhookAuthorized(req,{YEMOT_WEBHOOK_SECRET:'short'}),false);
  for(const variant of [{method:'GET'}, {body:{}}, {body:{KavWebhookSecret:['A'.repeat(43)]}}, {body:{KavWebhookSecret:'B'.repeat(43)}},{query:{KavWebhookSecret:'A'.repeat(43)}}])
    assert.equal(G.webhookAuthorized({...req,...variant},env),false);
});
test('call identity is strict and not truncated to common suffix',()=>{
  assert.equal(G.callbackId(undefined),'x');
  assert.equal(G.callbackId(['123']),'x');
  assert.equal(G.callbackId('x?query'),'x');
  assert.notEqual(G.callbackId('a'+'1'.repeat(24)),G.callbackId('b'+'1'.repeat(24)));
  assert.equal(G.callbackId('abc-123'),G.callbackId('abc-123'));
});
test('confirmation requires full preview callback and the new independent keypad parameter',()=>{
  const a=G.makeConfirmation('send message',()=>{},100);
  const p='V'+a.nonce, c='C'+a.nonce;
  assert.equal(G.confirmationInput(a,{[c]:'1'},true,1000,101),'stale');
  assert.equal(G.confirmationInput(a,{[p]:'None',[c]:'1'},true,1000,101),'prompt');
  assert.equal(G.confirmationInput(a,{[p]:'None'},true,1000,102),'stale');
  assert.equal(G.confirmationInput(a,{[p]:'None',[c]:'1'},true,1000,102),'execute');
  assert.notEqual(G.confirmationInput(a,{[c]:'1'},true,1000,102),'execute');
});
test('confirmation cancels early key, wrong key, no PIN, expired request and malformed keypad input',()=>{
  for(const [raw,allowed,time] of [['1',true,101],['None',false,101],['None',true,1200]]) {
    const a=G.makeConfirmation('send',()=>{},100);
    assert.equal(G.confirmationInput(a,{['V'+a.nonce]:raw},allowed,1000,time),'cancel');
  }
  for(const raw of ['2','None',['1'],'01','yes']) {
    const a=G.makeConfirmation('send',()=>{},100);
    assert.equal(G.confirmationInput(a,{['V'+a.nonce]:'None'},true,1000,101),'prompt');
    assert.equal(G.confirmationInput(a,{['C'+a.nonce]:raw},true,1000,102),'cancel');
  }
  assert.equal(G.makeConfirmation('X'.repeat(901),()=>{}),null);
  assert.equal(G.makeConfirmation('bad\u202e text',()=>{}),null);
});
test('model cannot execute confirmation or mutate Google without the independent capability',async()=>{
  const confirm=vm.runInNewContext(section('function confirmActionTool(', 'function draftDescription(')+'\nconfirmActionTool',{});
  assert.match(confirm({act:{run:()=>{throw Error('must not run');}}},{confirmed_by_user:true}).error,/caller/);
  let tokens=0,httpCalls=0;
  const req=vm.runInNewContext(section('async function gReq(', '\nasync function gBuffer(')+'\ngReq',{approvedGoogleWrite:{getStore:()=>false},driveToken:async()=>{tokens++;return 'fake';},http:async()=>{httpCalls++;return {ok:true};}});
  for(const method of ['POST','PATCH','DELETE','PUT'])await assert.rejects(req('test','https://example.invalid',{method}),/keypad/);
  assert.equal(tokens,0);assert.equal(httpCalls,0);
  await req('test','https://example.invalid',{});assert.equal(httpCalls,1);
});
test('model halts tool dispatch as soon as a confirmation is queued',async()=>{
  const s={auth:true};let n=0;
  const ctx={...G,HAS_PERSONAL:true,HAS_SEARCH:false,HAS_FOUND:false,HAS_DRIVE:false,HAS_PODCAST:false,MUSIC_ON:false,HAS_MEDIA:false,
    PERSONAL_HINT:'',PERSONAL_HINT2:'',GX:{hint:()=>''},GC:{hint:()=>''},ADMIN_HINT:'',PODCAST_HINT:'',SONG_HINT:'',DRIVE_PROG_HINT:'',
    memoryCallerAllowed:()=>true,isAdmin:()=>false,PERSONAL_DECLS:[{name:'one'},{name:'two'},{name:'confirm_action'}],PERSONAL_NAMES:new Set(['one','two','confirm_action']),
    personalCall:async()=>{n++;s.act={};return {confirmation_required:true};},textGen:async(body)=>{assert.ok(!body.tools[0].functionDeclarations.some(x=>x.name==='confirm_action'));return {candidates:[{content:{parts:[{functionCall:{name:'one'}},{functionCall:{name:'two'}}]}}]};}};
  const ask=vm.runInNewContext(section('async function askModel(', '\nfunction wav(')+'\naskModel',ctx);
  await ask('system',[],Date.now()+10000,s);assert.equal(n,1);
});
test('both public callback routes authenticate before handling request fields',()=>{
  for(const route of ["app.all(['/yemot', '/yemot/:e']", "app.all('/history'"]) {
    const code=server.slice(server.indexOf(route),server.indexOf(route)+300);
    assert.match(code,/if \(!webhookAuthorized\(req\)\) return res.status\(403\)/);
    assert.match(code,/const q = \{ \.\.\.req.body \}/);
  }
});

test('real server confirmation flow executes exactly once and ignores replay',async()=>{
  const {AsyncLocalStorage}=require('node:async_hooks');
  const capability=new AsyncLocalStorage();
  let n=0;
  const state={auth:true,mode:'confirm',n:2,act:G.makeConfirmation('send test',async()=>{assert.equal(capability.getStore(),true);n++;return {sent:true};})};
  const ctx={...G,ACT_TTL:600000,BUDGET:10000,TAP_EMPTY:',None',sp:x=>x,memoryCallerAllowed:()=>true,
    ansFor:(s,msg)=>{s.mode='ans';return msg;},armStatus:()=>{},sessAls:new AsyncLocalStorage(),approvedGoogleWrite:capability,
    holdStep:async(s)=>s.job,console:{error(){}}};
  const run=vm.runInNewContext(section('function confirmationPrompt(', '// the next request of a call: decides')+'\nconfirmationStep',ctx);
  const p='V'+state.act.nonce,c='C'+state.act.nonce;
  assert.match(run(state,{[p]:'None'},'test'),new RegExp(c));assert.equal(n,0);
  assert.match(await run(state,{[p]:'None',[c]:'1'},'test'),/בהצלחה/);assert.equal(n,1);
  assert.match(await run(state,{[c]:'1'},'test'),/בוטלה/);assert.equal(n,1);
});
test('real queueMailSend freezes draft and confirmation is the only dispatch point', async()=>{
  const s={auth:true,n:2,pending:{n:1,at:Date.now(),to:'test@example.invalid',subject:'subject',body:'message'}};
  let n=0,run;
  const ctx={MAIL_SEND_MAX:5,askConfirm:(s,will,details,fn)=>{run=fn;assert.match(details,/subject/);assert.match(details,/message/);return {confirmation_required:true};},mailSendTool:async()=>{n++;return {sent:true};}};
  const queue=vm.runInNewContext(section('function draftDescription(', '// ---- text helpers ----')+'\nqueueMailSend',ctx);
  assert.equal(queue(s,{},0).confirmation_required,true);assert.equal(n,0);
  s.pending={...s.pending,body:'changed'};assert.match((await run(0)).error,/changed/);assert.equal(n,0);
});
