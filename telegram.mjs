import {createHmac,timingSafeEqual} from 'node:crypto';
import {renewalOptions,confirmRenewal} from './renewal.mjs';
import {checkout} from './ledger.mjs';
import {manualAlipay,loadManualSettings} from './manual-alipay.mjs';
import {purchaseConfig,purchaseOptions,confirmPurchase} from './purchase.mjs';
import {paymentRoute} from './payment.mjs';
import {menuAction} from './menus.mjs';

const text=(msg,status)=>new Response(msg,{status,headers:{'cache-control':'no-store'}});
const reply=body=>Response.json(body,{headers:{'cache-control':'no-store'}});
const send=(chat_id,message,rows=[])=>reply({method:'sendMessage',chat_id,text:message,...(rows.length?{reply_markup:{inline_keyboard:rows}}:{})});
const validId=id=>Number.isSafeInteger(id)&&id>0;
export async function route(req,env){
  if(new URL(req.url).pathname!=='/telegram/webhook')return paymentRoute(req,env);
  if(req.method!=='POST')return text('method not allowed',405);
  if(!env.TG_WEBHOOK_SECRET||env.TG_TEST_MODE!=='1')return text('unavailable',503);
  const got=new TextEncoder().encode(req.headers.get('X-Telegram-Bot-Api-Secret-Token')??'');
  const expected=new TextEncoder().encode(env.TG_WEBHOOK_SECRET);
  if(got.length!==expected.length||!timingSafeEqual(got,expected))return text('forbidden',403);
  let u;try{const raw=await req.text();if(raw.length>65536)return text('too large',413);u=JSON.parse(raw)}catch{return text('invalid update',400)}
  if(!u||!Number.isSafeInteger(u.update_id))return text('invalid update',400);
  const cb=u.callback_query,m=cb?.message??u.message, user=cb?.from?.id??m?.from?.id;
  if(!validId(user)||m?.chat?.type!=='private'||m.chat.id!==user)return text('ok',200);
  if(env.ADMIN_ID)env=await loadManualSettings(env);
  const buyer=String(user), db=env.DB;
  const view=(message,rows)=>reply({method:'editMessageText',chat_id:user,message_id:m.message_id,text:message,reply_markup:{inline_keyboard:rows}});
  const manualView=await manualAlipay({env,db,cb,m,user,buyer,reply,view,send});
  if(manualView)return manualView;
  const menu=await menuAction({env,cb,m,user,buyer,db,reply,send});
  if(menu)return menu;
  if(cb && /^renew(?:-manual)?:[1-9]\d{0,15}$/.test(cb.data??'')) {
    const [kind,id]=cb.data.split(':');
    const target=Number(id);
    try {
      const options=await renewalOptions(env,buyer,target,u.update_id,fetch,kind==='renew-manual');
      if(options)return send(user,options.message,options.rows);
    } catch { /* ownership or upstream failure */ }
    return reply({method:'answerCallbackQuery',callback_query_id:cb.id,text:'无法核验订阅归属，请重新打开「我的订阅」。',show_alert:true});
  }
  if(cb && /^renew-buy:[a-f0-9]{32}$/.test(cb.data??'')) {
    try {
      const result=await confirmRenewal(env,buyer,cb.data.slice(10));
      if(result) {
        const {order,target,paid,payable,paymentUrl,manual}=result;
        const rows=[[{text:'返回我的订阅',callback_data:'subscription'}]];
        if(paymentUrl)rows.unshift([{text:'支付宝付款',url:paymentUrl}]);
        if(manual&&!paid)rows.unshift([{text:'收款码 / 提交凭证',callback_data:`manual:${order.id}`}]);
        const status={pending:paid?'已到账，等待续费。':'待付款。',processing:'已到账，正在续费。',
          review:'已到账，等待管理员核对。',delivered:'续费已交付。'};
        return reply({method:'editMessageText',chat_id:user,message_id:m.message_id,
          text:`${payable?'续费订单':'测试续费订单'}：${order.id}\n订阅 #${target} · ${order.days} 天 · ¥${(order.cents/100).toFixed(2)}\n${payable?status[order.status]:'未付款，未修改订阅。'}`,
          reply_markup:{inline_keyboard:rows}});
      }
    } catch { /* Stale quotes and upstream errors require a new selection. */ }
    return reply({method:'answerCallbackQuery',callback_query_id:cb.id,text:'续费确认已失效、套餐售罄或暂时无法核验，请重新选择。',show_alert:true});
  }
  if((!cb && m.text==='/shop') || ['shop','shop-manual'].includes(cb?.data)){
    const isManual=cb?.data==='shop-manual';
    const manualConfig=purchaseConfig(env,true);
    const config=isManual?manualConfig:purchaseConfig(env);
    if(isManual&&!config)return send(user,'人工支付宝暂未开放。');
    if(config||manualConfig){
      const rows=config?await purchaseOptions(env,buyer,u.update_id,config):[];
      if(!isManual&&manualConfig)rows.push([{text:'人工支付宝',callback_data:'shop-manual'}]);
      return send(user,rows.length?'请选择新购套餐（支付宝）。':'暂无可购买的套餐。',
        [...rows,[{text:'返回主菜单',callback_data:'home'}]]);
    }
    const {results}=await db.prepare('SELECT * FROM plans WHERE stock<>0 ORDER BY id LIMIT 12').all();
    const rows=[];
    for(const p of results){
      const id=createHmac('sha256',env.TG_WEBHOOK_SECRET).update(JSON.stringify([buyer,u.update_id,p.id,p.cents,p.days])).digest('hex').slice(0,32);
      await db.prepare('INSERT INTO confirmations VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(id,buyer,p.id,p.cents,p.days).run();
      rows.push([{text:`${p.id} · ${p.days} 天 · ¥${(p.cents/100).toFixed(2)}`,callback_data:`buy:${id}`}]);
    }
    return send(user,rows.length?'测试商店：请选择要确认的套餐（不会真实收款）。':'暂无可购买的套餐。',cb?[...rows,[{text:'返回主菜单',callback_data:'home'}]]:rows);
  }
  if(cb && /^new-buy:[a-f0-9]{32}$/.test(cb.data??'')){
    try{
      const result=await confirmPurchase(env,buyer,cb.data.slice(8));
      if(result){
        const {order,paid,link,manual}=result;
        const status={pending:paid?'已到账，等待开通。':'待付款。',processing:'开通中。',review:'已到账，等待管理员核对。',delivered:'订阅已开通。'};
        const rows=[[{text:'我的订单',callback_data:'orders'}]];
        if(link)rows.unshift([{text:'支付宝付款',url:link}]);
        if(manual&&!paid)rows.unshift([{text:'收款码 / 提交凭证',callback_data:`manual:${order.id}`}]);
        return reply({method:'editMessageText',chat_id:user,message_id:m.message_id,
          text:`新购订单：${order.id}\n${order.days} 天 · ¥${(order.cents/100).toFixed(2)}\n${status[order.status]}`,
          reply_markup:{inline_keyboard:rows}});
      }
    }catch{ /* Expired or changed quote. */ }
    return reply({method:'answerCallbackQuery',callback_query_id:cb.id,text:'新购确认已失效或套餐售罄，请重新打开商店。',show_alert:true});
  }
  if(cb && /^buy:[a-f0-9]{32}$/.test(cb.data??'')){
    const id=cb.data.slice(4),q=await db.prepare('SELECT * FROM confirmations WHERE id=? AND buyer=? AND NOT EXISTS(SELECT 1 FROM zpay_purchases WHERE quote_id=confirmations.id)').bind(id,buyer).first();
    const notice=message=>reply({method:'answerCallbackQuery',callback_query_id:cb.id,text:message,show_alert:true});
    if(!q)return notice('此按钮不属于当前账号，或已失效。');
    try{await checkout(db,id,buyer,q.plan,q)}catch(e){
      if(e.message==='invalid confirmation'||String(e.message).includes('sold out'))return notice('套餐已变更或售罄，请重新打开商店。');throw e;
    }
    return reply({method:'editMessageText',chat_id:user,message_id:m.message_id,text:`测试订单已创建：${id}\n${q.days} 天，¥${(q.cents/100).toFixed(2)}。未发起真实付款。`,reply_markup:{inline_keyboard:[]}});
  }
  return text('ok',200);
}
export default {fetch:route};
