import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localHarness} from './sqlite-harness.mjs';
import {init} from './init.mjs';
import {menuAction} from './menus.mjs';
import {settings} from './ops-settings.mjs';

test('settings survive additive upgrade and reject unauthorized, invalid and stale edits',async()=>{
 const h=localHarness(),db=h.getD1Database();
 const args={db,env:{ADMIN_ID:'10'},user:10,buyer:'10',reply:x=>x,send:(_chat,text,rows)=>({text,rows})};
 const click=(data,more={})=>menuAction({...args,cb:{data,id:'q'},m:{message_id:1},...more});
 const answer=(q,text,message_id,more={})=>menuAction({...args,m:{text,message_id,reply_to_message:{text:q.text,from:{is_bot:true}}},...more});
 const ddl=[1,2,3,4,5].map(n=>readFileSync(new URL(`000${n}.sql`,import.meta.url),'utf8'));
 try{
  await init(db,ddl.slice(0,4));
  db.prepare("INSERT INTO plans VALUES ('existing',1,100,30)").run();
  await init(db,ddl);
  assert.equal(db.prepare('SELECT id FROM plans').first().id,'existing');
  assert.deepEqual(await settings(db),{notify:3,cleanup:7,interval:60,threshold:50});
  const outside={buyer:'11',user:11};
  assert.equal((await click('adm:o:notify',outside)).method,'answerCallbackQuery');
  const notify=await click('adm:o:set:notify');
  await answer(notify,'9',1,outside);await answer(notify,'0',2);
  assert.equal((await settings(db)).notify,3);
  await answer(notify,'5',10);await answer(notify,'6',9);await answer(notify,'8',10);
  assert.equal((await settings(db)).notify,5);
  const interval=await click('adm:o:set:interval');
  await answer(interval,'0.5',11);await answer(interval,'0.01',12);
  assert.equal((await settings(db)).interval,30);
  const threshold=await click('adm:o:set:threshold');await answer(threshold,'65',13);
  const cleanup=await click('adm:o:set:cleanup');await answer(cleanup,'14',14);
  await init(db,ddl);
  assert.deepEqual(await settings(db),{notify:5,cleanup:14,interval:30,threshold:65});
  assert.match((await click('adm:o:anomaly')).text,/0\.5.*小时/);
 }finally{h.dispose()}
});
