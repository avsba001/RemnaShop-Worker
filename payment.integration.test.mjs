import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {Miniflare} from 'miniflare';
import {checkout} from './ledger.mjs';
import {processReceipts} from './payment.mjs';

const sqlite=process.env.LEDGER_SQLITE_ONLY==='1';
test(`${sqlite?'SQLite adapter':'local workerd'}: notify, persistent receipt, idempotent fulfillment`,async()=>{
  const root=fileURLToPath(new URL('.',import.meta.url));
  const mf=sqlite
    ? await (await import('./sqlite-harness.mjs')).localHarness()
    : new Miniflare({modules:true,modulesRoot:root,scriptPath:root+'payment.mjs',compatibilityDate:'2025-07-01',
    compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],bindings:{ZPAY_KEY:'local-test',ZPAY_PID:'111'}, cf:false});
  try{
    const db=await mf.getD1Database('DB');
    for(const f of ['0001.sql','0002.sql']){
      // Execute complete statements, preserving compound triggers.
      const sql=readFileSync(new URL(f,import.meta.url),'utf8');
      for(const s of sql.match(/CREATE (?:TABLE[\s\S]*?\) STRICT;|TRIGGER[\s\S]*?\nEND;)/g))await db.prepare(s).run();
    }
    await db.prepare("INSERT INTO plans VALUES ('p',2,2300,30)").run();
    await Promise.all([checkout(db,'order1','buyer','p'),checkout(db,'order1','buyer','p')]);
    assert.equal((await db.prepare('SELECT stock FROM plans').first()).stock,1);
    const base={money:'23.00',out_trade_no:'order1',pid:'111',trade_no:'tr1',trade_status:'TRADE_SUCCESS',type:'alipay'};
    function notify(changes={},suffix='',route='notify'){
      const p={...base,...changes};const data=Object.entries(p).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('&');
      return mf.dispatchFetch(`http://local/payments/zpay/${route}?${new URLSearchParams({...p,sign:createHash('md5').update(data+'local-test').digest('hex')})}${suffix}`);
    }
    for(const fields of [{pid:'222'},{money:'22.99'},{trade_status:'WAIT_BUYER_PAY'},{out_trade_no:'missing'},{type:'other'}])assert.equal((await notify(fields)).status,400);
    assert.equal((await notify({},'&money=23.00')).status,400);
    assert.equal((await notify({},'&name=tampered')).status,400);
    await notify({},'','return');assert.equal((await db.prepare('SELECT count(*) n FROM receipts').first()).n,0);
    const acks=await Promise.all(Array.from({length:6},()=>notify().then(r=>r.text())));assert.deepEqual(acks,Array(6).fill('success'));
    assert.equal((await notify({trade_no:'tr2'})).status,400);
    let calls=0;const timeout=async()=>{calls++;throw Error('timeout')};
    await Promise.all([processReceipts(db,timeout),processReceipts(db,timeout)]);
    assert.equal(calls,1);assert.equal((await db.prepare('SELECT status FROM orders').first()).status,'review');
    assert.equal(await (await notify()).text(),'success');await processReceipts(db,timeout);assert.equal(calls,1);
    await checkout(db,'order2','buyer','p');assert.equal((await notify({out_trade_no:'order2'})).status,400);
    assert.equal(await (await notify({out_trade_no:'order2',trade_no:'tr2'})).text(),'success');
    await processReceipts(db,async()=>{calls++});assert.equal(calls,2);
    assert.equal((await db.prepare("SELECT status FROM orders WHERE id='order2'").first()).status,'delivered');
  }finally{await mf.dispose()}
});
