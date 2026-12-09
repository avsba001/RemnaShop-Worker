import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {init} from './init.mjs';
import {localHarness} from './sqlite-harness.mjs';
import {bulkView,prepareBulk} from './bulk.mjs';
import {menuAction} from './menus.mjs';

const env={ADMIN_ID:'1',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'mock',PANEL_BULK_WRITES:'1'};
const view=(text,rows)=>({text,rows});
const button=result=>result.rows[0][0].callback_data;

for(const action of ['extend','revoke'])test(`bulk ${action}: confirmation, per-user replay and uncertain delivery`,async()=>{
  const h=localHarness(),db=h.getD1Database(),calls=[];
  const mock=async(url,options)=>{
    const id=Number(url.pathname.split('/')[3]);
    calls.push(id);
    assert.equal(url.href,`${env.PANEL_URL}/api/users/${id}/actions/${action}`);
    assert.equal(options.method,'POST');
    assert.equal(options.redirect,'error');
    assert.deepEqual(JSON.parse(options.body),action==='extend'?{days:30}:{revokeOnlyPasswords:false});
    if(id===12)throw Error('timeout');
    return Response.json({response:{id}});
  };
  const open=(name,config=env)=>bulkView(config,db,'1',name,view,undefined,mock);
  const message={message_id:20,text:action==='extend'?'30 | 12 34 12':'12 34 12'};
  try{
    const migrations=Array.from({length:10},(_,i)=>readFileSync(new URL(`./${String(i+1).padStart(4,'0')}.sql`,import.meta.url),'utf8'));
    await init(db,migrations.slice(0,9));await init(db,migrations);
    const draft=await prepareBulk(env,db,'1',action,message,view);
    await prepareBulk(env,db,'1',action,{...message,text:action==='extend'?'30 | 90':'90'},view);
    assert.equal(db.prepare('SELECT count(*) AS n FROM bulk_items').first().n,2);
    const confirm=button(draft);
    assert.equal(confirm,'adm:job:confirm:1:20');
    await open(confirm,{...env,PANEL_BULK_WRITES:'0'});
    assert.equal(db.prepare('SELECT status FROM bulk_jobs').first().status,'pending');
    const step=button(await open(confirm));assert.equal(step,'adm:job:step:1:20:12');
    await Promise.all([open(step),open(step)]);
    assert.deepEqual(calls,[12]);
    assert.match((await open('adm:job:view:1:20')).text,/#12 · 待核对/);
    await open(step);assert.deepEqual(calls,[12]);
    await open('adm:job:step:1:20:34');assert.deepEqual(calls,[12,34]);
    assert.match((await open('adm:job:view:1:20')).text,/#34 · 成功/);
    const denied=await menuAction({env,buyer:'2',user:2,cb:{id:'q',data:step},m:{message_id:1},reply:x=>x});
    assert.equal(denied.method,'answerCallbackQuery');
  }finally{h.dispose()}
});
