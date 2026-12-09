import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {init} from './init.mjs';
import {localHarness} from './sqlite-harness.mjs';
import {runAutoCleanup} from './cleanup.mjs';

const now=Date.parse('2026-12-09T00:00:00Z');
const day=86400000;

test('scheduled cleanup confines writes to verified bindings and never resends uncertain writes',async()=>{
  const h=localHarness(),DB=h.getD1Database();
  const env={DB,PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'mock',PANEL_AUTO_CLEANUP:'1',PANEL_CLEANUP_WRITES:'1'};
  const writes=[], reads=new Map();
  const mock=async(url,options)=>{
    assert.equal(url.origin,env.PANEL_URL);
    assert.equal(options.redirect,'error');
    const id=Number(url.pathname.split('/')[3]);
    if (options.method==='GET') {
      reads.set(id,(reads.get(id)??0)+1);
      const age=id===3 && reads.get(id)>1 ? -1 : id===1 ? 1 : 8;
      return Response.json({response:{id,telegramId:id===4?99:id,status:'ACTIVE',expireAt:new Date(now-age*day).toISOString()}});
    }
    writes.push([options.method,url.pathname]);
    if(id===5)throw Error('timeout');
    if(id===2)return new Response(null,{status:204});
    return Response.json({response:{id,status:'DISABLED'}});
  };
  try{
    const sql=Array.from({length:15},(_,i)=>readFileSync(new URL(`${String(i+1).padStart(4,'0')}.sql`,import.meta.url),'utf8'));
    await init(DB,sql.slice(0,14));
    for(let id=1;id<=5;id++) DB.prepare('INSERT INTO subscription_bindings(origin,panel_user,telegram_id) VALUES (?,?,?)').bind(env.PANEL_URL,id,id).run();
    await init(DB,sql);
    await runAutoCleanup({...env,PANEL_CLEANUP_WRITES:'0'},()=>assert.fail('writes off'),now);
    await Promise.all([runAutoCleanup(env,mock,now),runAutoCleanup(env,mock,now)]);
    await runAutoCleanup(env,mock,now);
    assert.deepEqual(writes,[['POST','/api/users/1/actions/disable'],['DELETE','/api/users/2'],['DELETE','/api/users/5']]);
    assert.equal(reads.has(6),false);
    assert.equal(DB.prepare('SELECT count(*) n FROM subscription_bindings WHERE panel_user=2').first().n,0);
    assert.equal(DB.prepare('SELECT count(*) n FROM subscription_bindings WHERE panel_user=5').first().n,1);
    assert.equal(DB.prepare('SELECT phase FROM cleanup_actions WHERE user_id=3').first().phase,'stale');
    assert.equal(DB.prepare('SELECT phase FROM cleanup_actions WHERE user_id=5').first().phase,'review');
    assert.equal(DB.prepare("SELECT count(*) n FROM operation_log WHERE source='cleanup'").first().n,3);
  }finally{h.dispose()}
});
