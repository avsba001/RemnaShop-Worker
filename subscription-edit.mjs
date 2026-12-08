export const subscriptionFlags={serveJsonAtBaseSubscription:'根订阅地址输出 JSON',isShowCustomRemarks:'显示自定义备注',randomizeHosts:'随机排列节点'};
const back=[[{text:'返回订阅设置',callback_data:'adm:cfg:sub'}]];
const label=v=>v?'开启':'关闭';
const uuid=/^(?:[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

export async function subscriptionEdit(env,db,actor,action,view,request=fetch){
 const show=text=>view(text,back);
 if(actor!==String(env.ADMIN_ID??'')||!actor)return show('仅管理员可用。');
 if(env.PANEL_SUBSCRIPTION_WRITES!=='1')return show('订阅设置写入未启用。');
 const match=/^adm:sub:(set|confirm):([a-zA-Z0-9-]+)$/.exec(action);
 if(!match)return show('操作无效。');
 const [,kind,key]=match;
 let origin;
 try{origin=new URL(env.PANEL_URL);if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash||!env.PANEL_TOKEN)throw Error();}
 catch{return show('面板配置不可用。');}
 const call=async (method,body)=>{
  const headers={Accept:'application/json',Authorization:`Bearer ${env.PANEL_TOKEN}`};
  if(body)headers['Content-Type']='application/json';
  const r=await request(new URL('/api/subscription-settings',origin),{method,headers,body:body&&JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(7000)});
  if(!r.ok)throw Error('panel request failed');
  return (await r.json()).response;
 };
 const valid=(p,flag)=>uuid.test(p?.uuid??'')&&typeof p[flag]==='boolean'&&typeof p.updatedAt==='string'&&Number.isFinite(Date.parse(p.updatedAt));
 if(kind==='set'){
  if(!Object.hasOwn(subscriptionFlags,key))return show('设置项无效。');
  let current;
  try{current=await call('GET');if(!valid(current,key))throw Error();}catch{return show('无法读取当前设置。');}
  const id=crypto.randomUUID();
  await db.prepare('INSERT INTO subscription_changes(id,actor,origin,uuid,flag,before_value,version,expires) VALUES (?,?,?,?,?,?,?,unixepoch()+300)').bind(id,actor,origin.origin,current.uuid,key,Number(current[key]),current.updatedAt).run();
  return view(`确认修改全局订阅设置？\n${subscriptionFlags[key]}：${label(current[key])} → ${label(!current[key])}\n确认有效期：5 分钟。`,[[{text:'确认修改',callback_data:`adm:sub:confirm:${id}`}],...back]);
 }
 if(!uuid.test(key))return show('确认已失效。');
 const row=await db.prepare('SELECT * FROM subscription_changes WHERE id=? AND actor=?').bind(key,actor).first();
 if(!row||row.origin!==origin.origin||!Object.hasOwn(subscriptionFlags,row.flag))return show('确认已失效。');
 const claim=await db.prepare("UPDATE subscription_changes SET status='running' WHERE id=? AND actor=? AND origin=? AND status='pending' AND expires>unixepoch()").bind(key,actor,origin.origin).run();
 if(claim.meta.changes!==1)return show('此确认已处理、正在处理或已过期；不会重复提交。');
 const finish=async(status,text)=>{await db.prepare("UPDATE subscription_changes SET status=? WHERE id=? AND status='running'").bind(status,key).run();return show(text);};
 let current;
 try{current=await call('GET');if(!valid(current,row.flag))throw Error();}catch{return finish('stale','确认时读取失败，未发送修改。请重新发起。');}
 if(current.uuid!==row.uuid||current.updatedAt!==row.version||Number(current[row.flag])!==row.before_value)return finish('stale','设置已变化，未发送修改。请刷新后重新发起。');
 const target=!row.before_value;
 try{const p=await call('PATCH',{uuid:row.uuid,[row.flag]:target});if(p?.uuid!==row.uuid||p[row.flag]!==target)throw Error();}
 catch{return finish('review','修改结果待核对。请先刷新查询当前值，不会自动重试。');}
 return finish('applied',`已保存：${subscriptionFlags[row.flag]} ${label(target)}。`);
}
