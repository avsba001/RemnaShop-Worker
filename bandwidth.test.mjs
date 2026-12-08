import test from 'node:test';
import assert from 'node:assert/strict';
import {bandwidth} from './bandwidth.mjs';
import {menuAction} from './menus.mjs';
const env={ADMIN_ID:'1',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'mock'};
const view=(text,rows)=>({text,rows});
const when=new Date('2026-12-08T15:00:00Z');
test('bandwidth uses UTC range, ranks nodes and shows real zero',async()=>{
 const calls=[];
 const result=await bandwidth(env,view,async (url,opts)=>{
  calls.push(url.pathname+url.search);
  assert.equal(url.origin,env.PANEL_URL);assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
  assert.equal(opts.headers.Authorization,'Bearer mock');
  return Response.json({response:url.pathname.includes('/nodes')?
   {topNodes:Array.from({length:7},(_,i)=>({name:`node-${i}`,total:i*1024**3}))}:
   {hourlyRequestStats:[{dateTime:'2026-12-08T14:00:00Z',requestCount:0},{dateTime:'2026-12-08T13:00:00Z',requestCount:30}]}});
 },when);
 assert.deepEqual(calls,['/api/bandwidth-stats/nodes?start=2026-12-01&end=2026-12-08','/api/subscription-request-history/stats']);
 assert.match(result.text,/node-6：6\.00 GiB\nnode-5/);assert.doesNotMatch(result.text,/node-1/);
 assert.match(result.text,/最新小时记录：0 次/);
});
test('bandwidth keeps partial data and requires administrator access',async()=>{
 const result=await bandwidth(env,view,async url=>url.pathname.includes('/nodes')?
  new Response(null,{status:503}):Response.json({response:{hourlyRequestStats:[]}}),when);
 assert.match(result.text,/节点流量 TOP 5\n暂不可用/);assert.match(result.text,/最新小时记录：暂无数据/);
 const blocked=await menuAction({env,user:2,buyer:'2',m:{message_id:1},cb:{data:'adm:bandwidth',id:'q'},reply:x=>x});
 assert.equal(blocked.method,'answerCallbackQuery');
 const configured=await menuAction({env:{ADMIN_ID:'1'},user:1,buyer:'1',m:{message_id:1},cb:{data:'adm:bandwidth',id:'q'},reply:x=>x});
 assert.match(configured.text,/请先配置/);
});
