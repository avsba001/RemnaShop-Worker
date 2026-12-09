import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {init} from './init.mjs';
import {localHarness} from './sqlite-harness.mjs';
import {menuAction} from './menus.mjs';

const env={ADMIN_ID:'1',ZPAY_PID:'private-merchant',ZPAY_KEY:'private-key'};
const menu=(db,data,buyer='1')=>menuAction({env,db,buyer,user:Number(buyer),cb:{data,id:'q'},m:{message_id:1},reply:x=>x});

test('admin timeline records new operations once and paginates after upgrade',async()=>{
  const h=localHarness(),db=h.getD1Database();
  const migrations=Array.from({length:8},(_,i)=>readFileSync(new URL(`000${i+1}.sql`,import.meta.url),'utf8'));
  const edit=(id,name)=>db.prepare("INSERT INTO plan_edits VALUES (?,'new',?,1,100,30) ON CONFLICT(id) DO NOTHING").bind(`1:${id}`,name).run();
  try{
    await init(db,migrations.slice(0,7));
    edit(0,'before-upgrade');
    await init(db,migrations);
    for(let i=1;i<=8;i++)edit(i,`plan-${i}`);
    edit(8,'duplicate');
    db.prepare("INSERT INTO setting_edits VALUES ('1',9,'notify',3)").run();
    db.prepare("INSERT INTO subscription_changes VALUES ('s','1','origin','uuid','randomizeHosts',0,'v',100,'pending')").run();
    db.prepare("UPDATE subscription_changes SET status='applied'").run();
    db.prepare("INSERT INTO node_checks VALUES ('n','1','origin','node',100,NULL,'pending')").run();
    db.prepare("UPDATE node_checks SET status='review'").run();
    assert.equal(db.prepare('SELECT count(*) AS n FROM operation_log').first().n,11);
    const first=await menu(db,'adm:ops:0');
    assert.match(first.text,/节点检测待核对/);
    assert.match(first.text,/修改订阅设置/);
    assert.match(first.text,/保存运维设置/);
    assert.equal(first.reply_markup.inline_keyboard[0][0].callback_data,'adm:ops:1');
    const next=await menu(db,'adm:ops:1');
    assert.match(next.text,/plan-1/);
    assert.doesNotMatch(first.text+next.text,/before-upgrade|duplicate/);
    assert.equal((await menu(db,'adm:ops:0','2')).method,'answerCallbackQuery');
  }finally{h.dispose()}
});

test('payment settings disclose configuration status without credentials',async()=>{
  const status=await menu(null,'adm:pay');
  assert.match(status.text,/已配置/);
  assert.doesNotMatch(status.text,/private-merchant|private-key/);
  assert.equal((await menu(null,'adm:pay','2')).method,'answerCallbackQuery');
});