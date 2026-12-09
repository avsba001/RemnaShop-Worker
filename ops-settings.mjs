const button=(text,callback_data)=>({text,callback_data});
const home=[button('返回主菜单','home')];
const fields={
 notify:{title:'提醒设置',unit:'天',initial:3,max:365,example:'3'},
 cleanup:{title:'清理设置',unit:'天',initial:7,max:3650,example:'7'},
 interval:{title:'检测周期',unit:'小时',initial:60,max:10080,example:'0.5'},
 threshold:{title:'异常 IP 阈值',unit:'个',initial:50,max:1000000,example:'50'},
};
const prompt=(key)=>`${fields[key].title}：请回复新数值（例如 ${fields[key].example}）。`;
const display=(key,value)=>key==='interval'?String(Number((value/60).toFixed(4))):String(value);
export async function settings(db){
 const values=Object.fromEntries(Object.entries(fields).map(([k,f])=>[k,f.initial]));
 const {results}=await db.prepare(`SELECT setting,value FROM setting_edits WHERE rowid IN
   (SELECT max(rowid) FROM setting_edits GROUP BY setting)`).all();
 for(const r of results)values[r.setting]=r.value;
 return values;
}
export async function settingsView(db,data,view,ask,remindersActive=false,cleanupActive=false){
 const key=data.slice('adm:o:'.length);
 const values=await settings(db);
 const note=key==='notify' && remindersActive ? '自动到期提醒已启用。' : key==='cleanup' ? (cleanupActive?'自动清理已启用，仅处理本店已绑定订阅。':'自动清理未启用。') : '后台任务尚未启用，修改仅保存参数。';
 if(key==='anomaly')return view(`异常检测设置\n检测周期：${display('interval',values.interval)} 小时\nIP 阈值：${values.threshold} 个\n${note}`,[[button('设置周期','adm:o:set:interval'),button('设置阈值','adm:o:set:threshold')],home]);
 if(key.startsWith('set:')&&Object.hasOwn(fields,key.slice(4)))return ask(prompt(key.slice(4)));
 if(key==='notify'||key==='cleanup')return view(`${fields[key].title}\n当前：${values[key]} 天\n${note}`,[[button('修改天数',`adm:o:set:${key}`)],...(key==="cleanup"?[[button("检查指定用户","adm:clean:ask")]]:[]),home]);
 return view('此设置入口已失效。',[home]);
}
export function settingReply(m){
 if(!m.reply_to_message?.from?.is_bot)return undefined;
 return Object.keys(fields).find(key=>prompt(key)===m.reply_to_message.text);
}
export async function updateSetting(db,key,actor,m,send){
 const text=typeof m.text==='string'?m.text.trim():'';
 const f=fields[key];
 const rows=[[button('返回设置',`adm:o:${key==='interval'||key==='threshold'?'anomaly':key}`)]];
 let value;
 if(key==='interval'){
  if(/^\d{1,3}(?:\.\d{1,2})?$/.test(text)){
   const mins=Number(text)*60;
   if(Math.abs(mins-Math.round(mins))<1e-8)value=Math.round(mins);
  }
 }else if(/^\d{1,7}$/.test(text))value=Number(text);
 if(!Number.isSafeInteger(value)||value<1||value>f.max||!Number.isSafeInteger(m.message_id)||m.message_id<1)
   return send('数值无效，设置未修改。检测周期须能换算为整分钟。',rows);
 const r=await db.prepare(`INSERT INTO setting_edits(actor,message_id,setting,value)
   SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM setting_edits WHERE actor=? AND setting=? AND message_id>=?)
   ON CONFLICT(actor,message_id) DO NOTHING`).bind(actor,m.message_id,key,value,actor,key,m.message_id).run();
 return send(r.meta.changes===1?`已保存：${display(key,value)} ${f.unit}。`:'该消息已经处理或比当前设置旧，未修改。',rows);
}
