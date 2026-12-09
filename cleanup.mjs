import {settings} from './ops-settings.mjs';

const prompt = '过期清理：请回复要检查的面板用户数字 ID。';
const back = [[{text:'返回清理设置',callback_data:'adm:o:cleanup'}]];
const day = 86400000;

export const cleanupReply = message => message.reply_to_message?.from?.is_bot && message.reply_to_message.text === prompt;
export const cleanupPrompt = prompt;

function panelCleanup(env, request) {
  const url = new URL(env.PANEL_URL);
  if (url.protocol !== 'https:' || url.href !== `${url.origin}/` || !env.PANEL_TOKEN) throw Error('invalid panel origin');
  const origin = url.origin;
  const call = (path,method) => request(new URL(path,origin),{
    method,headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'},
    redirect:'error',signal:AbortSignal.timeout(7000),
  });
  const inspect = async (id,days,now) => {
    const result = await call(`/api/users/${id}`,'GET');
    if (!result.ok) throw Error('read failed');
    const {response:user} = await result.json();
    const expiry = Date.parse(user?.expireAt);
    if (user?.id !== id || !Number.isFinite(expiry) || !['ACTIVE','DISABLED','LIMITED','EXPIRED'].includes(user.status)) throw Error('invalid user');
    const action = expiry < now-days*day ? 'delete' : expiry < now && user.status==='ACTIVE' ? 'disable' : null;
    return {expiry,status:user.status,telegram:user.telegramId,action};
  };
  const apply = async (id,action) => {
    const path = `/api/users/${id}`;
    if (action==='delete') {
      if ((await call(path,'DELETE')).status!==204) throw Error('uncertain deletion');
      return;
    }
    const result = await call(`${path}/actions/disable`,'POST');
    if (result.status!==200) throw Error('uncertain disable');
    const {response:user} = await result.json();
    if (user?.id!==id || user.status!=='DISABLED') throw Error('invalid response');
  };
  return {origin,inspect,apply};
}

export function autoCleanupEnabled(env) {
  return env.PANEL_AUTO_CLEANUP==='1' && env.PANEL_CLEANUP_WRITES==='1';
}

export async function runAutoCleanup(env,request=fetch,now=Date.now()) {
  if (!autoCleanupEnabled(env)) return;
  const {origin,inspect,apply}=panelCleanup(env,request);
  const db=env.DB;
  const lease=crypto.randomUUID();
  const cursor=await db.prepare(`INSERT INTO cleanup_cursor(origin,lease,until_at) VALUES (?,?,unixepoch()+240)
    ON CONFLICT(origin) DO UPDATE SET lease=excluded.lease,until_at=excluded.until_at WHERE cleanup_cursor.until_at<=unixepoch()
    RETURNING last_id`).bind(origin,lease).first();
  if (!cursor) return;
  let last=cursor.last_id;
  try {
    const {cleanup:days}=await settings(db);
    const {results}=await db.prepare(`SELECT panel_user,telegram_id FROM subscription_bindings
      WHERE origin=? AND panel_user>? ORDER BY panel_user LIMIT 8`).bind(origin,last).all();
    for (const binding of results) {
      const {panel_user:id,telegram_id:telegram}=binding;
      last=id;
      let current;
      try { current=await inspect(id,days,now); } catch { continue; }
      if (!current.action || current.telegram!==telegram) continue;
      const ticket=crypto.randomUUID();
      const claim=await db.prepare(`INSERT INTO cleanup_actions(id,actor,origin,user_id,action,expiry,user_status,expires,phase)
        SELECT ?,'scheduled',?,?,?,?,?,unixepoch()+240,'running'
        WHERE EXISTS(SELECT 1 FROM subscription_bindings WHERE origin=? AND panel_user=? AND telegram_id=?)
        AND NOT EXISTS(SELECT 1 FROM cleanup_actions WHERE origin=? AND user_id=? AND expiry=? AND phase IN ('running','review'))
        AND NOT EXISTS(SELECT 1 FROM cleanup_actions WHERE origin=? AND user_id=? AND expiry=? AND action=? AND phase='done')`)
        .bind(ticket,origin,id,current.action,current.expiry,current.status,origin,id,telegram,origin,id,current.expiry,origin,id,current.expiry,current.action).run();
      if (claim.meta.changes!==1) continue;
      let fresh;
      try { fresh=await inspect(id,(await settings(db)).cleanup,now); } catch { /* No write has started. */ }
      let phase='stale';
      if (fresh?.telegram===telegram && fresh.expiry===current.expiry && fresh.status===current.status && fresh.action===current.action) {
        try { await apply(id,current.action); phase='done'; } catch { phase='review'; }
      }
      const finish=db.prepare('UPDATE cleanup_actions SET phase=? WHERE id=?').bind(phase,ticket);
      if (phase==='done' && current.action==='delete') {
        await db.batch([finish,db.prepare('DELETE FROM subscription_bindings WHERE origin=? AND panel_user=? AND telegram_id=?').bind(origin,id,telegram)]);
      } else await finish.run();
    }
    if (results.length<8) last=0;
  } finally {
    await db.prepare('UPDATE cleanup_cursor SET last_id=?,until_at=0 WHERE origin=? AND lease=?').bind(last,origin,lease).run();
  }
}

