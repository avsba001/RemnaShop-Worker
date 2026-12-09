import {manualEnabled} from './manual-alipay.mjs';

const back = [[{text:'返回主菜单',callback_data:'home'}]];
const validId = id => Number.isSafeInteger(id) && id > 0;

export async function getTelegramSubscriptions(env,telegram,request=fetch) {
  if (!validId(telegram) || !env.PANEL_TOKEN) throw Error('invalid subscription query');
    const origin = new URL(env.PANEL_URL);
    if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`) throw Error('invalid origin');
    const url = new URL('/api/users/stream', origin);
    url.search = new URLSearchParams({telegramId:String(telegram),size:'2'});
    const result = await request(url, {
      method:'GET', headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'},
      redirect:'error', signal:AbortSignal.timeout(7000),
    });
    if (!result.ok) throw Error('panel request failed');
    const {response} = await result.json();
    if (!Array.isArray(response?.users) || typeof response.hasMore !== 'boolean') throw Error('invalid page');
    const {users,hasMore} = response;
    if (users.some(user => !validId(user?.id) || user.telegramId !== telegram)) throw Error('inconsistent ownership');
    return {origin:origin.origin,users,hasMore};
}

export async function bindingView(env, db, buyer, view, request = fetch, lookupOnly = false) {
  const telegram = Number(buyer);
  if (!validId(telegram)) return view('账号无效。', back);
  if (!env.PANEL_URL || !env.PANEL_TOKEN) return view('订阅查询暂不可用。', back);
  try {
    const {origin,users,hasMore} = await getTelegramSubscriptions(env,telegram,request);
    if (hasMore || users.length > 1) return view('发现多个匹配订阅，请联系管理员核对归属。',back);
    if (!users.length) return view('暂无绑定到本 Telegram 账号的订阅。',back);
    const [user] = users;
    const expiry = Date.parse(user.expireAt);
    const statuses = {ACTIVE:'有效',DISABLED:'已禁用',LIMITED:'流量受限',EXPIRED:'已过期'};
    if (!Number.isFinite(expiry) || !Object.hasOwn(statuses,user.status)) throw Error('invalid subscription');
    if (lookupOnly) return view(`面板用户 #${user.id} · ${statuses[user.status]}\n到期时间：${new Date(expiry).toISOString()}`,back);
    const row = await db.prepare(`INSERT INTO subscription_bindings(origin,panel_user,telegram_id)
      VALUES (?,?,?) ON CONFLICT(origin,panel_user) DO UPDATE SET telegram_id=excluded.telegram_id
      WHERE subscription_bindings.telegram_id=excluded.telegram_id RETURNING panel_user`)
      .bind(origin,user.id,telegram).first();
    if (!row) return view('这条订阅的绑定记录有冲突，请联系管理员核对。',back);
    return view(`我的订阅\n面板用户 ID：${user.id}\n状态：${statuses[user.status]}\n到期时间：${new Date(expiry).toISOString()}`,[[{text:'选择续费套餐',callback_data:`renew:${user.id}`}],...(manualEnabled(env)?[[{text:'人工支付宝续费',callback_data:`renew-manual:${user.id}`}]]:[]),...back]);
  } catch { return view('订阅查询暂不可用，请稍后再试。',back); }
}
