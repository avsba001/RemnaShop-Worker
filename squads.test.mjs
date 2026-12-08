import test from 'node:test';
import assert from 'node:assert/strict';
import {squadView} from './squads.mjs';
import {menuAction} from './menus.mjs';
const id='11111111-1111-4111-8111-111111111111';
const env={ADMIN_ID:'1',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'mock'};
const view=(text,rows)=>({text,rows});
const path='/api/internal-squads';
test('squad list, detail and node paging use contract routes',async()=>{
 const mock=(path,payload)=>async (url,req)=>{
  assert.equal(url.href,env.PANEL_URL+path);assert.equal(req.method,'GET');assert.equal(req.redirect,'error');assert.equal(req.headers.Authorization,'Bearer mock');
  return Response.json({response:payload});
 };
 const record={uuid:id,name:'North',info:{membersCount:7,inboundsCount:2},inbounds:[{rawInbound:'omit-me'}]};
 const first=await squadView(env,'adm:s:0',view,mock(path,{total:9,internalSquads:Array(9).fill(record)}));
 assert.equal(first.rows[0][0].text,'North');assert.ok(first.rows.flat().some(b=>b.callback_data==='adm:s:1'));
 const detail=await squadView(env,first.rows[0][0].callback_data,view,mock(`${path}/${id}`,record));
 assert.match(detail.text,/North/);assert.match(detail.text,/7/);assert.doesNotMatch(detail.text,/omit-me/);
 const nodes=await squadView(env,detail.rows[0][0].callback_data,view,mock(`${path}/${id}/accessible-nodes`,{squadUuid:id,accessibleNodes:[{nodeName:'node-a',countryCode:'JP',address:'omit-me'}]}));
 assert.match(nodes.text,/node-a.*JP/);assert.doesNotMatch(nodes.text,/omit-me/);
});
test('squad actions require admin and reject malformed UUIDs before fetch',async()=>{
 for(const data of ['adm:s:0',`adm:s:0:${id}`,`adm:s:0:${id}:0`]){
  assert.equal((await menuAction({env,buyer:'2',user:2,cb:{data,id:'q'},m:{message_id:1},reply:x=>x})).method,'answerCallbackQuery');
 }
 const result=await squadView(env,'adm:s:0:../users',view,()=>assert.fail('unexpected fetch'));
 assert.deepEqual(result.rows.flat().map(b=>b.callback_data),['home']);
 const missing=await squadView(env,`adm:s:0:${id}`,view,async()=>new Response(null,{status:404}));
 assert.deepEqual(missing.rows.flat().map(b=>b.callback_data),['adm:s:0']);
});
