const button = (text, callback_data) => ({text, callback_data});
const home = [button('返回主菜单', 'home')];
const risk = [button('返回风控策略', 'adm:risk')];
const templates = [button('返回模板中心', 'adm:tpl')];
const policyPrompt = '请输入执行模式、低阈值、高阈值和解封小时数，用空格分隔。例如：gray 80 130 12。模式可选 observe、gray、enforce。';
const templatePrompt = '请回复自定义模板名称（最多 30 个字符）。';
const builtins = {
  strict: {name:'严格风控模板', mode:'enforce', low:70, high:120, interval:30},
  stable: {name:'稳定运营模板', mode:'gray', low:80, high:130, interval:60},
  growth: {name:'增长推广模板', mode:'observe', low:90, high:160, interval:60},
};
const selectCurrent = `SELECT mode,low,high,hours,revision FROM risk_config ORDER BY revision DESC LIMIT 1`;
const selectInterval = `SELECT value,rowid AS revision FROM setting_edits WHERE setting='interval' ORDER BY rowid DESC LIMIT 1`;
const defaultPolicy = {mode:'enforce',low:80,high:130,hours:12,revision:0};
const summary = p => `模式 ${p.mode} · 阈值 ${p.low}/${p.high} · 解封 ${p.hours} 小时`;
const policyVersionsMatch = `COALESCE((SELECT MAX(revision) FROM risk_config),0)=p.revision
  AND COALESCE((SELECT MAX(rowid) FROM setting_edits WHERE setting='interval'),0)=p.interval_revision`;

export function riskReply(message) {
  if (!message.reply_to_message?.from?.is_bot) return null;
  if (message.reply_to_message.text === policyPrompt) return 'policy';
  if (message.reply_to_message.text === templatePrompt) return 'template';
  return null;
}

export async function riskInput(db, actor, message, kind, view) {
  const input = typeof message.text === 'string' ? message.text.trim() : '';
  if (!Number.isSafeInteger(message.message_id) || message.message_id < 1) return view('消息无效。', [home]);
  const source = `${actor}:${message.message_id}`;
  if (kind === 'policy') {
    const match = /^(observe|gray|enforce)\s+([1-9]\d{0,5})\s+([1-9]\d{0,5})\s+([1-9]\d{0,3})$/.exec(input);
    if (!match || Number(match[2]) >= Number(match[3])) return view('格式无效，且低阈值必须小于高阈值。', [risk]);
    const [,mode,low,high,hours] = match;
    const change = await db.prepare(`INSERT INTO risk_config(actor,source,mode,low,high,hours)
      SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM risk_config WHERE actor=? AND source GLOB ?
        AND CAST(substr(source,instr(source,':')+1) AS INTEGER)>=?) ON CONFLICT(source) DO NOTHING`)
      .bind(actor,source,mode,Number(low),Number(high),Number(hours),actor,`${actor}:[0-9]*`,message.message_id).run();
    return view(change.meta.changes ? '风控策略已保存。' : '消息已处理或早于现有设置。', [risk]);
  }
  if (!input || input.length > 30 || /[\p{Cc}\p{Cf}]/u.test(input)) return view('模板名称无效。', [templates]);
  const saved = await db.prepare(`INSERT INTO risk_templates(source,name,mode,low,high,hours,interval)
    SELECT ?,?,COALESCE(p.mode,'enforce'),COALESCE(p.low,80),COALESCE(p.high,130),COALESCE(p.hours,12),
      COALESCE((SELECT value FROM setting_edits WHERE setting='interval' ORDER BY rowid DESC LIMIT 1),60)
    FROM (SELECT 1) LEFT JOIN (${selectCurrent}) p ON 1 WHERE 1 ON CONFLICT(source) DO NOTHING`)
    .bind(source,input).run();
  return view(saved.meta.changes ? `已保存模板：${input}` : '该消息已处理。', [templates]);
}

export async function riskView(db,actor,action,view,ask) {
  if (action === 'adm:risk:edit') return ask(policyPrompt);
  if (action === 'adm:tpl:save') return ask(templatePrompt);
  if (action === 'adm:risk') {
    const current = await db.prepare(selectCurrent).first() ?? defaultPolicy;
    return view(`风控策略\n${summary(current)}\n后台风险评估和处置尚未启用。`, [[button('修改策略','adm:risk:edit'),button('模板中心','adm:tpl')],home]);
  }
  const page = /^adm:tpl(?::page:(\d{1,6}))?$/.exec(action);
  if (page) {
    const number = Number(page[1] ?? 0);
    const {results} = await db.prepare('SELECT id,name FROM risk_templates ORDER BY id DESC LIMIT 9 OFFSET ?').bind(number*8).all();
    const nav = [];
    if (number > 0) nav.push(button('上一页', `adm:tpl:page:${number-1}`));
    if (results.length > 8 && number < 999999) nav.push(button('下一页', `adm:tpl:page:${number+1}`));
    return view('模板中心', [
      ...Object.entries(builtins).map(([key,t])=>[button(t.name,`adm:tpl:pick:${key}`)]),
      ...results.slice(0,8).map(t=>[button(t.name,`adm:tpl:pick:${t.id}`)]),
      ...(nav.length ? [nav] : []), [button('保存当前为自定义模板','adm:tpl:save')],home,
    ]);
  }
  const pick = /^adm:tpl:pick:(strict|stable|growth|[1-9]\d{0,14})$/.exec(action);
  if (pick) {
    const key = pick[1];
    const custom = !Object.hasOwn(builtins,key);
    const chosen = custom ? await db.prepare('SELECT * FROM risk_templates WHERE id=?').bind(Number(key)).first() : builtins[key];
    if (!chosen) return view('模板不存在。', [templates]);
    const [policy,interval] = await db.batch([db.prepare(selectCurrent), db.prepare(selectInterval)]);
    const current = policy.results[0] ?? defaultPolicy;
    const id = crypto.randomUUID();
    const target = {...current,...chosen};
    await db.prepare('INSERT INTO risk_previews VALUES (?,?,?,?,?,?,?,?,?,unixepoch()+300)')
      .bind(id,actor,current.revision,interval.results[0]?.revision ?? 0,target.mode,target.low,target.high,target.hours,target.interval).run();
    return view(`确认应用「${chosen.name}」？\n${summary(target)}\n检测周期 ${target.interval} 分钟`, [[button('确认应用',`adm:tpl:apply:${id}`)],templates]);
  }
  const apply = /^adm:tpl:apply:([a-f0-9-]{36})$/.exec(action);
  if (apply) {
    const result = await db.prepare(`INSERT INTO risk_config(actor,source,mode,low,high,hours,interval)
      SELECT p.actor,p.id,p.mode,p.low,p.high,p.hours,p.interval FROM risk_previews p
      WHERE p.id=? AND p.actor=? AND p.expires>unixepoch() AND ${policyVersionsMatch}
      ON CONFLICT(source) DO NOTHING`).bind(apply[1],actor).run();
    return view(result.meta.changes ? '模板已应用。' : '确认已处理、已过期或设置已变化。', [templates]);
  }
  return view('入口已失效。', [home]);
}
