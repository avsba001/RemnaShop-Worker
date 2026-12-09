import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {localHarness} from './sqlite-harness.mjs';
import {init} from './init.mjs';
import {checkout} from './ledger.mjs';
import {processReceipts} from './payment.mjs';
const ddl=Array.from({length:17},(_,i)=>readFileSync(new URL(`${String(i+1).padStart(4,'0')}.sql`,import.meta.url),'utf8'));
test('fresh install, concurrent init, reopen, stuck claim and preserved receipt',async()=>{
 const file=join(mkdtempSync(join(tmpdir(),'shop-worker-test-')),'state.db');
 let h=localHarness(file),db=h.getD1Database();
 try{
  await Promise.all([init(db,ddl),init(db,ddl)]);
  db.prepare("INSERT INTO plans VALUES ('p',1,100,30)").run();
  db.prepare("INSERT INTO subscription_bindings(origin,panel_user,telegram_id) VALUES ('https://panel.invalid',42,7)").run();
  db.prepare("INSERT INTO renewal_quotes(id,origin,panel_user,buyer,plan,cents,days) VALUES ('o','https://panel.invalid',42,'7','p',100,30)").run();
  db.prepare("INSERT INTO zpay_renewals VALUES ('o','111')").run();
  await checkout(db,'o','7','p');
  db.prepare("INSERT INTO receipts(order_id,trade,cents) VALUES ('o','t',100)").run();
  db.prepare("UPDATE orders SET status='processing',trade='t',claimed_at=unixepoch()-901").run();
  h.dispose();h=localHarness(file);db=h.getD1Database();await init(db,ddl);
  let calls=0;await processReceipts(db,async()=>{calls++});assert.equal(calls,0);
  assert.equal(db.prepare('SELECT status FROM orders').first().status,'review');
  assert.equal(db.prepare('SELECT stock FROM plans').first().stock,0);
  assert.equal(db.prepare('SELECT trade FROM receipts').first().trade,'t');
  db.prepare('INSERT INTO shop_schema VALUES (99)').run();await assert.rejects(init(db,ddl),/too new/);
 }finally{h.dispose()}
});
