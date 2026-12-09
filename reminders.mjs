import {settings} from './ops-settings.mjs';

const pageSize = 10;
const day = 86400000;
const validId = id => Number.isSafeInteger(id) && id > 0;
export function remindersEnabled(env) {
  return env.TG_REMINDERS_ENABLED === '1' && /^\d+:[\w-]+$/.test(env.TG_BOT_TOKEN ?? '') && Boolean(env.PANEL_URL && env.PANEL_TOKEN);
}

export async function runReminders(env, request = fetch, now = Date.now()) {
  if (!remindersEnabled(env)) return;
  const url = new URL(env.PANEL_URL);
  if (url.protocol !== 'https:' || url.href !== `${url.origin}/`) throw Error('invalid panel origin');
  const origin = url.origin;
  const db = env.DB;
  const lease = crypto.randomUUID();
  const sec = Math.floor(now / 1000);
  const cursor = await db.prepare(`INSERT INTO reminder_cursor(origin,lease,lease_until) VALUES (?,?,?)
    ON CONFLICT(origin) DO UPDATE SET lease=excluded.lease,lease_until=excluded.lease_until
    WHERE reminder_cursor.lease_until<=? RETURNING offset`).bind(origin,lease,sec+150,sec).first();
  if (!cursor) return;
  let next = cursor.offset;
  try {
    const {notify} = await settings(db);
    const page = await request(new URL(`/api/users?start=${cursor.offset}&size=${pageSize}`,origin), {
      method:'GET', headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'},
      redirect:'error', signal:AbortSignal.timeout(7000),
    });
    if (!page.ok) throw Error('panel user page unavailable');
    const {response} = await page.json();
    if (!Array.isArray(response?.users) || response.users.length>pageSize || !Number.isSafeInteger(response.total) || response.total<0) throw Error('invalid panel user page');
    for (const user of response.users) {
      const expiry = Date.parse(user?.expireAt);
      if (!validId(user?.id) || !validId(user.telegramId) || !['ACTIVE','LIMITED'].includes(user.status) || !Number.isFinite(expiry) || expiry<=now || expiry>now+notify*day) continue;
      const binding = await db.prepare('SELECT 1 AS present FROM subscription_bindings WHERE origin=? AND panel_user=? AND telegram_id=?')
        .bind(origin,user.id,user.telegramId).first();
      if (!binding) continue;
      const key = [origin,user.id,expiry,user.telegramId];
      const claim = await db.prepare(`INSERT INTO expiry_notices(origin,panel_user,expiry,recipient,attempted,status)
        VALUES (?,?,?,?,?,'sending') ON CONFLICT(origin,panel_user,expiry,recipient) DO UPDATE SET
        attempted=excluded.attempted,status='sending' WHERE expiry_notices.status='sent' AND expiry_notices.attempted<=?`)
        .bind(...key,sec,sec-20*3600).run();
      if (claim.meta.changes!==1) continue;
      let status = 'review';
      try {
        const result = await request(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
          method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(7000),
          body:JSON.stringify({chat_id:user.telegramId,text:`订阅 #${user.id} 将于 ${new Date(expiry).toISOString().slice(0,16).replace('T',' ')} UTC 到期。`}),
        });
        if (result.ok && (await result.json()).ok===true) status = 'sent';
      } catch { /* An ambiguous send is retained for review. */ }
      await db.prepare(`UPDATE expiry_notices SET status=? WHERE origin=? AND panel_user=? AND expiry=? AND recipient=? AND status='sending'`)
        .bind(status,...key).run();
    }
    await db.prepare("UPDATE expiry_notices SET status='review' WHERE origin=? AND status='sending' AND attempted<?").bind(origin,sec-150).run();
    if (response.users.length && cursor.offset+response.users.length<response.total) next += response.users.length;
    else next = 0;
  } finally {
    await db.prepare('UPDATE reminder_cursor SET offset=?,lease=NULL,lease_until=0 WHERE origin=? AND lease=?').bind(next,origin,lease).run();
  }
}