export async function cleanup(env, db, actor, input, view, request = fetch, now = Date.now()) {
  const show = text => view(text, back);
  if (!actor || actor !== String(env.ADMIN_ID ?? '')) return show('仅管理员可用。');
  let panel;
  try { panel=panelCleanup(env,request); } catch { return show('请先配置面板连接。'); }
  const {origin,apply}=panel;
  const inspect=async id=>panel.inspect(id,(await settings(db)).cleanup,now);

  if (input.startsWith('adm:clean:run:')) {
    const ticket = input.slice(14);
    if (env.PANEL_CLEANUP_WRITES !== '1') return show('清理写入未启用。');
    const claim = await db.prepare(`UPDATE cleanup_actions SET phase='running'
      WHERE id=? AND actor=? AND origin=? AND phase='pending' AND expires>unixepoch()
      AND NOT EXISTS (SELECT 1 FROM cleanup_actions prior
        WHERE prior.origin=cleanup_actions.origin AND prior.user_id=cleanup_actions.user_id
          AND prior.expiry=cleanup_actions.expiry
          AND (prior.phase IN ('running','review') OR (prior.phase='done' AND prior.action=cleanup_actions.action)))
      RETURNING user_id,action,expiry,user_status`).bind(ticket,actor,origin).first();
    if (!claim) return show('确认已处理或失效。');
    const finish = async (phase, message) => {
      await db.prepare('UPDATE cleanup_actions SET phase=? WHERE id=?').bind(phase,ticket).run();
      return show(message);
    };
    let current;
    try { current = await inspect(claim.user_id); }
    catch { return finish('stale','无法复核订阅状态，未执行清理。'); }
    if (current.expiry !== claim.expiry || current.status !== claim.user_status || current.action !== claim.action) {
      return finish('stale','订阅状态或清理条件已变化，未执行清理。');
    }
    try { await apply(claim.user_id,claim.action); }
    catch { return finish('review','清理结果待核对，不会自动重试。'); }
    return finish('done',`用户 #${claim.user_id} 已${claim.action==='delete'?'删除':'禁用'}。`);
  }

  const value = input.trim(), id = Number(value);
  if (!/^[1-9]\d{0,15}$/.test(value) || !Number.isSafeInteger(id)) return show('请输入有效的面板用户数字 ID。');
  let current;
  try { current = await inspect(id); } catch { return show('无法读取此用户的订阅状态。'); }
  if (!current.action) return show(`用户 #${id} 当前不符合清理条件。`);
  const summary = `用户 #${id} · 到期 ${new Date(current.expiry).toISOString()}\n拟执行：${current.action==='delete'?'永久删除用户':'禁用用户'}`;
  if (env.PANEL_CLEANUP_WRITES !== '1') return show(`${summary}\n清理写入未启用。`);
  const ticket = crypto.randomUUID();
  await db.prepare(`INSERT INTO cleanup_actions(id,actor,origin,user_id,action,expiry,user_status,expires)
    VALUES (?,?,?,?,?,?,?,unixepoch()+300)`).bind(ticket,actor,origin,id,current.action,current.expiry,current.status).run();
  return view(`${summary}\n确认有效期 5 分钟。`,[[{text:'确认执行',callback_data:`adm:clean:run:${ticket}`}],...back]);
}
