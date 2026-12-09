import {bindingView} from './bindings.mjs';
import {profilePrompt,savePurchaseProfile,purchaseSubscription} from './purchase.mjs';
import {cleanup,cleanupReply,cleanupPrompt,autoCleanupEnabled} from './cleanup.mjs';
import {remindersEnabled} from './reminders.mjs';
import {broadcastView,draftBroadcast,isBroadcastReply,riskAudit} from './broadcast.mjs';
import {bulkView,bulkReply,prepareBulk} from './bulk.mjs';
import {riskView,riskReply,riskInput} from './risk-config.mjs';
import {operationsView,paymentSettings} from './admin-ops.mjs';
import {geoCheck} from './geocheck.mjs';
import {auditView} from './audit.mjs';
import {hwidView} from './hwid.mjs';
import {userPanel,lookupPrompt} from './panel-users.mjs';
import {squadView} from './squads.mjs';
import {settingReply,settingsView,updateSetting} from './ops-settings.mjs';
import {dashboard} from './dashboard.mjs';
import {bandwidth} from './bandwidth.mjs';
import {configView} from './admin-config.mjs';
import {subscriptionEdit} from './subscription-edit.mjs';
const btn=(text,callback_data)=>({text,callback_data});
const home=[btn('🔙 返回主菜单','home')];
const prompt={new:'新增套餐：回复 名称 | 价格（元） | 天数 | 库存。例如：月卡 | 1.00 | 30 | 1',stock:'修改库存：回复 套餐名称 | 新剩余数量。-1 表示不限量。'};
export async function menuAction({env,cb,m,user,buyer,db,reply,send}){
 const data=cb?.data,admin=buyer===String(env.ADMIN_ID??'');
 const view=(title,rows)=>cb?reply({method:'editMessageText',chat_id:user,message_id:m.message_id,text:title,reply_markup:{inline_keyboard:rows}}):send(user,title,rows);
 const back=[[btn('返回套餐管理','adm:list:0')]];
 if((!cb&&m.text==='/start')||data==='home'){
   if(admin){const {n}=await db.prepare("SELECT count(*) n FROM orders WHERE status='review'").first();return view(`👮 管理员控制台\n待核对订单：${n}`,[[btn('📦 套餐管理','adm:list:0')],[btn('用户列表','adm:ul:0'),btn('面板用户检索','adm:pu')],[btn('提醒设置','adm:o:notify'),btn('清理设置','adm:o:cleanup')],[btn('异常设置','adm:o:anomaly')],[btn('🧾 订单审计','adm:a:all:0')],[btn('用户分组','adm:s:0'),btn('HWID 统计','adm:hwid')],[btn('数据统计','adm:d:summary'),btn('带宽看板','adm:bandwidth')],[btn('订阅设置','adm:cfg:sub'),btn('面板配置','adm:cfg')],[btn('Node GeoCheck','adm:geo:0')],[btn('操作时间线','adm:ops:0'),btn('收款设置','adm:pay')],[btn('风控策略','adm:risk'),btn('模板中心','adm:tpl')],[btn('批量操作','adm:bulk'),btn('批量任务','adm:jobs')],[btn('群发通知','adm:cast'),btn('风控回溯','adm:ra:0')],[btn('预览商店','shop')]]);}
   return view('欢迎使用自助服务！',[[btn('🛒 购买新订阅','shop')],[btn('我的订阅','subscription')],[btn('📄 我的订单','orders')]]);
 }
 if(data==='subscription')return bindingView(env,db,buyer,view);
 if(/^new-sub:[a-f0-9]{32}$/.test(data??''))return purchaseSubscription(env,buyer,data.slice(8),view);
 if(data==='orders'){
   const {results}=await db.prepare(`SELECT id,plan,o.cents,status,(SELECT state FROM manual_alipay WHERE order_id=o.id) AS proof,
     EXISTS(SELECT 1 FROM zpay_renewals WHERE quote_id=o.id AND merchant='manual-alipay') OR EXISTS(SELECT 1 FROM zpay_purchases WHERE quote_id=o.id AND merchant='manual-alipay') AS manual,
     CASE WHEN EXISTS(SELECT 1 FROM zpay_purchases WHERE quote_id=o.id AND panel_user IS NOT NULL) THEN 1 ELSE 0 END AS opened
     FROM orders o WHERE buyer=? ORDER BY rowid DESC LIMIT 10`).bind(buyer).all();
   const label={pending:'待付款或待交付',processing:'交付中',review:'待核对',delivered:'已交付'};
   return view('我的订单（最近十笔）\n'+(results.map(r=>`${r.plan} · ¥${(r.cents/100).toFixed(2)} · ${r.status==="pending"&&r.proof==="submitted"?"凭证待审核":r.status==="pending"&&r.proof==="rejected"?"凭证未通过":label[r.status]}\n${r.id}`).join('\n')||'暂无订单。'),[...results.filter(r=>r.opened&&r.status==='delivered').map(r=>[btn(`订阅链接 · ${r.id.slice(0,8)}`,`new-sub:${r.id}`)]),...results.filter(r=>r.manual&&r.status==="pending"&&(!r.proof||r.proof==="rejected")).map(r=>[btn(`付款凭证 · ${r.id.slice(0,8)}`,`manual:${r.id}`)]),home]);
 }
 if(data?.startsWith('adm:')){
   if(!admin)return reply({method:'answerCallbackQuery',callback_query_id:cb.id,text:'仅管理员可用。',show_alert:true});
   if(/^adm:ops:\d{1,5}$/.test(data))return operationsView(db,Number(data.slice(8)),view);
   if(data==='adm:pay')return paymentSettings(env,view);
   if(/^adm:(?:risk|tpl)(?::|$)/.test(data))return riskView(db,buyer,data,view,text=>reply({method:'sendMessage',chat_id:user,text,reply_markup:{force_reply:true}}));
   if(/^adm:(?:bulk|jobs|job)(?::|$)/.test(data))return bulkView(env,db,buyer,data,view,text=>reply({method:'sendMessage',chat_id:user,text,reply_markup:{force_reply:true}}));
   if(/^adm:cast(?::|$)/.test(data))return broadcastView(env,db,buyer,data,view,text=>reply({method:'sendMessage',chat_id:user,text,reply_markup:{force_reply:true}}));
   if(/^adm:ra:\d{1,5}$/.test(data))return riskAudit(db,Number(data.slice(7)),view);
   if(data.startsWith('adm:geo:'))return geoCheck(env,db,buyer,data,view);
   if(data.startsWith('adm:d:'))return dashboard(env,data.slice(6),view);
   if(data.startsWith('adm:sub:'))return subscriptionEdit(env,db,buyer,data,view);
   if(/^adm:cfg(?::(?:probe|sub))?$/.test(data))return configView(env,data,view);
   if(data==='adm:bandwidth')return bandwidth(env,view);
   if(data==='adm:clean:ask')return reply({method:'sendMessage',chat_id:user,text:cleanupPrompt,reply_markup:{force_reply:true}});
   if(data.startsWith('adm:clean:run:'))return cleanup(env,db,buyer,data,view);
   if(data.startsWith('adm:o:'))return settingsView(db,data,view,text=>reply({method:'sendMessage',chat_id:user,text,reply_markup:{force_reply:true}}),remindersEnabled(env),autoCleanupEnabled(env));
   if(data.startsWith('adm:s:'))return squadView(env,data,view);
   if(data==='adm:pu:ask')return reply({method:'sendMessage',chat_id:user,text:lookupPrompt,reply_markup:{force_reply:true}});
   if(/^(?:adm:ul:\d{1,6}|adm:pu(?::tags)?)$/.test(data))return userPanel(env,data,view);
   if(data.startsWith('adm:a:'))return auditView(db,data,view);
   if(data==='adm:hwid'||data==='adm:hwid:top')return hwidView(env,data==='adm:hwid:top',view);
   if(data==='adm:profile')return reply({method:'sendMessage',chat_id:user,text:profilePrompt,reply_markup:{force_reply:true}});
   if(/^adm:list:\d{1,6}$/.test(data)){
     const page=Number(data.split(':')[2]);const {results}=await db.prepare('SELECT * FROM plans ORDER BY id LIMIT 11 OFFSET ?').bind(page*10).all();
     const rows=[[btn('➕ 新增套餐','adm:new'),btn('设置剩余数量','adm:stock')],[btn('开通参数','adm:profile')]],nav=[];
     if(page)nav.push(btn('上一页',`adm:list:${page-1}`));if(results.length>10)nav.push(btn('下一页',`adm:list:${page+1}`));if(nav.length)rows.push(nav);
     return view('📦 套餐管理\n'+(results.slice(0,10).map(p=>`${p.id} · ¥${(p.cents/100).toFixed(2)} · ${p.days} 天 · 库存 ${p.stock===-1?'不限量':p.stock}`).join('\n')||'暂无套餐。'),[...rows,home]);
   }
   const kind=data.slice(4);if(Object.hasOwn(prompt,kind))return reply({method:'sendMessage',chat_id:user,text:prompt[kind],reply_markup:{force_reply:true}});
 }
 if(!cb&&m.reply_to_message?.from?.is_bot&&m.reply_to_message.text===lookupPrompt)
   return admin ? (/^tg:[1-9]\d{0,15}$/.test(m.text??'') ? bindingView(env,db,m.text.slice(3),view,fetch,true) : userPanel(env,{term:m.text??''},view)) : send(user,'仅管理员可用。');
 if(!cb&&m.reply_to_message?.from?.is_bot&&m.reply_to_message.text===profilePrompt)
   return admin?savePurchaseProfile(db,m.text??'',view):send(user,'仅管理员可用。');
 const riskKind=!cb&&riskReply(m);
 if(riskKind)return admin?riskInput(db,buyer,m,riskKind,view):send(user,'仅管理员可用。');
 const bulkKind=!cb&&bulkReply(m);
 if(bulkKind)return admin?prepareBulk(env,db,buyer,bulkKind,m,view):send(user,'仅管理员可用。');
 if(!cb&&isBroadcastReply(m))return admin?draftBroadcast(env,db,buyer,m,view):send(user,'仅管理员可用。');
 if(!cb&&cleanupReply(m))return admin?cleanup(env,db,buyer,m.text??'',view):send(user,'仅管理员可用。');
 const setting=!cb&&settingReply(m);
 if(setting)return admin?updateSetting(db,setting,buyer,m,(text,rows)=>send(user,text,rows)):send(user,'仅管理员可用。');
 const kind=!cb&&m.reply_to_message?.from?.is_bot&&Object.keys(prompt).find(k=>prompt[k]===m.reply_to_message.text);
 if(!kind)return null;if(!admin)return send(user,'仅管理员可用。');
 const parts=(m.text??'').split(/[|｜]/).map(s=>s.trim());const [name,price,days]=parts,stock=parts.at(-1);
 if(!name||name.length>40||/[\x00-\x1f]/.test(name)||!/^(-1|0|[1-9]\d{0,7})$/.test(stock)||(kind==='new'?(parts.length!==4||!/^(0|[1-9]\d{0,6})(\.\d{1,2})?$/.test(price)||Number(price)<=0||!/^[1-9]\d{0,3}$/.test(days)):parts.length!==2))return send(user,'格式或数值不正确，请重新回复提示。',back);
 try{await db.prepare('INSERT INTO plan_edits VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(`${buyer}:${m.message_id}`,kind,name,Number(stock),kind==='new'?Math.round(Number(price)*100):null,kind==='new'?Number(days):null).run();}
 catch(e){if(/duplicate plan|unknown plan/.test(String(e.message)+' '+String(e.cause?.message)))return send(user,kind==='new'?'已有同名套餐，未修改。':'找不到此套餐，未修改。',back);throw e;}
 return send(user,`已处理：${name}`,back);
}
