const btn=(text,callback_data)=>({text,callback_data});
const statsPath='/api/hwid/devices/stats';
const topPath='/api/hwid/devices/top-users?start=0&size=10';
const number=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
export async function hwidView(env,top,view,request=fetch){
 const back=[[btn('返回',top?'adm:hwid':'home')]];
 if(!env.PANEL_URL||!env.PANEL_TOKEN)return view('请先配置 PANEL_URL 和 PANEL_TOKEN。',back);
 try{
  const origin=new URL(env.PANEL_URL);
  if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error('invalid panel origin');
  const response=await request(new URL(top?topPath:statsPath,origin),{method:'GET',headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(7000)});
  if(!response.ok)throw Error('panel request failed');
  const {response:data}=await response.json();
  if(top){
   if(!Array.isArray(data?.users)||!number(data.total))throw Error('invalid roster');
   const lines=data.users.slice(0,10).map(({id,username,devicesCount},i)=>{
    if(!Number.isSafeInteger(id)||id<1||typeof username!=='string'||!Number.isSafeInteger(devicesCount)||devicesCount<0)throw Error('invalid row');
    return `${i+1}. ${username.replace(/\s+/g,' ').slice(0,48)} (#${id})：${devicesCount} 台`;
   });
   return view(`HWID 用户排行\n${lines.join('\n')||'暂无数据。'}`,back);
  }
  const {totalHwidDevices,totalUniqueDevices,averageHwidDevicesPerUser}=data?.stats??{};
  if(![totalHwidDevices,totalUniqueDevices,averageHwidDevicesPerUser].every(number))throw Error('invalid stats');
  return view(`HWID 统计\n总设备：${totalHwidDevices}\n唯一设备：${totalUniqueDevices}\n人均设备：${averageHwidDevicesPerUser}`,[[btn('用户排行','adm:hwid:top')],...back]);
 }catch{return view('HWID 数据暂不可用，请检查面板配置和权限。',[[btn('重试',top?'adm:hwid:top':'adm:hwid')],...back]);}
}
