import {createHash,timingSafeEqual} from 'node:crypto';
import {fulfillVerified} from './ledger.mjs';

export function signature(fields,key){
  const text=Object.keys(fields).filter(k=>k!=='sign' && k!=='sign_type' && fields[k]!=='').sort()
    .map(k=>`${k}=${fields[k]}`).join('&');
  return createHash('md5').update(text+key,'utf8').digest('hex');
}
export function zpayRenewalConfig(env){
  if(env.ZPAY_RENEWALS_ENABLED!=='1'||!/^\d+$/.test(env.ZPAY_PID??'')||!env.ZPAY_KEY)return null;
  const cid=env.ZPAY_CID?.trim();
  if(cid && !/^\d+$/.test(cid))return null;
  try {
    const url=new URL(env.PAYMENT_PUBLIC_URL);
    if(url.protocol!=='https:'||url.href!==`${url.origin}/`)return null;
    return {merchant:env.ZPAY_PID,origin:url.origin,cid};
  } catch {return null}
}

export function zpayRenewalLink(env,config,order,title='订阅续费'){
  const fields={pid:config.merchant,type:'alipay',out_trade_no:order.id,
    notify_url:`${config.origin}/payments/zpay/notify`,return_url:`${config.origin}/payments/zpay/return`,
    name:title,money:(order.cents/100).toFixed(2)};
  if(config.cid)fields.cid=config.cid;
  return `https://zpayz.cn/submit.php?${new URLSearchParams({...fields,sign:signature(fields,env.ZPAY_KEY),sign_type:'MD5'})}`;
}

function plain(body,status=200){return new Response(body,{status,headers:{'cache-control':'no-store','referrer-policy':'no-referrer'}})}

const zpayOrders=`(SELECT quote_id,merchant FROM zpay_renewals UNION ALL SELECT quote_id,merchant FROM zpay_purchases)`;

export async function paymentRoute(req,env){
  const url=new URL(req.url);
  if(req.method!=='GET')return plain('method not allowed',405);
  if(url.pathname==='/payments/zpay/return')return plain('Return to Telegram to check your order.');
  if(url.pathname!=='/payments/zpay/notify')return plain('not found',404);
  if(!/^\d+$/.test(env.ZPAY_PID??'') || !env.ZPAY_KEY)return plain('payment unavailable',503);
  const q=url.searchParams;
  if(url.search.length>8193 || q.size>32 || new Set(q.keys()).size!==q.size)return plain('fail',400);
  const p=Object.fromEntries(q);
  // Reject ambiguous canonical strings and duplicate fields before accepting any payment.
  if(Object.entries(p).some(([k,v])=>!/^\w+$/.test(k)||v.includes('&')))return plain('fail',400);
  if((p.sign_type??'MD5')!=='MD5'||!(/^[0-9a-f]{32}$/.test(p.sign??''))||
    !timingSafeEqual(new TextEncoder().encode(p.sign),new TextEncoder().encode(signature(p,env.ZPAY_KEY))))return plain('fail',400);
  if(p.pid!==env.ZPAY_PID||p.type!=='alipay'||p.trade_status!=='TRADE_SUCCESS'||!p.out_trade_no||
    !p.trade_no?.trim()||p.trade_no.length>128||!/^\d{1,9}(?:\.\d{1,2})?$/.test(p.money??''))return plain('fail',400);
  const [yuan,fraction='']=p.money.split('.');const cents=Number(yuan)*100+Number(fraction.padEnd(2,'0'));
  try {
    // First writer wins on both order and trade; replay succeeds only for an identical receipt.
    const [,previous]=await env.DB.batch([
      env.DB.prepare(`INSERT INTO receipts(order_id,trade,cents) SELECT o.id,?,o.cents FROM orders o
        JOIN ${zpayOrders} z ON z.quote_id=o.id
        WHERE o.id=? AND o.cents=? AND z.merchant=? ON CONFLICT DO NOTHING`).bind(p.trade_no,p.out_trade_no,cents,p.pid),
      env.DB.prepare(`SELECT r.trade,r.cents FROM receipts r JOIN ${zpayOrders} z ON z.quote_id=r.order_id
        WHERE r.order_id=? AND z.merchant=?`).bind(p.out_trade_no,p.pid)
    ]);
    const row=previous.results[0];return row?.trade===p.trade_no && row.cents===cents?plain('success'):plain('fail',400);
  } catch {return plain('temporarily unavailable',503)}
}

export async function processReceipts(db,send,kind='renewal',manual=false){
  if (!['renewal','purchase'].includes(kind))throw Error('invalid order kind');
  const table=kind==='purchase'?'zpay_purchases':'zpay_renewals';
  const channel=manual?"merchant='manual-alipay'":"merchant<>'manual-alipay'";
  if(typeof send!=='function')throw Error('no panel adapter');
  // Lost response or terminated Worker: never automatically reclaim a panel write.
  await db.prepare(`UPDATE orders SET status='review' WHERE status='processing' AND claimed_at<=unixepoch()-900
    AND id IN (SELECT quote_id FROM ${table} WHERE ${channel})`).run();
  const {results}=await db.prepare(`SELECT r.* FROM receipts r JOIN orders o ON o.id=r.order_id
    JOIN ${table} z ON z.quote_id=o.id
    WHERE o.status='pending' AND ${channel} ORDER BY r.received_at,r.order_id LIMIT 10`).all();
  for(const r of results)await fulfillVerified(db,r.order_id,r.trade,r.cents,send);
}

export default {fetch:paymentRoute};
