import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {route} from './telegram.mjs';
import {localHarness} from './sqlite-harness.mjs';

test('private Telegram checkout: auth, replay, ownership, stale quote, stock',async()=>{
 const h=localHarness(),DB=h.getD1Database();
 try{
  for(const f of Array.from({length:20},(_,i)=>String(i+1).padStart(4,'0')))for(const s of readFileSync(new URL(`./${f}.sql`,import.meta.url),'utf8').match(/CREATE (?:TABLE[\s\S]*?\) STRICT;|TRIGGER[\s\S]*?\nEND;)/g))DB.prepare(s).run();
  const env={DB,TG_WEBHOOK_SECRET:'test_only',TG_TEST_MODE:'1'};
  const post=(u,key='test_only')=>route(new Request('https://local/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':key},body:JSON.stringify(u)}),env);
  const msg=(user,type='private')=>({message_id:11,from:{id:user},chat:{id:user,type},text:'/shop'});
  const menu=(update_id,user=99)=>post({update_id,message:msg(user)}).then(r=>r.json());
  const buy=(data,user=99,id=201)=>post({update_id:id,callback_query:{id:String(id),data,from:{id:user},message:msg(user)}}).then(r=>r.json());
  assert.equal((await post({update_id:1,message:msg(99)},'wrong')).status,403);
  assert.equal((await menu(1)).reply_markup,undefined);
  DB.prepare("INSERT INTO plans VALUES ('monthly',2,1800,30)").run();
  assert.equal(await (await post({update_id:2,message:msg(99,'group')})).text(),'ok');
  const button=m=>m.reply_markup.inline_keyboard[0][0].callback_data;
  const first=button(await menu(3));assert.equal(button(await menu(3)),first);
  assert.equal((await buy(first,100)).method,'answerCallbackQuery');
  const orders=()=>DB.prepare('SELECT count(*) AS n FROM orders').first().n;
  assert.equal(orders(),0);
  const [a,b]=await Promise.all([buy(first),buy(first,99,202)]);assert.equal(a.method,'editMessageText');assert.deepEqual(a,b);assert.equal(orders(),1);
  const stale=button(await menu(4));DB.prepare('UPDATE plans SET cents=2200').run();
  assert.equal((await buy(stale)).method,'answerCallbackQuery');assert.equal(orders(),1);
  assert.deepEqual(await buy(first),a);
  const next=button(await menu(5));const sold=button(await menu(6));assert.equal((await buy(next)).method,'editMessageText');
  assert.equal((await buy(sold)).method,'answerCallbackQuery');assert.equal(orders(),2);
 }finally{h.dispose()}
});
