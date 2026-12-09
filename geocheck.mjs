const btn = (text, callback_data) => ({text, callback_data});
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const clean = text => text.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 160);
const base = '/api/connections/geocheck/';
const list = [btn('返回节点列表', 'adm:geo:0')];

export async function geoCheck(env, db, actor, action, view, request = fetch) {
  const home = [[btn('返回主菜单', 'home')]];
  if (!actor || actor !== String(env.ADMIN_ID ?? '')) return view('仅管理员可用。', home);
  if (!env.PANEL_URL || !env.PANEL_TOKEN) return view('请先配置面板连接。', home);
  const match = /^adm:geo:(?:(\d{1,5})|(pick|run|result):([\da-f-]{36}))$/i.exec(action);
  if (!match || (match[3] && !uuid.test(match[3]))) return view('检测入口已失效。', home);
  const [, pageText, kind, id] = match;
  let origin;
  try {
    origin = new URL(env.PANEL_URL);
    if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`) throw Error('invalid origin');
  } catch { return view('面板地址无效。', home); }

  const call = async (path, start = false) => {
    const headers = {Authorization: `Bearer ${env.PANEL_TOKEN}`, Accept: 'application/json'};
    if (start) headers['Content-Type'] = 'application/json';
    const r = await request(new URL(path, origin), {
      headers, method: start ? 'POST' : 'GET', body: start ? '{}' : undefined,
      redirect: 'error', signal: AbortSignal.timeout(7000),
    });
    if (r.status !== (start ? 201 : 200)) throw Error('panel request failed');
    return (await r.json()).response;
  };
  const show = (text, rows = []) => view(text, [...rows, list]);
  if (pageText !== undefined || kind === 'pick') {
    let nodes;
    try {
      nodes = await call('/api/nodes');
      if (!Array.isArray(nodes)) throw Error('invalid nodes');
    } catch { return show('节点列表暂不可用。'); }
    const eligible = nodes.filter(n => n && typeof n.name === 'string' && uuid.test(n.uuid));
    if (kind === 'pick') {
      const node = eligible.find(n => n.uuid === id);
      if (!node) return show('找不到此节点。');
      const ticket = crypto.randomUUID();
      await db.prepare(`INSERT INTO node_checks(id,actor,origin,node,expires,status)
        VALUES (?,?,?,?,unixepoch()+300,'pending')`).bind(ticket, actor, origin.origin, id).run();
      return show(`对 ${clean(node.name)} 发起 GeoCheck？`, [[btn('确认检测', `adm:geo:run:${ticket}`)]]);
    }
    const page = Number(pageText);
    const rows = eligible.slice(page * 8, page * 8 + 8).map(n => [btn(clean(n.name).slice(0, 64) || n.uuid, `adm:geo:pick:${n.uuid}`)]);
    const nav = [];
    if (page) nav.push(btn('上一页', `adm:geo:${page - 1}`));
    if ((page + 1) * 8 < eligible.length && page < 99999) nav.push(btn('下一页', `adm:geo:${page + 1}`));
    if (nav.length) rows.push(nav);
    return view(`Node GeoCheck · 第 ${page + 1} 页${rows.length ? '' : '\n暂无节点。'}`, [...rows, ...home]);
  }

  const row = await db.prepare('SELECT * FROM node_checks WHERE id=? AND actor=? AND origin=?').bind(id, actor, origin.origin).first();
  if (!row || !uuid.test(row.node)) return show('检测确认已失效。');
  const refresh = [[btn('查询结果', `adm:geo:result:${id}`)]];
  if (kind === 'run' && row.status === 'pending') {
    const claim = await db.prepare("UPDATE node_checks SET status='starting' WHERE id=? AND status='pending' AND expires>unixepoch()").bind(id).run();
    if (claim.meta.changes !== 1) return show('确认已过期或正在处理。', refresh);
    let job;
    try {
      job = (await call(base + row.node, true))?.jobId;
      if (typeof job !== 'string' || !job.trim() || job.length > 256 || /^\.{1,2}$/.test(job)) throw Error('invalid job id');
    } catch {
      await db.prepare("UPDATE node_checks SET status='review' WHERE id=?").bind(id).run();
      return show('检测请求结果待核对，系统不会重复发起。');
    }
    await db.prepare("UPDATE node_checks SET status='submitted',job=? WHERE id=?").bind(job, id).run();
    return show('检测已发起，请稍后查询结果。', refresh);
  }
  if (row.status === 'starting') return show('检测请求正在提交或结果待核对。', refresh);
  if (row.status !== 'submitted') return show('暂无可查询的检测结果。');
  if (kind === 'run') return show('检测已发起。', refresh);
  try {
    const result = await call(base + encodeURIComponent(row.job));
    if (typeof result?.isCompleted !== 'boolean' || typeof result.isFailed !== 'boolean') throw Error('invalid result');
    if (result.isFailed) return show('节点检测失败。', refresh);
    if (!result.isCompleted) return show('检测尚未完成。', refresh);
    if (result.result?.nodeUuid !== row.node || typeof result.result.success !== 'boolean') throw Error('invalid report');
    return show(`检测已完成：${result.result.success ? '成功' : '失败'}。`, refresh);
  } catch { return show('暂时无法查询检测结果。', refresh); }
}