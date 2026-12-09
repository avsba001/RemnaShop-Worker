import {createHmac} from 'node:crypto';
import {checkout} from './ledger.mjs';
import {manualEnabled,manualMerchant} from './manual-alipay.mjs';
import {zpayRenewalConfig,zpayRenewalLink} from './payment.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function purchaseProfile(traffic,strategy,squads){
  if(!Number.isSafeInteger(traffic)||traffic<0||!['NO_RESET','DAY','WEEK','MONTH','MONTH_ROLLING'].includes(strategy)||
    !Array.isArray(squads)||squads.length<1||squads.length>20||squads.some(x=>typeof x!=='string'||!uuid.test(x)))return null;
  return {traffic,strategy,squads:JSON.stringify([...new Set(squads.map(x=>x.toLowerCase()))].sort())};
}

export function purchaseConfig(env,manual=false,existing=false){
  if(!env.PANEL_TOKEN||!(manual?(existing||manualEnabled(env)):env.ZPAY_PURCHASES_ENABLED==='1'))return null;
  const config=manual?{merchant:manualMerchant}:zpayRenewalConfig({...env,ZPAY_RENEWALS_ENABLED:'1'});
  try{
    const panel=new URL(env.PANEL_URL);
    return config&&panel.protocol==='https:'&&panel.href===panel.origin+'/'?{...config,panel:panel.origin}:null;
  }catch{return null}
}

export async function purchaseOptions(env,buyer,update,config){
  const {results}=await env.DB.prepare(`SELECT p.*,f.traffic,f.strategy,f.squads FROM plans p JOIN purchase_profiles f ON f.plan=p.id
    WHERE p.stock<>0 ORDER BY p.id LIMIT 12`).all();
  const rows=[];
  for(const p of results){
    const profile=purchaseProfile(p.traffic,p.strategy,JSON.parse(p.squads));
    if(!profile||profile.squads!==p.squads)continue;
    const id=createHmac('sha256',env.TG_WEBHOOK_SECRET).update(JSON.stringify(['purchase',buyer,update,p.id,p.cents,p.days,
      config.merchant,config.panel,p.traffic,p.strategy,p.squads])).digest('hex').slice(0,32);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO confirmations VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(id,buyer,p.id,p.cents,p.days),
      env.DB.prepare(`INSERT INTO zpay_purchases(quote_id,merchant,origin,traffic,strategy,squads)
        VALUES (?,?,?,?,?,?) ON CONFLICT(quote_id) DO NOTHING`).bind(id,config.merchant,config.panel,p.traffic,p.strategy,p.squads),
    ]);
    rows.push([{text:`${p.id} · ${p.days} 天 · ¥${(p.cents/100).toFixed(2)}`,callback_data:`new-buy:${id}`}]);
  }
  return rows;
}

export async function confirmPurchase(env,buyer,id){
  const q=await env.DB.prepare(`SELECT c.*,z.merchant,z.origin FROM confirmations c JOIN zpay_purchases z ON z.quote_id=c.id
    WHERE c.id=? AND c.buyer=?`).bind(id,buyer).first();
  const manual=q?.merchant===manualMerchant,config=purchaseConfig(env,manual);
  if(!q||!config||q.merchant!==config.merchant||q.origin!==config.panel)return null;
  const order=await checkout(env.DB,id,buyer,q.plan,q);
  const receipt=await env.DB.prepare('SELECT 1 AS paid FROM receipts WHERE order_id=?').bind(id).first();
  return {order,paid:Boolean(receipt),manual,link:!manual&&!receipt&&order.status==='pending'?zpayRenewalLink(env,config,order,'订阅新购'):null};
}

export const profilePrompt='回复：套餐名称 | 流量（GB，0 为不限） | 重置周期（NO_RESET/DAY/WEEK/MONTH/MONTH_ROLLING） | 内部组 UUID（逗号分隔）';

