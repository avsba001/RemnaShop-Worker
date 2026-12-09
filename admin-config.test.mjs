import test from 'node:test';
import assert from 'node:assert/strict';
import {configView} from './admin-config.mjs';
import {menuAction} from './menus.mjs';
const env={ADMIN_ID:'1',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'test-secret'};
const view=(text,rows)=>({text,rows});
test('panel configuration and read-only subscription settings hide credentials',async()=>{
 const mock=(path,response)=>async(url,opts)=>{
  assert.equal(url.href,env.PANEL_URL+path);assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');
  assert.equal(opts.headers.Authorization,'Bearer test-secret');return Response.json({response});
 };
 const info=await configView(env,'adm:cfg',view,()=>assert.fail('no request expected'));
 assert.match(info.text,/Token.*已设置/);assert.doesNotMatch(info.text,/test-secret|panel.invalid/);
 assert.match((await configView(env,'adm:cfg:probe',view,mock('/api/system/stats',{users:{totalUsers:0}}))).text,/连接成功/);
 const settings=await configView(env,'adm:cfg:sub',view,mock('/api/subscription-settings',{serveJsonAtBaseSubscription:true,isShowCustomRemarks:false,randomizeHosts:true,customResponseHeaders:{secret:'test-secret'}}));
 assert.match(settings.text,/输出 JSON：开启/);assert.match(settings.text,/备注：关闭/);assert.doesNotMatch(settings.text,/test-secret/);
 const error=await configView({...env,PANEL_URL:'http://panel.invalid'},'adm:cfg:probe',view,()=>assert.fail('no request expected'));
 assert.match(error.text,/地址格式错误/);
});
test('probe distinguishes failures and never exposes upstream content',async()=>{
 const probe=request=>configView(env,'adm:cfg:probe',view,request);
 for(const status of [302,401,403,404,502]){
  const result=await probe(async()=>new Response('private-body',{status,headers:{Location:'https://private-target.invalid/'}}));
  assert.match(result.text,new RegExp(`HTTP ${status}`));
  assert.doesNotMatch(result.text,/private-body|private-target|test-secret/);
 }
 assert.match((await probe(async()=>new Response('<html>private-body</html>'))).text,/不是 JSON/);
 assert.match((await probe(async()=>Response.json({message:'private-body'}))).text,/字段与预期接口不符/);
 assert.match((await probe(async()=>{throw new DOMException('private-body','TimeoutError')})).text,/超时/);
 assert.match((await probe(async()=>{throw new TypeError('private-body')})).text,/无法连接/);
 const prefixed=await configView({...env,PANEL_TOKEN:'Bearer test-secret'},'adm:cfg:probe',view,()=>assert.fail('invalid token sent'));
 assert.match(prefixed.text,/含空白字符/);
});
test('configuration callbacks require admin',async()=>{
 const args={env,buyer:'2',user:2,m:{message_id:1},reply:x=>x};
 for(const data of ['adm:cfg','adm:cfg:probe','adm:cfg:sub'])assert.equal((await menuAction({...args,cb:{id:'q',data}})).method,'answerCallbackQuery');
 const admin=await menuAction({...args,buyer:'1',user:1,cb:{id:'q',data:'adm:cfg'}});
 assert.match(admin.text,/面板配置/);
});
