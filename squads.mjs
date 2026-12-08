const uuid='(?:[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)';
const action=new RegExp(`^adm:s:(\\d{1,5})(?::(${uuid})(?::(\\d{1,5}))?)?$`,'i');
const idPattern=new RegExp(`^${uuid}$`,'i');
const btn=(text,callback_data)=>({text,callback_data});
const clean=s=>s.replace(/\s+/g,' ').trim().slice(0,55);
const count=n=>Number.isSafeInteger(n)&&n>=0;
export async function squadView(env,data,view,request=fetch){
 const m=action.exec(data),home=[[btn('返回主菜单','home')]];
 if(!m)return view('分组入口已失效。',home);
 const page=Number(m[1]),id=m[2],nodePage=m[3]===undefined?null:Number(m[3]);
 const base=`adm:s:${page}`,detail=`${base}:${id}`;
 const back=id?[[btn('返回分组列表',base)]]:home;
 if(!env.PANEL_URL||!env.PANEL_TOKEN)return view('请先配置面板地址和 Token。',back);
 const path='/api/internal-squads'+(id?`/${id}`:'')+(nodePage!==null?'/accessible-nodes':'');
 try{
  const origin=new URL(env.PANEL_URL);
  if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error('invalid origin');
  const r=await request(new URL(path,origin),{method:'GET',headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(7000)});
  if(r.status===404&&id)return view('此分组不存在或已删除。',back);
  if(!r.ok)throw Error('request failed');
  const {response:p}=await r.json();
  const same=v=>typeof v==='string'&&v.toLowerCase()===id.toLowerCase();
  const pager=(index,total,callback)=>{
   const nav=[];if(index)nav.push(btn('上一页',callback(index-1)));if((index+1)*8<total&&index<99999)nav.push(btn('下一页',callback(index+1)));return nav.length?[nav]:[];
  };
  if(nodePage!==null){
   if(!same(p?.squadUuid)||!Array.isArray(p.accessibleNodes))throw Error('invalid nodes');
   const lines=p.accessibleNodes.slice(nodePage*8,nodePage*8+8).map(n=>{
    if(typeof n?.nodeName!=='string'||typeof n.countryCode!=='string')throw Error('invalid node');
    return `${clean(n.nodeName)} · ${clean(n.countryCode)}`;
   });
   return view(`可访问节点 · 共 ${p.accessibleNodes.length} 个 · 第 ${nodePage+1} 页\n${lines.join('\n')||'本页暂无节点。'}`,[...pager(nodePage,p.accessibleNodes.length,n=>`${detail}:${n}`),[btn('返回分组详情',detail)],...back]);
  }
  if(id){
   if(!same(p?.uuid)||typeof p.name!=='string'||!count(p.info?.membersCount)||!count(p.info?.inboundsCount))throw Error('invalid squad');
   return view(`${clean(p.name)}\n成员：${p.info.membersCount}\n入站：${p.info.inboundsCount}`,[[btn('可访问节点',`${detail}:0`)],...back]);
  }
  if(!Array.isArray(p?.internalSquads)||!count(p.total))throw Error('invalid squads');
  const rows=p.internalSquads.slice(page*8,page*8+8).map(s=>{
   if(typeof s?.uuid!=='string'||!idPattern.test(s.uuid)||typeof s.name!=='string')throw Error('invalid squad');
   return [btn(clean(s.name)||s.uuid,`${base}:${s.uuid}`)];
  });
  return view(`用户分组 · 共 ${p.total} 组 · 第 ${page+1} 页${rows.length?'':'\n本页暂无分组。'}`,[...rows,...pager(page,p.internalSquads.length,n=>`adm:s:${n}`),...home]);
 }catch{return view('暂时无法查询分组，请检查面板连接和权限。',[[btn('重试',data)],...back]);}
}
