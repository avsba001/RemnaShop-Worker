import {createHmac} from 'node:crypto';
import {getTelegramSubscriptions} from './bindings.mjs';
import {checkout} from './ledger.mjs';

const back = [{text:'返回我的订阅',callback_data:'subscription'}];

async function verifyOwner(env,buyer,target,request) {
  const {origin,users,hasMore}=await getTelegramSubscriptions(env,Number(buyer),request);
  if (hasMore || users.length!==1 || users[0].id!==target) return null;
  return origin;
}

export async function renewalOptions(env,buyer,target,update,request=fetch) {
  const db=env.DB;
  const origin=await verifyOwner(env,buyer,target,request);
  if (!origin || !await db.prepare(`SELECT 1 AS ok FROM subscription_bindings
    WHERE origin=? AND panel_user=? AND telegram_id=?`).bind(origin,target,Number(buyer)).first()) return null;
  const {results}=await db.prepare('SELECT * FROM plans WHERE stock<>0 ORDER BY id LIMIT 12').all();
  const rows=[];
  for (const plan of results) {
    const id=createHmac('sha256',env.TG_WEBHOOK_SECRET)
      .update(JSON.stringify(['renewal',buyer,origin,target,update,plan.id,plan.cents,plan.days])).digest('hex').slice(0,32);
    await db.prepare(`INSERT INTO renewal_quotes(id,origin,panel_user,buyer,plan,cents,days)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).bind(id,origin,target,buyer,plan.id,plan.cents,plan.days).run();
    rows.push([{text:`${plan.id} · ${plan.days} 天 · ¥${(plan.cents/100).toFixed(2)}`,callback_data:`renew-buy:${id}`}]);
  }
  return {message:rows.length?`选择用户 #${target} 的续费套餐（测试模式）。`:'暂无可续费的套餐。',rows:[...rows,back]};
}

export async function confirmRenewal(env,buyer,id,request=fetch) {
  const db=env.DB;
  const q=await db.prepare('SELECT * FROM renewal_quotes WHERE id=? AND buyer=?').bind(id,buyer).first();
  if (!q || await verifyOwner(env,buyer,q.panel_user,request)!==q.origin) return null;
  const order=await checkout(db,id,buyer,q.plan,q);
  return {order,target:q.panel_user};
}
