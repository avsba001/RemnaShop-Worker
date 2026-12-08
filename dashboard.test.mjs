import test from 'node:test';
import assert from 'node:assert/strict';
import {dashboard} from './dashboard.mjs';
import {menuAction} from './menus.mjs';
const env={ADMIN_ID:'1',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'mock'};
const view=(text,rows)=>({text,rows});
test('dashboard uses documented routes and bounds output',async()=>{
 const run=(tab,path,response)=>dashboard(env,tab,view,async (url,opts)=>{
  assert.equal(url.href,env.PANEL_URL+'/api/system/stats'+path);
  assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer mock');
  return Response.json({response});
 });
 const summary=await run('summary','',{users:{totalUsers:27},onlineStats:{onlineNow:2},nodes:{totalOnline:3,totalBytesLifetime:'1073741824'},cpu:{cores:4},memory:{used:0,total:1073741824}});
 assert.match(summary.text,/27/);assert.match(summary.text,/1\.00 GiB/);
 const nodes=await run('nodes','/nodes',{lastSevenDays:Array.from({length:30},(_,i)=>({nodeName:`n${i}`,date:'2026-12-08',totalBytes:'0'}))});
 assert.match(nodes.text,/n11/);assert.doesNotMatch(nodes.text,/n12/);
 const http=await run('http','/http',{total:2,routes:[{method:'GET',route:'/api/users?token=hidden',count:2}]});
 assert.match(http.text,/GET \/api\/users/);assert.doesNotMatch(http.text,/hidden/);
});
test('dashboard fails closed on permissions and malformed data',async()=>{
 for(const tab of ['summary','nodes','http']){
  const result=await menuAction({env,buyer:'2',user:2,cb:{data:`adm:d:${tab}`,id:'q'},m:{message_id:1},reply:x=>x});
  assert.equal(result.method,'answerCallbackQuery');
  const fail=await dashboard(env,tab,view,async()=>Response.json({response:{}}));assert.match(fail.text,/不可用/);assert.ok(fail.rows.flat().some(b=>b.callback_data===`adm:d:${tab}`));
 }
 const result=await menuAction({env:{ADMIN_ID:'1'},buyer:'1',user:1,cb:{data:'adm:d:summary',id:'q'},m:{message_id:1},reply:x=>x});
 assert.match(result.text,/先配置/);
});
