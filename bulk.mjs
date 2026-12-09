const btn = (text, callback_data) => ({text, callback_data});
const home = [btn('返回主菜单', 'home')];
const queue = [btn('批量任务', 'adm:jobs')];
const prompts = {
  extend: '批量续期：回复「天数 | 面板用户 ID」，多个 ID 用空格分隔。例如：30 | 12 34。',
  revoke: '批量撤销订阅凭据：回复面板用户 ID，多个 ID 用空格分隔。例如：12 34。',
};
const names = {extend:'批量续期', revoke:'批量撤销订阅凭据'};
const phases = {pending:'待执行',running:'执行中',done:'成功',review:'待核对'};
export const bulkReply = m => m.reply_to_message?.from?.is_bot && Object.keys(prompts).find(k => prompts[k] === m.reply_to_message.text);

function panelOrigin(env) {
  try {
    const url = new URL(env.PANEL_URL);
    if (env.PANEL_TOKEN && url.protocol === 'https:' && url.href === `${url.origin}/`) return url.origin;
  } catch { return null; }
  return null;
}

export async function prepareBulk(env, db, actor, kind, m, view) {
  const origin = panelOrigin(env);
  const rows = [[btn('返回批量操作','adm:bulk')],home];
  if (!origin) return view('请先配置面板连接。', rows);
  const text = typeof m.text === 'string' ? m.text.trim() : '';
  const parts = kind === 'extend' ? text.split(/[|｜]/).map(x=>x.trim()) : ['0',text];
  const [rawDays, rawIds=''] = parts;
  const days = Number(rawDays);
  const ids = [...new Set(rawIds.split(/[,，\s]+/))];
  if (!Number.isSafeInteger(m.message_id) || m.message_id < 1 || parts.length !== 2 || !/^\d{1,4}$/.test(rawDays) ||
      (kind==='extend' && days < 1) || ids.length > 20 || !ids.every(id=>/^[1-9]\d{0,15}$/.test(id)&&Number.isSafeInteger(Number(id)))) {
    return view('请检查天数和数字用户 ID，每批最多 20 位用户。', rows);
  }
  const id = `${actor}:${m.message_id}`;
  await db.prepare('INSERT INTO bulk_jobs(id,actor,origin,action,days,targets) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
    .bind(id,actor,origin,kind,days,JSON.stringify(ids.map(Number))).run();
  return bulkView(env,db,actor,`adm:job:view:${id}`,view);
}

export async function bulkView(env,db,actor,action,view,ask,request=fetch) {
  if (!actor || actor !== String(env.ADMIN_ID ?? '')) return view('仅管理员可用。',[home]);
  if (action === 'adm:bulk') return view('批量操作\n按面板数字用户 ID 选择，确认后进入队列。',[[btn(names.extend,'adm:bulk:extend')],[btn(names.revoke,'adm:bulk:revoke')],queue,home]);
  if (action === 'adm:bulk:extend' || action === 'adm:bulk:revoke') return ask(prompts[action.slice(9)]);
  if (action === 'adm:jobs') {
    const {results} = await db.prepare('SELECT id,action,status FROM bulk_jobs WHERE actor=? ORDER BY rowid DESC LIMIT 15').bind(actor).all();
    return view(`批量任务（最近 15 条）${results.length?'':'\n暂无任务。'}`, [...results.map(j=>[btn(`${names[j.action]} · ${j.status==='pending'?'待确认':'查看进度'}`,`adm:job:view:${j.id}`)]),home]);
  }
  const match = /^adm:job:(view|confirm|step):([1-9]\d{0,15}:[1-9]\d{0,15})(?::([1-9]\d{0,15}))?$/.exec(action);
  if (!match) return view('任务入口无效。',[queue,home]);
  const [,op,id,target] = match;
  if ((op==='step') !== Boolean(target) || (target && !Number.isSafeInteger(Number(target)))) return view('任务入口无效。',[queue]);
  const job = await db.prepare('SELECT * FROM bulk_jobs WHERE id=? AND actor=?').bind(id,actor).first();
  if (!job) return view('任务不存在。',[queue]);
  const origin = panelOrigin(env);
  if (op !== 'view' && (env.PANEL_BULK_WRITES!=='1' || !origin || job.origin!==origin)) return view('面板批量写入未启用，或任务的面板连接已变化。',[queue]);
  if (op === 'confirm') {
    await db.prepare("UPDATE bulk_jobs SET status='queued' WHERE id=? AND status='pending' AND created>unixepoch()-900").bind(id).run();
  }
  if (op === 'step' && job.status === 'queued') {
    await db.prepare("UPDATE bulk_items SET phase='review' WHERE job=? AND phase='running' AND started<unixepoch()-120").bind(id).run();
    const item = await db.prepare(`UPDATE bulk_items SET phase='running',started=unixepoch()
      WHERE job=? AND user_id=? AND user_id=(SELECT MIN(user_id) FROM bulk_items WHERE job=? AND phase='pending')
      AND phase='pending' AND NOT EXISTS(SELECT 1 FROM bulk_items WHERE job=? AND phase='running') RETURNING user_id`).bind(id,Number(target),id,id).first();
    if (item) {
      let phase = 'review';
      try {
        const body = job.action==='extend' ? {days:job.days} : {revokeOnlyPasswords:false};
        const url = new URL(`/api/users/${item.user_id}/actions/${job.action}`,origin);
        const response = await request(url,{method:'POST',headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(7000)});
        if (response.status===200 && (await response.json()).response?.id===item.user_id) phase='done';
      } catch { /* Preserve uncertain writes for review. */ }
      await db.prepare("UPDATE bulk_items SET phase=? WHERE job=? AND user_id=? AND phase='running'").bind(phase,id,item.user_id).run();
    }
  }
  const {results} = await db.prepare(`SELECT j.status,j.created,i.user_id,i.phase FROM bulk_jobs j
    JOIN bulk_items i ON j.id=i.job WHERE j.id=? ORDER BY i.user_id`).bind(id).all();
  const awaiting = results[0]?.status === 'pending';
  const rows = [[btn('刷新',`adm:job:view:${id}`)],queue,home];
  if (awaiting) rows.unshift([btn('确认加入队列',`adm:job:confirm:${id}`)]);
  else {
    const next = results.find(r=>r.phase==='running') ?? results.find(r=>r.phase==='pending');
    if (next) rows.unshift([btn('执行或核对当前项',`adm:job:step:${id}:${next.user_id}`)]);
  }
  const warning = job.action==='revoke'?'\n撤销会更换订阅链接和凭据。':` · ${job.days} 天`;
  return view(`${names[job.action]}${warning}\n${awaiting?'待确认（15 分钟内有效）':'任务进度'}\n${results.map(r=>`#${r.user_id} · ${phases[r.phase]}`).join('\n')}`,rows);
}
