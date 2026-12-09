const btn=(text,callback_data)=>({text,callback_data});
const back=[btn('返回主菜单','home')];
export const lookupPrompt='查找面板用户：请回复 id:123、username:alice、short:短UUID 或 tg:123456789。纯数字按面板 ID 查询。';
const clean=s=>String(s??'').replace(/\s+/g,' ').slice(0,80);
function identity(input){
 const m=/^(?:(id|username|short):)?([^\s:]{1,128})$/.exec(input.trim());
 if(!m)return null;
 const [,kind='id',value]=m;
 if(kind==='id')return /^[1-9]\d*$/.test(value)&&Number.isSafeInteger(Number(value))?{id:Number(value)}:null;
 return {[kind==='short'?'shortUuid':'username']:value};
}
export async function userPanel(env,action,view,request=fetch){
 if(action==='adm:pu')return view('面板用户检索',[[btn('输入查询条件','adm:pu:ask'),btn('用户标签','adm:pu:tags')],back]);
 const rows=typeof action==='object'||action==='adm:pu:tags'?[[btn('返回用户检索','adm:pu')],back]:[back];
 const query=typeof action==='object'?identity(action.term):null;
 if(typeof action==='object'&&!query)return view('查询格式不正确。',[[btn('重新输入','adm:pu:ask')],...rows]);
 if(!env.PANEL_URL||!env.PANEL_TOKEN)return view('请先配置面板地址和 Token。',rows);
 try{
  const origin=new URL(env.PANEL_URL);
  if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error('invalid panel origin');
  const page=typeof action==='string'&&action.startsWith('adm:ul:')?Number(action.slice(7)):0;
  const tags=action==='adm:pu:tags';
  const path=query?'/api/users/resolve':tags?'/api/users/tags':`/api/users?start=${page*10}&size=10`;
  const headers={Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'};
  if(query)headers['Content-Type']='application/json';
  const r=await request(new URL(path,origin),{method:query?'POST':'GET',headers,body:query?JSON.stringify(query):undefined,redirect:'error',signal:AbortSignal.timeout(7000)});
  if(query&&r.status===404)return view('未找到匹配的用户。',rows);
  if(!r.ok)throw Error('request failed');
  const {response:p}=await r.json();
  if(query){
   if(!Number.isSafeInteger(p?.id)||p.id<1||typeof p.username!=='string'||typeof p.shortUuid!=='string')throw Error('invalid user');
   return view(`面板用户\nID：${p.id}\n用户名：${clean(p.username)}\n短 UUID：${clean(p.shortUuid)}`,rows);
  }
  if(tags){if(!Array.isArray(p?.tags)||!p.tags.every(x=>typeof x==='string'))throw Error('invalid tags');return view('面板用户标签\n'+(p.tags.slice(0,30).map(clean).join('\n')||'暂无标签'),rows);}
  if(!Array.isArray(p?.users)||!Number.isSafeInteger(p.total)||p.total<0)throw Error('invalid users');
  const lines=p.users.slice(0,10).map(u=>{
   if(!Number.isSafeInteger(u.id)||u.id<1||typeof u.username!=='string'||typeof u.status!=='string')throw Error('invalid user');
   return `#${u.id} ${clean(u.username)} · ${clean(u.status)}`;
  });
  const nav=[];if(page>0)nav.push(btn('上一页',`adm:ul:${page-1}`));if((page+1)*10<p.total&&page<999999)nav.push(btn('下一页',`adm:ul:${page+1}`));
  return view(`用户列表 · 第 ${page+1} 页 · 共 ${p.total} 人\n${lines.join('\n')||'暂无用户'}`,[...(nav.length?[nav]:[]),[btn('检索用户','adm:pu')],back]);
 }catch{return view('暂时无法查询面板，请检查连接和权限。',rows);}
}
