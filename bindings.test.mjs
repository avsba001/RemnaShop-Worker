import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bindingView} from './bindings.mjs';
import {init} from './init.mjs';
import {localHarness} from './sqlite-harness.mjs';

test('binding requires complete and unique ownership; admin lookup leaves bindings untouched',async()=>{
  const h=localHarness(),db=h.getD1Database();
  const env={PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'mock'};
  const user={id:42,telegramId:7,status:'ACTIVE',expireAt:'2027-01-01T00:00:00Z',subscriptionUrl:'private-link'};
  const open=(users,hasMore=false,lookupOnly=false)=>bindingView(env,db,'7',text=>text,async(url,options)=>{
    assert.equal(url.href,'https://panel.invalid/api/users/stream?telegramId=7&size=2');
    assert.equal(options.method,'GET');
    return Response.json({response:{users,hasMore}});
  },lookupOnly);
  const count=()=>db.prepare('SELECT count(*) AS n FROM subscription_bindings').first().n;
  try{
    const ddl=Array.from({length:14},(_,i)=>readFileSync(new URL(`${String(i+1).padStart(4,'0')}.sql`,import.meta.url),'utf8'));
    await init(db,ddl.slice(0,13));await init(db,ddl);
    assert.match(await open([user],true),/多个匹配/);
    assert.match(await open([user,{...user,id:98}]),/多个匹配/);
    assert.match(await open([{...user,telegramId:8}]),/暂不可用/);
    assert.match(await open([user],false,true),/#42/);
    assert.equal(count(),0);
    assert.doesNotMatch(await open([user]),/private-link/);
    await open([user]);assert.equal(count(),1);
    db.prepare('UPDATE subscription_bindings SET telegram_id=8').run();
    assert.match(await open([user]),/冲突/);
    assert.equal(db.prepare('SELECT telegram_id FROM subscription_bindings').first().telegram_id,8);
  }finally{h.dispose()}
});
