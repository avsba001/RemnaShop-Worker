import {createHmac,timingSafeEqual} from 'node:crypto';
import {checkout} from './ledger.mjs';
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
  const buyer=String(user), db=env.DB;
  const menu=await menuAction({env,cb,m,user,buyer,db,reply,send});
  if(menu)return menu;
  if((!cb && m.text==='/shop') || cb?.data==='shop'){
    const {results}=await db.prepare('SELECT * FROM plans WHERE stock<>0 ORDER BY id LIMIT 12').all();
    const rows=[];
    for(const p of results){
      const id=createHmac('sha256',env.TG_WEBHOOK_SECRET).update(JSON.stringify([buyer,u.update_id,p.id,p.cents,p.days])).digest('hex').slice(0,32);
      await db.prepare('INSERT INTO confirmations VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(id,buyer,p.id,p.cents,p.days).run();
      rows.push([{text:`${p.id} · ${p.days} 天 · ¥${(p.cents/100).toFixed(2)}`,callback_data:`buy:${id}`}]);
    }
    return send(user,rows.length?'测试商店：请选择要确认的套餐（不会真实收款）。':'暂无可购买的套餐。',cb?[...rows,[{text:'返回主菜单',callback_data:'home'}]]:rows);
  }
  if(cb && /^buy:[a-f0-9]{32}$/.test(cb.data??'')){
    const id=cb.data.slice(4),q=await db.prepare('SELECT * FROM confirmations WHERE id=? AND buyer=?').bind(id,buyer).first();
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
