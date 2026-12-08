const buttons=[[{text:'刷新',callback_data:'adm:bandwidth'},{text:'返回主菜单',callback_data:'home'}]];
const nonnegative=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const unavailable='暂不可用';
export async function bandwidth(env,view,request=fetch,now=new Date()){
 if(!env.PANEL_URL||!env.PANEL_TOKEN)return view('请先配置面板地址和 Token。',buttons);
 let origin;
 try{
  origin=new URL(env.PANEL_URL);
  if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error();
 }catch{return view('面板地址无效。',buttons)}
 const date=d=>d.toISOString().slice(0,10);
 const start=date(new Date(now.getTime()-7*86400000)),end=date(now);
 const get=async path=>{
  const r=await request(new URL(path,origin),{method:'GET',headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(7000)});
  if(!r.ok)throw Error('panel request failed');
  return (await r.json()).response;
 };
 const readNodes=async()=>{
  const {topNodes}=await get(`/api/bandwidth-stats/nodes?${new URLSearchParams({start,end})}`);
  if(!Array.isArray(topNodes)||!topNodes.every(n=>typeof n?.name==='string'&&nonnegative(n.total)))throw Error('invalid nodes');
  return topNodes.slice().sort((a,b)=>b.total-a.total).slice(0,5).map(n=>`${n.name.replace(/[\s\p{Cc}\p{Cf}]+/gu,' ').slice(0,60)}：${(n.total/1024**3).toFixed(2)} GiB`).join('\n')||'暂无数据';
 };
 const readRequests=async()=>{
  const {hourlyRequestStats:stats}=await get('/api/subscription-request-history/stats');
  if(!Array.isArray(stats))throw Error('invalid hourly stats');
  let last=null,t=-Infinity;
  for(const row of stats){const ts=Date.parse(row?.dateTime);if(!Number.isFinite(ts)||!Number.isSafeInteger(row.requestCount)||row.requestCount<0)throw Error('invalid hourly record');if(ts>t){t=ts;last=row;}}
  return last?`${last.requestCount} 次（${new Date(t).toISOString().slice(0,16).replace('T',' ')} UTC）`:'暂无数据';
 };
 const [nodes,requests]=await Promise.all([readNodes().catch(()=>unavailable),readRequests().catch(()=>unavailable)]);
 return view(`带宽看板 · ${start} 至 ${end}（UTC）\n\n节点流量 TOP 5\n${nodes}\n\n最新小时记录：${requests}`,buttons);
}
