import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {init} from './init.mjs';
import {localHarness} from './sqlite-harness.mjs';
import {runReminders} from './reminders.mjs';

test('reminders deduplicate concurrent scans and preserve uncertain sends', async()=>{
 const h=localHarness(),DB=h.getD1Database();
 const now=Date.parse('2026-12-09T00:00:00Z');
 const env={DB,PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'fake',TG_BOT_TOKEN:'123:fake',TG_REMINDERS_ENABLED:'1'};
 const rows=[1,2,3,4].map(id=>({id,telegramId:id===3?null:id,status:id===4?'DISABLED':'ACTIVE',expireAt:'2026-12-11T00:00:00Z'}));
 const sent=[];
 const mock=async(url,options)=>{
  assert.equal(options.redirect,'error');
  if(options.method==='GET'){
   assert.equal(url.href,'https://panel.invalid/api/users?start=0&size=10');
   return Response.json({response:{users:rows,total:rows.length}});
  }
  const {chat_id}=JSON.parse(options.body);
  sent.push(chat_id);
  if(chat_id===2)throw Error('timeout');
  return Response.json({ok:true});
 };
 try{
  const ddl=Array.from({length:14},(_,i)=>readFileSync(new URL(`${String(i+1).padStart(4,'0')}.sql`,import.meta.url),'utf8'));
    await init(DB,ddl.slice(0,13));await init(DB,ddl);
  DB.prepare("INSERT INTO subscription_bindings(origin,panel_user,telegram_id) VALUES ('https://panel.invalid',1,1),('https://panel.invalid',2,2)").run();
  rows.push({id:5,telegramId:5,status:'ACTIVE',expireAt:'2026-12-11T00:00:00Z'});
  await runReminders({...env,TG_REMINDERS_ENABLED:'0'},()=>assert.fail('disabled'),now);
  await Promise.all([runReminders(env,mock,now),runReminders(env,mock,now)]);
  await runReminders(env,mock,now+3600000);
  assert.deepEqual(sent,[1,2]);
  await runReminders(env,mock,now+21*3600000);
  assert.deepEqual(sent,[1,2,1]);
  assert.equal(DB.prepare('SELECT status FROM expiry_notices WHERE panel_user=2').first().status,'review');
 }finally{h.dispose()}
});
