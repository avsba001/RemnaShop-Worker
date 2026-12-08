import {subscriptionFlags as flags} from './subscription-edit.mjs';
const btn=(text,callback_data)=>({text,callback_data});
const home=[btn('返回主菜单','home')];
export async function configView(env,action,view,request=fetch){
 const live=action==='adm:cfg:probe',subscription=action==='adm:cfg:sub';
 const configured=Boolean(env.PANEL_URL&&env.PANEL_TOKEN);
 if(!live&&!subscription)return view(`面板配置\n地址：${env.PANEL_URL?'已设置':'未设置'}\nToken：${env.PANEL_TOKEN?'已设置':'未设置'}`,[[btn('测试面板连接','adm:cfg:probe')],home]);
 const rows=[[btn(subscription?'刷新':'重新检测',action)],subscription?home:[btn('返回面板配置','adm:cfg')]];
 if(!configured)return view('请在 Worker 配置 PANEL_URL 和 PANEL_TOKEN。',rows);
 try{
  const origin=new URL(env.PANEL_URL);
  if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error('invalid origin');
  const path=subscription?'/api/subscription-settings':'/api/system/stats';
  const r=await request(new URL(path,origin),{method:'GET',headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(7000)});
  if(!r.ok)throw Error('request failed');
  const {response:p}=await r.json();
  if(!subscription){
   if(!Number.isSafeInteger(p?.users?.totalUsers)||p.users.totalUsers<0)throw Error('invalid stats');
   return view('连接成功：面板统计接口返回有效数据。',rows);
  }
  const values=Object.entries(flags).map(([key,label])=>{
   if(typeof p?.[key]!=='boolean')throw Error('invalid settings');
   return `${label}：${p[key]?'开启':'关闭'}`;
  });
  const edits=env.PANEL_SUBSCRIPTION_WRITES==='1'?Object.entries(flags).map(([k,v])=>[btn(`修改：${v}`,`adm:sub:set:${k}`)]):[];
  return view(`订阅设置${edits.length?'':'（只读）'}\n${values.join('\n')}`,[...edits,...rows]);
 }catch{return view('面板请求失败，请检查地址、权限和接口版本。',rows);}
}
