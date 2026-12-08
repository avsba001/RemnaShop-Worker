import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localHarness} from './sqlite-harness.mjs';
import {init} from './init.mjs';
import {subscriptionEdit} from './subscription-edit.mjs';
import {menuAction} from './menus.mjs';

test('global subscription changes are gated, single-use, version checked and not retried',async()=>{
 const h=localHarness(),db=h.getD1Database();
 const env={ADMIN_ID:'1',PANEL_SUBSCRIPTION_WRITES:'1',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'mock'};
 const view=(text,rows)=>({text,rows});
 const uuid='11111111-1111-4111-8111-111111111111';
 let state={uuid,updatedAt:'2026-12-01T00:00:00Z',randomizeHosts:false},writes=0,timeout=false;
 const submit='adm:sub:set:randomizeHosts';
 const request=async(url,opts)=>{
  assert.equal(url.href,'https://panel.invalid/api/subscription-settings');assert.equal(opts.redirect,'error');
  if(opts.method==='PATCH'){
   writes++;assert.deepEqual(JSON.parse(opts.body),{uuid,randomizeHosts:!state.randomizeHosts});
   state={...state,...JSON.parse(opts.body),updatedAt:'2026-12-03T00:00:00Z'};
   if(timeout)throw Error('timeout');
  }else assert.equal(opts.method,'GET');
  return Response.json({response:state});
 };
 const act=(action,conf=env,actor='1')=>subscriptionEdit(conf,db,actor,action,view,request);
 const preview=async()=>{const p=await act(submit);assert.match(p.rows[0][0].callback_data,/^adm:sub:confirm:/);return p.rows[0][0].callback_data};
 try{
  await init(db,[1,2,3,4,5,6].map(n=>readFileSync(new URL(`000${n}.sql`,import.meta.url),'utf8')));
  for(const [conf,actor] of [[{...env,PANEL_SUBSCRIPTION_WRITES:'0'},'1'],[env,'2']]){
   const p=await subscriptionEdit(conf,db,actor,submit,view,()=>assert.fail('unexpected request'));
   assert.equal(p.rows[0][0].callback_data,'adm:cfg:sub');
  }
  const stale=await preview();state.updatedAt='2026-12-02T00:00:00Z';await act(stale);assert.equal(writes,0);
  const valid=await preview();await Promise.all([act(valid),act(valid)]);assert.equal(writes,1);
  const uncertain=await preview();timeout=true;await act(uncertain);await act(uncertain);assert.equal(writes,2);
  const phases=(await db.prepare('SELECT status FROM subscription_changes ORDER BY rowid').all()).results.map(r=>r.status);
  assert.deepEqual(phases,['stale','applied','review']);
 }finally{h.dispose()}
});

test('Telegram subscription actions require admin and stay off by default',async()=>{
 const args={env:{ADMIN_ID:'1'},user:1,buyer:'1',cb:{id:'q',data:'adm:sub:set:randomizeHosts'},m:{message_id:1},reply:x=>x};
 const disabled=await menuAction(args);
 assert.equal(disabled.method,'editMessageText');
 assert.equal(disabled.reply_markup.inline_keyboard[0][0].callback_data,'adm:cfg:sub');
 const denied=await menuAction({...args,user:2,buyer:'2'});
 assert.equal(denied.method,'answerCallbackQuery');
});
