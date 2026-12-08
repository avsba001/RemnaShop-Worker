import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {checkout, fulfillVerified} from './ledger.mjs';

function fixture(stock=1) {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('./0001.sql', import.meta.url),'utf8'));
  sql.prepare('insert into plans values (?,?,?,?)').run('p',stock,2300,30);
  const db={prepare(text){return {bind(...args){const s=sql.prepare(text);return {
    async run(){return {meta:{changes:s.run(...args).changes}}},async first(){return s.get(...args)??null}
  }}}}};
  return {db,sql,buy:(key='k',buyer='u')=>checkout(db,key,buyer,'p'),
    pay:(send, trade='t', cents=2300,key='k')=>fulfillVerified(db,key,trade,cents,send)};
}
test('double click reserves once, another buyer cannot reuse confirmation',async()=>{
  const f=fixture();const [a,b]=await Promise.all([f.buy(),f.buy()]);assert.equal(a.id,b.id);
  await assert.rejects(f.buy('k','other'));await assert.rejects(f.buy('new'));
  assert.equal(f.sql.prepare('select stock from plans').get().stock,0);
});
test('overlapping callbacks extend once, including later replay',async()=>{
  const f=fixture();await f.buy();let n=0;let release;const gate=new Promise(r=>release=r);
  const send=async order=>{n++;assert.equal(order.days,30);await gate};
  const first=f.pay(send);await new Promise(r=>setImmediate(r));
  assert.equal(await f.pay(send),'processing');release();assert.equal(await first,'delivered');
  assert.equal(await f.pay(send),'delivered');assert.equal(n,1);
});
test('uncertain panel write stays paid and is never resent',async()=>{
  const f=fixture();await f.buy();let n=0;const send=async()=>{n++;throw Error('timeout')};
  assert.equal(await f.pay(send),'review');assert.equal(await f.pay(send),'review');assert.equal(n,1);
  assert.equal(f.sql.prepare('select trade from orders').get().trade,'t');
});
test('wrong amount, reused trade and separate valid purchase',async()=>{
  const f=fixture(2);await f.buy();await f.buy('second');let n=0;const send=async()=>{n++};
  await assert.rejects(f.pay(send,'t',1));assert.equal(await f.pay(send),'delivered');
  await assert.rejects(f.pay(send,'t',2300,'second'));assert.equal(await f.pay(send,'t2',2300,'second'),'delivered');assert.equal(n,2);
});
