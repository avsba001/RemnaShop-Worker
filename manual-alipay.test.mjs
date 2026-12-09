import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localHarness} from './sqlite-harness.mjs';
import {init} from './init.mjs';
import {route} from './telegram.mjs';
import {processReceipts} from './payment.mjs';

const migrations=Array.from({length:20},(_,i)=>readFileSync(new URL(`${String(i+1).padStart(4,'0')}.sql`,import.meta.url),'utf8'));
test('manual Alipay: authenticated proof, reject and resubmit, amount and trade checks, single delivery',async()=>{
  const h=localHarness(),DB=h.getD1Database();
  const env={DB,TG_TEST_MODE:'1',TG_WEBHOOK_SECRET:'mock',ADMIN_ID:'1',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'mock',
    MANUAL_ALIPAY_ENABLED:'1',MANUAL_ALIPAY_QR_FILE_ID:'test_qr_12345678901234567890'};
  let sequence=0;
  async function update(user,input,cb){
    const id=++sequence,from={id:user};
    const message={message_id:id,from,chat:{type:'private',id:user},...input};
    return (await route(new Request('https://worker.invalid/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'mock'},
      body:JSON.stringify({update_id:id,...(cb?{callback_query:{id:String(id),data:cb,from,message}}:{message})})}),env)).json();
  }
  const click=(user,data)=>update(user,{},data);
  const answer=(user,prompt,text,extra={})=>update(user,{text,...extra,reply_to_message:{caption:prompt.caption,text:prompt.text,from:{is_bot:true}}});
  const buttons=result=>result.reply_markup.inline_keyboard.flat();
  const review=async(id)=>buttons(await click(1,`adm:manual:d:${id}`));
  const count=()=>DB.prepare('SELECT count(*) n FROM receipts').first().n;
  try{
    await init(DB,migrations.slice(0,18));
    DB.prepare("INSERT INTO plans VALUES ('monthly',-1,1234,30)").run();
    DB.prepare("INSERT INTO purchase_profiles VALUES ('monthly',0,'NO_RESET','[\"92345678-1234-1234-1234-123456789abc\"]')").run();
    await init(DB,migrations);
    const settings='adm:manual-settings';
    assert.equal((await click(7,settings)).method,'answerCallbackQuery');
    await click(1,`${settings}:off`);
    const upload=await click(1,`${settings}:upload`);
    const qr='updated_qr_12345678901234567890';
    assert.match((await answer(7,upload,undefined,{photo:[{file_id:qr}]})).text,/仅管理员/);
    assert.match((await answer(1,upload,undefined,{photo:[{file_id:qr}]})).text,/开关未改变/);
    assert.match((await click(1,settings)).text,/关闭/);
    assert.equal((await click(1,`${settings}:preview`)).photo,qr);
    assert.match((await click(7,'shop-manual')).text,/未开放/);
    const enable=await click(1,`${settings}:enable`);
    await click(1,buttons(enable)[0].callback_data);
    assert.match((await click(1,settings)).text,/开启/);
    const open=async()=>{
      const q=buttons(await click(7,'shop-manual'))[0].callback_data;
      const p=buttons(await click(7,q))[0].callback_data;
      return {id:p.slice(7),prompt:await click(7,p)};
    };
    const {id,prompt}=await open();
    assert.equal(prompt.method,'sendPhoto');
    assert.equal(prompt.photo,qr);
    await click(1,`${settings}:off`);
    assert.match((await click(7,`manual:${id}`)).text,/请勿再付款/);
    assert.match((await answer(8,prompt,'1234567890123456')).text,/未找到/);
    assert.match((await answer(7,prompt,'1234567890123456')).text,/凭证已提交/);
    assert.match((await click(7,'orders')).text,/凭证待审核/);
    assert.equal((await click(7,'adm:manual')).method,'answerCallbackQuery');
    assert.equal(count(),0);
    const initial=await review(id);
    const old=await click(1,initial.find(x=>x.text==='核实到账').callback_data);
    await click(1,initial.find(x=>x.text==='驳回凭证').callback_data);
    assert.match((await click(7,'orders')).text,/凭证未通过/);
    assert.match((await answer(7,prompt,undefined,{photo:[{file_id:'test_proof_12345678901234567890'}]})).text,/凭证已提交/);
    assert.match((await answer(1,old,'1234567890123456 | 12.34')).text,/未确认到账/);
    const current=await review(id);
    assert.equal((await click(1,current.find(x=>x.text==='查看付款截图').callback_data)).method,'sendPhoto');
    const approve=await click(1,current.find(x=>x.text==='核实到账').callback_data);
    assert.match((await answer(8,approve,'1234567890123456 | 12.34')).text,/仅管理员/);
    assert.match((await answer(1,approve,'1234567890123456 | 12.35')).text,/未确认到账/);
    const acknowledgements=await Promise.all([answer(1,approve,'1234567890123456 | 12.34'),answer(1,approve,'1234567890123456 | 12.34')]);
    assert.equal(acknowledgements.filter(x=>x.text.startsWith('已确认到账')).length,1);
    assert.equal(count(),1);
    await click(1,`${settings}:on`);
    const second=await open();
    await answer(7,second.prompt,'1234567890123456');
    const next=await click(1,(await review(second.id)).find(x=>x.text==='核实到账').callback_data);
    assert.match((await answer(1,next,'1234567890123456 | 12.34')).text,/交易号已使用/);
    assert.equal(count(),1);
    await processReceipts(DB,()=>assert.fail('ZPAY must not see manual orders'),'purchase');
    let writes=0;
    await Promise.all([1,2].map(()=>processReceipts(DB,async()=>{writes++},'purchase',true)));
    assert.equal(writes,1);
    assert.equal(DB.prepare('SELECT status FROM orders WHERE id=?').bind(id).first().status,'delivered');
  }finally{h.dispose()}
});
