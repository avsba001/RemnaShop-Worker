import {settings} from './ops-settings.mjs';

const prompt = '过期清理：请回复要检查的面板用户数字 ID。';
const back = [[{text:'返回清理设置',callback_data:'adm:o:cleanup'}]];
const day = 86400000;

export const cleanupReply = message => message.reply_to_message?.from?.is_bot && message.reply_to_message.text === prompt;
export const cleanupPrompt = prompt;

export async function cleanup(env, db, actor, input, view, request = fetch, now = Date.now()) {
  const show = text => view(text, back);
  if (!actor || actor !== String(env.ADMIN_ID ?? '')) return show('仅管理员可用。');
  let origin;
  try {
    const url = new URL(env.PANEL_URL);
    if (url.protocol !== 'https:' || url.href !== `${url.origin}/` || !env.PANEL_TOKEN) throw Error();
    origin = url.origin;
  } catch { return show('请先配置面板连接。'); }
  const call = (path, method) => request(new URL(path, origin), {
    method, headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'},
    redirect:'error', signal:AbortSignal.timeout(7000),
  });
  const inspect = async id => {
    const response = await call(`/api/users/${id}`, 'GET');
    if (!response.ok) throw Error('read failed');
    const {response:user} = await response.json();
    const expiry = Date.parse(user?.expireAt);
    if (user?.id !== id || !Number.isFinite(expiry) || !['ACTIVE','DISABLED','LIMITED','EXPIRED'].includes(user.status)) throw Error('invalid user');
    const {cleanup:days} = await settings(db);
    const action = expiry < now - days * day ? 'delete' : expiry < now && user.status === 'ACTIVE' ? 'disable' : null;
    return {expiry, status:user.status, action};
  };

  if (input.startsWith('adm:clean:run:')) {
    const ticket = input.slice(14);
    if (env.PANEL_CLEANUP_WRITES !== '1') return show('清理写入未启用。');
    const claim = await db.prepare(`UPDATE cleanup_actions SET phase='running'
      WHERE id=? AND actor=? AND origin=? AND phase='pending' AND expires>unixepoch()
      AND NOT EXISTS (SELECT 1 FROM cleanup_actions prior
        WHERE prior.origin=cleanup_actions.origin AND prior.user_id=cleanup_actions.user_id
          AND prior.expiry=cleanup_actions.expiry AND prior.action=cleanup_actions.action
          AND prior.phase IN ('running','review','done'))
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
    const path = `/api/users/${claim.user_id}`;
    try {
      if (claim.action === 'delete') {
        if ((await call(path,'DELETE')).status !== 204) throw Error('uncertain deletion');
      } else {
        const result = await call(`${path}/actions/disable`,'POST');
        if (result.status !== 200) throw Error('uncertain disable');
        const {response:user} = await result.json();
        if (user?.id !== claim.user_id || user.status !== 'DISABLED') throw Error('invalid response');
      }
    } catch { return finish('review','清理结果待核对，不会自动重试。'); }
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
