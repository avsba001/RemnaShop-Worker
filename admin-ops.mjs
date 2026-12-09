const button = (text, callback_data) => ({text, callback_data});
const home = [button('返回主菜单', 'home')];
const events = {
  'plan:new': '新增套餐', 'plan:stock': '修改库存', 'settings:saved': '保存运维设置',
  'subscription:applied': '修改订阅设置', 'subscription:stale': '取消提交订阅设置',
  'subscription:review': '订阅设置待核对', 'node:submitted': '发起节点检测',
  'node:review': '节点检测待核对', 'risk:saved': '保存风控策略',
  'cleanup:done': '完成过期清理', 'cleanup:review': '过期清理待核对',
  'risk:template': '应用运营模板', 'risk:snapshot': '保存自定义模板',
};
const clean = value => value.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').slice(0, 80);

export async function operationsView(db, page, view) {
  const limit = 8;
  const {results} = await db.prepare(`SELECT source,event,subject,actor,at
    FROM operation_log ORDER BY id DESC LIMIT ? OFFSET ?`).bind(limit+1, page*limit).all();
  const lines = results.slice(0,limit).map(row => {
    const time = new Date(row.at*1000).toISOString().slice(0,19).replace('T',' ');
    return `${time} UTC · ${events[`${row.source}:${row.event}`] ?? '后台操作'}\n${clean(row.subject)} · 管理员 ${clean(row.actor)}`;
  });
  const nav = [];
  if(page>0) nav.push(button('上一页', `adm:ops:${page-1}`));
  if(results.length>limit && page<99999) nav.push(button('下一页', `adm:ops:${page+1}`));
  const rows = nav.length ? [nav,home] : [home];
  return view(`操作时间线 · 第 ${page+1} 页\n仅包含启用时间线后记录的操作。\n\n${lines.join('\n\n') || '本页暂无操作。'}`,rows);
}

import {purchaseConfig} from './purchase.mjs';
import {zpayRenewalConfig} from './payment.mjs';

export function paymentSettings(env,view) {
  const configured = Boolean(env.ZPAY_PID && env.ZPAY_KEY);
  return view([
    '收款设置',
    `ZPAY 回调配置：${configured?'已配置':'未配置'}`,
    `ZPAY 续费收款与交付：${zpayRenewalConfig(env)?'已开启':'未开启'}`,
    `ZPAY 新购收款与交付：${purchaseConfig(env)?'已开启':'未开启'}`,
    'USDT 收款：尚未接入。',
    '请在 Cloudflare 的变量和机密中管理支付凭据。',
  ].join('\n'), [[button('查看订单审计','adm:a:all:0')],[button('支付宝人工审核设置','adm:manual-settings'),button('待审核订单','adm:manual')],home]);
}