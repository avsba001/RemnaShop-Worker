import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {init} from './init.mjs';
import {localHarness} from './sqlite-harness.mjs';
import {menuAction} from './menus.mjs';
import {settings} from './ops-settings.mjs';

test('risk templates snapshot settings and reject stale or duplicate confirmations',async()=>{
 const h=localHarness(),db=h.getD1Database();
 const args={db,env:{ADMIN_ID:'1'},buyer:'1',user:1,reply:x=>x,send:(_user,text)=>({text})};
 const click=(data,extra={})=>menuAction({...args,cb:{id:'q',data},m:{message_id:1},...extra});
 const answer=(p,text,message_id,extra={})=>menuAction({...args,m:{message_id,text,reply_to_message:{text:p.text,from:{is_bot:true}}},...extra});
 const confirm=x=>x.reply_markup.inline_keyboard[0][0].callback_data;
 try{
  const ddl=Array.from({length:9},(_,i)=>readFileSync(new URL(`000${i+1}.sql`,import.meta.url),'utf8'));
  await init(db,ddl.slice(0,8));await init(db,ddl);
  assert.equal((await click('adm:risk',{buyer:'2',user:2})).method,'answerCallbackQuery');
  const policy=await click('adm:risk:edit');
  await answer(policy,'gray 200 100 12',10);
  await answer(policy,'gray 40 90 6',11);
  await answer(policy,'observe 1 2 3',11);
  assert.match((await click('adm:risk')).text,/gray.*40\/90.*6/);
  const save=await click('adm:tpl:save');await answer(save,'Test snapshot',12);await answer(save,'Duplicate',12);
  assert.equal(db.prepare('SELECT count(*) AS n FROM risk_templates').first().n,1);
  const stale=confirm(await click('adm:tpl:pick:strict'));
  db.prepare("INSERT INTO setting_edits VALUES ('1',13,'interval',120)").run();
  await click(stale);assert.equal((await settings(db)).interval,120);
  const strict=confirm(await click('adm:tpl:pick:strict'));
  await Promise.all([click(strict),click(strict)]);
  assert.equal((await settings(db)).interval,30);
  const restore=confirm(await click('adm:tpl:pick:1'));await click(restore);
  assert.equal((await settings(db)).interval,60);
  assert.match((await click('adm:risk')).text,/gray.*40\/90.*6/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM risk_config').first().n,3);
 }finally{h.dispose()}
});
