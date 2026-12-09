import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cleanup} from './cleanup.mjs';
import {menuAction} from './menus.mjs';
import {init} from './init.mjs';
import {localHarness} from './sqlite-harness.mjs';

const env={ADMIN_ID:'1',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'mock',PANEL_CLEANUP_WRITES:'1'};
const now=Date.parse('2026-12-09T00:00:00Z');
const day=86400000;
const view=(text,rows)=>({text,rows});
const button=result=>result.rows[0][0].callback_data;

test('cleanup rechecks expiry, isolates writes and prevents duplicate uncertain actions',async()=>{
  const h=localHarness(),db=h.getD1Database(),writes=[];
  let expiry=now-day,status='ACTIVE',timeout=false;
  const request=async(url,options)=>{
    assert.equal(url.origin,env.PANEL_URL);
    assert.equal(options.redirect,'error');
    if(options.method==='GET')return Response.json({response:{id:42,expireAt:new Date(expiry).toISOString(),status}});
    writes.push([options.method,url.pathname]);
    if(timeout)throw Error('timeout');
    status='DISABLED';
    return Response.json({response:{id:42,status}});
  };
  const open=(input,config=env)=>cleanup(config,db,'1',input,view,request,now);
  try {
    const ddl=Array.from({length:13},(_,i)=>readFileSync(new URL(`${String(i+1).padStart(4,'0')}.sql`,import.meta.url),'utf8'));
    await init(db,ddl.slice(0,12));await init(db,ddl);
    const preview=await open('42',{...env,PANEL_CLEANUP_WRITES:'0'});
    assert.match(preview.text,/拟执行：禁用用户/);
    assert.equal(button(preview),'adm:o:cleanup');
    const old=button(await open('42'));
    expiry=now+day;
    assert.match((await open(old)).text,/已变化/);
    assert.deepEqual(writes,[]);
    expiry=now-day;
    const disable=button(await open('42'));
    await Promise.all([open(disable),open(disable)]);
    assert.deepEqual(writes,[['POST','/api/users/42/actions/disable']]);
    expiry=now-8*day;
    timeout=true;
    const a=button(await open('42')),b=button(await open('42'));
    assert.match((await open(a)).text,/待核对/);
    await open(b);
    assert.deepEqual(writes,[['POST','/api/users/42/actions/disable'],['DELETE','/api/users/42']]);
    const denied=await menuAction({env,db,buyer:'2',user:2,cb:{data:a,id:'q'},m:{message_id:1},reply:x=>x});
    assert.equal(denied.method,'answerCallbackQuery');
    const page=await menuAction({env,db,buyer:'1',user:1,cb:{data:'adm:o:cleanup',id:'q'},m:{message_id:1},reply:x=>x});
    assert.ok(page.reply_markup.inline_keyboard.flat().some(x=>x.callback_data==='adm:clean:ask'));
  } finally {h.dispose();}
});