export async function savePurchaseProfile(db,text,view){
  const parts=text.split(/[|｜]/).map(x=>x.trim());
  const [plan,gb,strategy,groups]=parts;
  const profile=parts.length===4&&/^(0|[1-9]\d{0,6})$/.test(gb)?purchaseProfile(Number(gb)*1073741824,strategy,groups.split(/[,，]/).map(x=>x.trim())):null;
  const back=[[{text:'返回套餐管理',callback_data:'adm:list:0'}]];
  if(!profile||!plan||plan.length>40)return view('开通参数格式不正确。',back);
  const row=await db.prepare(`INSERT INTO purchase_profiles(plan,traffic,strategy,squads)
    SELECT id,?,?,? FROM plans WHERE id=? ON CONFLICT(plan) DO UPDATE SET
    traffic=excluded.traffic,strategy=excluded.strategy,squads=excluded.squads RETURNING plan`)
    .bind(profile.traffic,profile.strategy,profile.squads,plan).first();
  return view(row?`已保存 ${row.plan} 的开通参数。`:'找不到此套餐。',back);
}

export async function purchaseSubscription(env,buyer,id,view,request=fetch){
  const back=[[{text:'返回我的订单',callback_data:'orders'}]];
  try{
    const row=await env.DB.prepare(`SELECT z.origin,z.panel_user FROM zpay_purchases z JOIN orders o ON o.id=z.quote_id
      JOIN subscription_bindings b ON b.origin=z.origin AND b.panel_user=z.panel_user AND CAST(b.telegram_id AS TEXT)=o.buyer
      WHERE o.id=? AND o.buyer=? AND o.status='delivered'`).bind(id,buyer).first();
    if(!row||new URL(env.PANEL_URL).origin!==row.origin||!env.PANEL_TOKEN)return view('订单未开通或不属于当前账号。',back);
    const response=await request(new URL(`/api/users/by-username/rs_${id}`,row.origin),{
      headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(7000),
    });
    if(response.status!==200)throw Error('upstream failed');
    const {response:user}=await response.json();
    if(user?.id!==row.panel_user||user.telegramId!==Number(buyer)||user.username!==`rs_${id}`)throw Error('ownership changed');
    const link=new URL(user.subscriptionUrl);
    if(link.protocol!=='https:'||link.username||link.password)throw Error('invalid subscription URL');
    return view('订阅已开通。请妥善保管订阅链接，不要转发。',[[{text:'打开订阅链接',url:link.href}],...back]);
  }catch{return view('暂时无法核验订阅或读取链接。',back)}
}

export async function deliverPurchase(env,order,request=fetch){
  const q=await env.DB.prepare(`SELECT c.buyer,c.plan,c.cents,c.days,z.* FROM confirmations c JOIN zpay_purchases z ON z.quote_id=c.id
    WHERE c.id=?`).bind(order.id).first();
  const config=purchaseConfig(env,q?.merchant===manualMerchant,true);
  const buyer=Number(order.buyer);
  if(!config||!q||q.origin!==config.panel||q.buyer!==order.buyer||!Number.isSafeInteger(buyer)||buyer<=0||
    q.days!==order.days||q.cents!==order.cents||q.plan!==order.plan||q.panel_user!==null)throw Error('purchase requires review');
  const groups=JSON.parse(q.squads);
  if(!purchaseProfile(q.traffic,q.strategy,groups))throw Error('purchase profile requires review');
  const username='rs_'+order.id;
  const expireAt=new Date(Date.now()+order.days*86400000).toISOString();
  const result=await request(new URL('/api/users',q.origin),{
    method:'POST',headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json','Content-Type':'application/json'},
    body:JSON.stringify({username,expireAt,telegramId:buyer,status:'ACTIVE',trafficLimitBytes:q.traffic,
      trafficLimitStrategy:q.strategy,activeInternalSquads:groups}),redirect:'error',signal:AbortSignal.timeout(10000),
  });
  if(result.status!==201)throw Error('purchase response requires review');
  const {response}=await result.json();
  if(!Number.isSafeInteger(response?.id)||response.id<=0||response.telegramId!==buyer||response.username!==username||
    !Number.isFinite(Date.parse(response.expireAt)))throw Error('invalid purchase response');
  await env.DB.batch([
    env.DB.prepare('INSERT INTO subscription_bindings(origin,panel_user,telegram_id) VALUES (?,?,?)').bind(q.origin,response.id,buyer),
    env.DB.prepare('UPDATE zpay_purchases SET panel_user=? WHERE quote_id=?').bind(response.id,order.id),
  ]);
}
