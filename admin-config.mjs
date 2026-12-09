import {subscriptionFlags as flags} from './subscription-edit.mjs';
const btn=(text,callback_data)=>({text,callback_data});
const home=[btn('返回主菜单','home')];

function httpFailure(status) {
 if(status>=300&&status<400)return `面板返回重定向（HTTP ${status}）。请检查面板域名、反代和 Cloudflare Access 登录保护。`;
 if(status===401)return '面板拒绝认证（HTTP 401）。请检查 Token 是否有效，且值中没有 Bearer 前缀。';
 if(status===403)return '请求被拒绝（HTTP 403）。请检查 API 权限、IP 白名单和反代安全规则。';
 if(status===404)return '接口找不到（HTTP 404）。请检查域名是否指向 Remnawave 面板，以及反代是否转发 /api 路径。';
 return `面板接口返回 HTTP ${status}。请检查面板和反向代理日志。`;
}
export async function configView(env,action,view,request=fetch){
 const live=action==='adm:cfg:probe',subscription=action==='adm:cfg:sub';
 const configured=Boolean(env.PANEL_URL&&env.PANEL_TOKEN);
 if(!live&&!subscription)return view(`面板配置\n地址：${env.PANEL_URL?'已设置':'未设置'}\nToken：${env.PANEL_TOKEN?'已设置':'未设置'}`,[[btn('测试面板连接','adm:cfg:probe')],home]);
 const rows=[[btn(subscription?'刷新':'重新检测',action)],subscription?home:[btn('返回面板配置','adm:cfg')]];
 if(!configured)return view('请在 Worker 配置 PANEL_URL 和 PANEL_TOKEN。',rows);
 let origin;
 try{
  origin=new URL(env.PANEL_URL);
  if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error('invalid origin');
 }catch{return view('面板地址格式错误。请填写 HTTPS 域名和必要端口，去掉 /api、后台路径和查询参数。',rows);}
 if(/\s/.test(env.PANEL_TOKEN))return view('Token 含空白字符。请只填写 API Token 本身，去掉 Bearer 前缀和多余空格。',rows);
 const path=subscription?'/api/subscription-settings':'/api/system/stats';
 const signal=AbortSignal.timeout(7000);
 let r;
 try{
  r=await request(new URL(path,origin),{method:'GET',headers:{Authorization:`Bearer ${env.PANEL_TOKEN}`,Accept:'application/json'},redirect:'manual',signal});
 }catch(error){
  return view(signal.aborted||error?.name==='TimeoutError'
   ? '连接面板超时。请检查面板公网连通性和反代响应。'
   : 'Worker 无法连接面板。请检查域名解析、HTTPS 证书、端口和访问限制。',rows);
 }
 if(!r.ok)return view(httpFailure(r.status),rows);
 let payload;
 try{payload=await r.json();}
 catch{return view(signal.aborted?'读取面板响应超时。':'面板返回的不是 JSON。请检查反代是否把 API 请求转到了网页或登录页。',rows);}
 try{
  const p=payload?.response;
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
 }catch{return view('已收到面板 JSON，但字段与预期接口不符。请检查 Remnawave 版本和反代路由。',rows);}
}
