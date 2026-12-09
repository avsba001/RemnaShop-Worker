const button = (text, callback_data) => ({text, callback_data});
const home = [button('返回主菜单', 'home')];
const menu = [button('返回群发通知', 'adm:cast')];
const prompt = '请回复这条消息，发送要群发的文字、图片或文件。机器人先显示预览和接收人数。';
export const isBroadcastReply = m => m.reply_to_message?.from?.is_bot && m.reply_to_message.text === prompt;

export async function draftBroadcast(env, db, actor, message, view) {
  if (!actor || actor !== String(env.ADMIN_ID ?? '')) return view('仅管理员可用。', [home]);
  if (!Number.isSafeInteger(message.message_id) || message.message_id < 1) return view('消息无效。', [menu]);
  const preview = typeof message.text === 'string' && message.text.trim() ? message.text.slice(0,600)
    : message.photo?.length ? `图片 ${String(message.caption ?? '').slice(0,500)}`
    : message.document ? `文件 ${String(message.document.file_name ?? '').slice(0,150)} ${String(message.caption ?? '').slice(0,350)}` : null;
  if (!preview) return view('请选择文字、图片或文件。', [menu]);
  const row = await db.prepare(`INSERT INTO broadcasts(id,actor,message_id,preview) VALUES (?,?,?,?)
    ON CONFLICT(actor,message_id) DO UPDATE SET id=broadcasts.id RETURNING id`)
    .bind(crypto.randomUUID(),actor,message.message_id,preview).first();
  return broadcastView(env,db,actor,`adm:cast:view:${row.id}`,view);
}

export async function broadcastView(env, db, actor, action, view, ask, request=fetch) {
  if (!actor || actor !== String(env.ADMIN_ID ?? '')) return view('仅管理员可用。', [home]);
  if (action==='adm:cast') {
    const {results}=await db.prepare('SELECT id,message_id FROM broadcasts WHERE actor=? ORDER BY rowid DESC LIMIT 10').bind(actor).all();
    return view('群发通知\n接收范围为本店已有订单的客户。', [[button('新建群发','adm:cast:new')], ...results.map(r=>[button(`查看群发 #${r.message_id}`,`adm:cast:view:${r.id}`)]),home]);
  }
  if (action==='adm:cast:new') return ask(prompt);
  const match=/^adm:cast:(view|confirm|s):([a-f0-9-]{36})(?::([1-9]\d{0,15}))?$/.exec(action);
  if (!match) return view('群发入口无效。',[menu]);
  const [,op,id,target]=match;
  if ((op==='s')!==Boolean(target) || (target&&!Number.isSafeInteger(Number(target)))) return view('群发入口无效。',[menu]);
  const job=await db.prepare('SELECT * FROM broadcasts WHERE id=? AND actor=?').bind(id,actor).first();
  if (!job) return view('群发任务不存在。',[menu]);
  const enabled=env.TG_BROADCAST_ENABLED==='1' && /^\d+:[\w-]+$/.test(env.TG_BOT_TOKEN ?? '');
  if (op!=='view' && !enabled) return view('群发发送未启用。',[menu]);
  if (op==='confirm') await db.prepare('UPDATE broadcasts SET confirmed=1 WHERE id=? AND created>unixepoch()-900').bind(id).run();
  if (op==='s' && job.confirmed) {
    await db.prepare("UPDATE broadcast_targets SET status='review' WHERE job=? AND status='sending' AND started<unixepoch()-120").bind(id).run();
    const claim=await db.prepare(`UPDATE broadcast_targets SET status='sending',started=unixepoch()
      WHERE job=? AND recipient=? AND status='pending'
      AND NOT EXISTS(SELECT 1 FROM broadcast_targets WHERE job=? AND status='sending') RETURNING recipient`).bind(id,target,id).first();
    if (claim) {
      let status='review';
      try {
        const response=await request(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/copyMessage`,{
          method:'POST',redirect:'error',signal:AbortSignal.timeout(7000),headers:{'Content-Type':'application/json'},
          body:JSON.stringify({chat_id:Number(claim.recipient),from_chat_id:Number(actor),message_id:job.message_id}),
        });
        if (response.ok && (await response.json()).ok===true) status='sent';
      } catch { /* Keep uncertain sends for review. */ }
      await db.prepare("UPDATE broadcast_targets SET status=? WHERE job=? AND recipient=? AND status='sending'").bind(status,id,target).run();
    }
  }
  const result=await db.prepare(`SELECT b.confirmed, count(t.recipient) total,
    count(CASE WHEN t.status='sent' THEN 1 END) sent, count(CASE WHEN t.status='review' THEN 1 END) review,
    COALESCE(min(CASE WHEN t.status='sending' THEN t.recipient END),min(CASE WHEN t.status='pending' THEN t.recipient END)) target
    FROM broadcasts b LEFT JOIN broadcast_targets t ON t.job=b.id WHERE b.id=? GROUP BY b.id`).bind(id).first();
  const rows=[[button('刷新',`adm:cast:view:${id}`)],menu];
  if (enabled && result.target) rows.unshift([result.confirmed
    ? button('执行下一位',`adm:cast:s:${id}:${result.target}`)
    : button('确认群发',`adm:cast:confirm:${id}`)]);
  return view(`群发预览\n${job.preview}\n\n接收 ${result.total} 人 · 已发送 ${result.sent} · 待核对 ${result.review}${enabled?'':'\n群发发送未启用。'}`,rows);
}

export async function riskAudit(db, page, view) {
  const {results}=await db.prepare('SELECT panel_user,score,level,action,created FROM risk_events ORDER BY id DESC LIMIT 9 OFFSET ?').bind(page*8).all();
  const nav=[];
  if (page) nav.push(button('上一页',`adm:ra:${page-1}`));
  if (results.length>8 && page<99999) nav.push(button('下一页',`adm:ra:${page+1}`));
  const clean=value=>value.replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,60);
  const rows=results.slice(0,8).map(r=>`${new Date(r.created*1000).toISOString()} · #${r.panel_user} · ${clean(r.level)} · ${r.score} 分 · ${clean(r.action)}`);
  return view(`风控回溯 · 第 ${page+1} 页\n${rows.join('\n')||'暂无记录。自动检测尚未启用。'}`,[...(nav.length?[nav]:[]),home]);
}
