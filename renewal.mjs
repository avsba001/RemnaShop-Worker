import {createHmac} from 'node:crypto';
import {getTelegramSubscriptions} from './bindings.mjs';
import {checkout} from './ledger.mjs';
import {manualEnabled,manualMerchant} from './manual-alipay.mjs';
import {zpayRenewalConfig,zpayRenewalLink} from './payment.mjs';

const back = [{text:'返回我的订阅',callback_data:'subscription'}];

async function verifyOwner(env,buyer,target,request) {
  const {origin,users,hasMore}=await getTelegramSubscriptions(env,Number(buyer),request);
  if (hasMore || users.length!==1 || users[0].id!==target) return null;
  return origin;
}

const hasBinding = (db,origin,target,buyer) => db.prepare(`SELECT 1 AS ok FROM subscription_bindings
  WHERE origin=? AND panel_user=? AND telegram_id=?`).bind(origin,target,Number(buyer)).first();

export async function renewalOptions(env,buyer,target,update,request=fetch,manual=false) {
  const db=env.DB;
  const origin=await verifyOwner(env,buyer,target,request);
  if (!origin || !await hasBinding(db,origin,target,buyer)) return null;
  if(manual&&!manualEnabled(env))return null;
  const config=manual?{merchant:manualMerchant}:zpayRenewalConfig(env);
  const {results}=await db.prepare('SELECT * FROM plans WHERE stock<>0 ORDER BY id LIMIT 12').all();
  const rows=[];
  for (const plan of results) {
    const parts=['renewal',buyer,origin,target,update,plan.id,plan.cents,plan.days];
    if(config)parts.push('zpay',config.merchant);
    const id=createHmac('sha256',env.TG_WEBHOOK_SECRET)
      .update(JSON.stringify(parts)).digest('hex').slice(0,32);
    const quote=db.prepare(`INSERT INTO renewal_quotes(id,origin,panel_user,buyer,plan,cents,days)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).bind(id,origin,target,buyer,plan.id,plan.cents,plan.days);
    if(config)await db.batch([quote,db.prepare(`INSERT INTO zpay_renewals(quote_id,merchant)
      VALUES (?,?) ON CONFLICT(quote_id) DO NOTHING`).bind(id,config.merchant)]);
    else await quote.run();
    rows.push([{text:`${plan.id} · ${plan.days} 天 · ¥${(plan.cents/100).toFixed(2)}`,callback_data:`renew-buy:${id}`}]);
  }
  return {message:rows.length?`选择用户 #${target} 的续费套餐${manual?'（人工支付宝）':config?'（支付宝）':'（测试模式）'}。`:'暂无可续费的套餐。',rows:[...rows,back]};
}

export async function confirmRenewal(env,buyer,id,request=fetch) {
  const db=env.DB;
  const q=await db.prepare(`SELECT q.*,z.merchant FROM renewal_quotes q LEFT JOIN zpay_renewals z ON z.quote_id=q.id
    WHERE q.id=? AND q.buyer=?`).bind(id,buyer).first();
  if(!q || !await hasBinding(db,q.origin,q.panel_user,buyer) || await verifyOwner(env,buyer,q.panel_user,request)!==q.origin)return null;
  const manual=q.merchant===manualMerchant;
  const config=manual?(manualEnabled(env)?{merchant:manualMerchant}:null):zpayRenewalConfig(env);
  if(q.merchant!==null && config?.merchant!==q.merchant)return null;
  const order=await checkout(db,id,buyer,q.plan,q);
  const receipt=q.merchant!==null && await db.prepare('SELECT 1 AS paid FROM receipts WHERE order_id=?').bind(id).first();
  const paymentUrl=q.merchant!==null && !manual && order.status==='pending' && !receipt ? zpayRenewalLink(env,config,order) : null;
  return {order,target:q.panel_user,paid:Boolean(receipt),payable:q.merchant!==null,paymentUrl,manual};
}

export async function deliverRenewal(env,order,request=fetch) {
  const q=await env.DB.prepare(`SELECT q.* FROM renewal_quotes q JOIN zpay_renewals z ON z.quote_id=q.id
    WHERE q.id=? AND q.buyer=?`).bind(order.id,order.buyer).first();
  if(!q || q.days!==order.days || q.plan!==order.plan || q.cents!==order.cents ||
    !await hasBinding(env.DB,q.origin,q.panel_user,order.buyer) ||
    await verifyOwner(env,order.buyer,q.panel_user,request)!==q.origin)throw Error('renewal ownership requires review');
  const result=await request(new URL(`/api/users/${q.panel_user}/actions/extend`,q.origin),{
    method:'POST',headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json','Content-Type':'application/json'},
    body:JSON.stringify({days:order.days}),redirect:'error',signal:AbortSignal.timeout(10000),
  });
  if(result.status!==200)throw Error('renewal response requires review');
  const {response}=await result.json();
  if(response?.id!==q.panel_user || !Number.isFinite(Date.parse(response.expireAt)))throw Error('invalid renewal response');
}
