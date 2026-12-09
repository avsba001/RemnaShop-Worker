import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {init} from './init.mjs';
import {localHarness} from './sqlite-harness.mjs';
import {route} from './telegram.mjs';

test('Telegram renewal validates ownership, locks the quote and reserves stock once',async t=>{
  const h=localHarness(),DB=h.getD1Database();
  const env={DB,PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'mock',TG_TEST_MODE:'1',TG_WEBHOOK_SECRET:'mock'};
  let owner=7, update=0;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url.origin,env.PANEL_URL);
    assert.equal(url.pathname,'/api/users/stream');
    assert.equal(options.method,'GET');
    const telegramId=Number(url.searchParams.get('telegramId'));
    const users=telegramId===owner?[{id:42,telegramId,status:'ACTIVE',expireAt:'2027-01-10T00:00:00Z'}]:[];
    return Response.json({response:{users,hasMore:false}});
  });
  const click=async (data,user=7,id=++update)=>{
    const request=new Request('https://worker.invalid/telegram/webhook',{
      method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'mock'},
      body:JSON.stringify({update_id:id,callback_query:{id:String(id),data,from:{id:user},message:{message_id:5,chat:{id:user,type:'private'}}}}),
    });
    return (await route(request,env)).json();
  };
  const button=result=>result.reply_markup.inline_keyboard[0][0].callback_data;
  try{
    const migrations=Array.from({length:17},(_,i)=>readFileSync(new URL(`${String(i+1).padStart(4,'0')}.sql`,import.meta.url),'utf8'));
    await init(DB,migrations.slice(0,15));
    DB.prepare("INSERT INTO plans VALUES ('Monthly',2,1200,30)").run();
    await init(DB,migrations);
    const subscription=button(await click('subscription'));
    assert.equal(subscription,'renew:42');
    const first=button(await click(subscription,7,100));
    assert.equal(first,button(await click(subscription,7,100)));
    assert.equal((await click(first,8)).method,'answerCallbackQuery');
    owner=8;
    assert.equal((await click(first)).method,'answerCallbackQuery');
    owner=7;
    DB.prepare("UPDATE plans SET cents=1500").run();
    assert.equal((await click(first)).method,'answerCallbackQuery');
    const expired=button(await click(subscription));
    DB.prepare("UPDATE renewal_quotes SET expires=0 WHERE id=?").bind(expired.slice(10)).run();
    assert.equal((await click(expired)).method,'answerCallbackQuery');
    const next=button(await click(subscription));
    const results=await Promise.all([click(next),click(next)]);
    assert.deepEqual(results.map(result=>result.method),['editMessageText','editMessageText']);
    assert.match(results[0].text,/测试续费订单/);
    assert.equal(results[0].reply_markup.inline_keyboard.flat().some(button=>button.url),false);
    assert.equal(DB.prepare('SELECT count(*) AS n FROM orders').first().n,1);
    assert.equal(DB.prepare('SELECT stock FROM plans').first().stock,1);
    const row=DB.prepare('SELECT q.panel_user,o.cents,o.days FROM orders o JOIN renewal_quotes q ON q.id=o.id').first();
    assert.deepEqual({...row},{panel_user:42,cents:1500,days:30});
    Object.assign(env,{ZPAY_RENEWALS_ENABLED:'1',ZPAY_PID:'111',ZPAY_KEY:'fake',PAYMENT_PUBLIC_URL:'https://worker.invalid'});
    const paidQuote=button(await click(subscription));
    const paidOrder=await click(paidQuote);
    assert.match(paidOrder.text,/待付款/);
    assert.match(paidOrder.reply_markup.inline_keyboard[0][0].url,/^https:\/\/zpayz\.cn\/submit\.php\?/);
    DB.prepare("UPDATE plans SET stock=1").run();
    const removed=button(await click(subscription));
    DB.prepare('DELETE FROM subscription_bindings WHERE panel_user=42').run();
    assert.equal((await click(removed)).method,'answerCallbackQuery');
    assert.equal(DB.prepare('SELECT stock FROM plans').first().stock,1);
  }finally{h.dispose()}
});
