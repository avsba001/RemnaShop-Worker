import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localHarness} from './sqlite-harness.mjs';
import {init} from './init.mjs';
import {menuAction} from './menus.mjs';
test('audit authorization, receipt filters, pagination and read-only detail',async()=>{
 const h=localHarness(),db=h.getD1Database();
 const open=(data,buyer='1')=>menuAction({db,env:{ADMIN_ID:'1'},cb:{data,id:'x'},m:{message_id:9},buyer,user:Number(buyer),reply:x=>x});
 try{await init(db,[1,2,3,4].map(n=>readFileSync(new URL(`000${n}.sql`,import.meta.url),'utf8')));
 db.prepare("INSERT INTO plans VALUES ('p',-1,250,30)").run();
 for(let i=1;i<=10;i++)db.prepare("INSERT INTO orders(id,buyer,plan,cents,days) VALUES (?,'b','p',250,30)").bind(`order${i}`).run();
 db.prepare("INSERT INTO receipts(order_id,trade,cents) VALUES ('order2','t2',250)").run();
 db.prepare("UPDATE orders SET status='review' WHERE id='order3'").run();
 assert.equal((await open('adm:a:paid:0:2','2')).method,'answerCallbackQuery');
 const buttons=x=>x.reply_markup.inline_keyboard.flat();
 assert.ok(buttons(await open('adm:a:all:0')).some(b=>b.text==='下一页'));
 assert.ok(buttons(await open('adm:a:all:1')).some(b=>b.callback_data==='adm:a:all:1:1'));
 assert.deepEqual(buttons(await open('adm:a:paid:0')).filter(b=>b.text.startsWith('#')).map(b=>b.callback_data),['adm:a:paid:0:2']);
 assert.match((await open('adm:a:paid:0:2')).text,/到账流水：t2/);
 assert.match((await open('adm:a:review:0:3')).text,/不要重复续费/);
 assert.equal(db.prepare("SELECT status FROM orders WHERE id='order3'").first().status,'review');
 assert.match((await open('adm:a:delivered:0')).text,/暂无订单/);
 }finally{h.dispose()}
});
