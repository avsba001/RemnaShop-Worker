const paths={summary:'/api/system/stats',nodes:'/api/system/stats/nodes',http:'/api/system/stats/http'};
const btn=(text,callback_data)=>({text,callback_data});
const count=n=>{if(!Number.isSafeInteger(n)||n<0)throw Error('invalid count');return n};
const safe=s=>{if(typeof s!=='string')throw Error('invalid text');return s.replace(/[\s\p{Cc}\p{Cf}]+/gu,' ').trim().slice(0,110)};
const gib=n=>{if(typeof n==='string'&&!/^\d{1,30}$/.test(n))throw Error('invalid bytes');const bytes=Number(n);if(!Number.isFinite(bytes)||bytes<0||n==null)throw Error('invalid bytes');return `${(bytes/1024**3).toFixed(2)} GiB`};
const lines=(records,fmt)=>{if(!Array.isArray(records))throw Error('invalid rows');return records.slice(0,12).map(fmt).join('\n')||'暂无数据。'};
const format={
 summary:p=>`数据统计\n用户总数：${count(p.users.totalUsers)}\n在线用户：${count(p.onlineStats.onlineNow)}\n在线节点：${count(p.nodes.totalOnline)}\n累计流量：${gib(p.nodes.totalBytesLifetime)}\nCPU 核数：${count(p.cpu.cores)}\n内存：${gib(p.memory.used)} / ${gib(p.memory.total)}`,
 nodes:p=>`节点指标（近七天，最多显示 12 条）\n${lines(p.lastSevenDays,n=>`${safe(n.date)} · ${safe(n.nodeName)} · ${gib(n.totalBytes)}`)}`,
 http:p=>`HTTP 统计 · 总计 ${count(p.total)} 次（最多显示 12 条）\n${lines(p.routes,r=>`${safe(r.method)} ${safe(r.route.split(/[?#]/,1)[0])}：${count(r.count)}`)}`,
};
export async function dashboard(env,tab,view,request=fetch){
 const rows=[[btn('总览','adm:d:summary'),btn('节点指标','adm:d:nodes'),btn('HTTP 统计','adm:d:http')],[btn('刷新',`adm:d:${tab}`),btn('返回主菜单','home')]];
 if(!Object.hasOwn(paths,tab))return view('此统计入口已失效。',[[btn('返回主菜单','home')]]);
 if(!env.PANEL_URL||!env.PANEL_TOKEN)return view('请先配置面板地址和 Token。',rows);
 try{
  const origin=new URL(env.PANEL_URL);
  if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error('invalid origin');
  const r=await request(new URL(paths[tab],origin),{method:'GET',headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(7000)});
  if(!r.ok)throw Error('request failed');
  return view(format[tab]((await r.json()).response),rows);
 }catch{return view('数据统计暂不可用，请检查面板连接和权限。',rows);}
}
