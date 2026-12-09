import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localHarness} from './sqlite-harness.mjs';
import {init} from './init.mjs';
import {route} from './telegram.mjs';
test('schema upgrade, private admin menu, plan edits, checkout and replay',async()=>{
 const h=localHarness(),DB=h.getD1Database(),env={DB,ADMIN_ID:'10',TG_TEST_MODE:'1',TG_WEBHOOK_SECRET:'test'};
 const ddl=Array.from({length:20},(_,i)=>readFileSync(new URL(`${String(i+1).padStart(4,'0')}.sql`,import.meta.url),'utf8'));
 let n=1;const post=async u=>(await route(new Request('https://local/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'test'},body:JSON.stringify({update_id:++n,...u})}),env)).json();
 const msg=(id,text,extra={})=>({from:{id},chat:{id,type:'private'},message_id:++n,text,...extra});
 const click=(id,data)=>post({callback_query:{id:String(++n),from:{id},data,message:msg(id,'')}});
 const answer=(id,text,q)=>({message:msg(id,text,{reply_to_message:{from:{is_bot:true},text:q.text}})});
 try{
  await init(DB,ddl.slice(0,3));DB.prepare("INSERT INTO plans VALUES ('old',0,100,30)").run();await init(DB,ddl);
  assert.match((await post({message:msg(10,'/start')})).text,/管理员/);assert.match((await post({message:msg(11,'/start')})).text,/自助/);
  assert.equal((await click(11,'adm:new')).method,'answerCallbackQuery');assert.match((await click(10,'adm:list:0')).text,/old/);
  const q=await click(10,'adm:new');assert.match((await post(answer(11,'new | 1 | 30 | 1',q))).text,/仅管理员/);
  await post(answer(10,'new | 1.50 | 30 | 1',q));const stock=answer(10,'new | 2',await click(10,'adm:stock'));await post(stock);
  const shop=await click(11,'shop');await click(11,shop.reply_markup.inline_keyboard[0][0].callback_data);await post(stock);
  const p=DB.prepare("SELECT * FROM plans WHERE id='new'").first();assert.equal(p.stock,1);assert.equal(p.cents,150);
  assert.match((await click(11,'orders')).text,/new/);assert.match((await click(12,'orders')).text,/暂无订单/);
 }finally{h.dispose()}
});
