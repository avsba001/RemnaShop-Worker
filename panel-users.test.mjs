import test from 'node:test';
import assert from 'node:assert/strict';
import {userPanel,lookupPrompt} from './panel-users.mjs';
import {menuAction} from './menus.mjs';
const env={ADMIN_ID:'1',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'fake'};
const view=(text,rows)=>({text,rows});
test('panel users paginate, resolve one identity, and omit credentials',async()=>{
 const stub=(path,method,data,body)=>async (url,req)=>{
  assert.equal(url.href,env.PANEL_URL+path);assert.equal(req.method,method);assert.equal(req.redirect,'error');
  assert.equal(req.headers.Authorization,'Bearer fake');assert.equal(req.body,body);
  return Response.json({response:data});
 };
 const u={id:42,username:'alice',shortUuid:'short',status:'ACTIVE',subscriptionUrl:'sensitive',trojanPassword:'sensitive'};
 const list=await userPanel(env,'adm:ul:1',view,stub('/api/users?start=10&size=10','GET',{total:30,users:[u]}));
 assert.match(list.text,/#42 alice/);assert.doesNotMatch(list.text,/sensitive/);
 assert.deepEqual(list.rows[0].map(x=>x.callback_data),['adm:ul:0','adm:ul:2']);
 for(const [term,body] of [['42','{"id":42}'],['username:alice','{"username":"alice"}'],['short:short','{"shortUuid":"short"}']]){
  const result=await userPanel(env,{term},view,stub('/api/users/resolve','POST',u,body));assert.match(result.text,/ID.*42/);assert.doesNotMatch(result.text,/sensitive/);
 }
 const tags=await userPanel(env,'adm:pu:tags',view,stub('/api/users/tags','GET',{tags:['VIP']}));assert.match(tags.text,/VIP/);
 const missing=await userPanel(env,{term:'42'},view,async()=>new Response(null,{status:404}));assert.notEqual(missing.text,list.text);assert.match(missing.rows.flat().map(x=>x.callback_data).join(','),/adm:pu/);
 const invalid=await userPanel(env,{term:'tg:42'},view,()=>assert.fail('unexpected fetch'));assert.equal(invalid.rows[0][0].callback_data,'adm:pu:ask');
});
test('panel list, lookup prompt, tags and forced replies require admin',async()=>{
 const args={env,buyer:'2',user:2,m:{message_id:1},reply:x=>x,send:(...x)=>x};
 for(const data of ['adm:ul:0','adm:pu','adm:pu:ask','adm:pu:tags'])assert.equal((await menuAction({...args,cb:{id:'q',data}})).method,'answerCallbackQuery');
 const blocked=await menuAction({...args,m:{text:'42',reply_to_message:{from:{is_bot:true},text:lookupPrompt}}});assert.equal(blocked[0],2);
 assert.equal((await menuAction({...args,buyer:'1',user:1,cb:{id:'q',data:'adm:pu:ask'}})).text,lookupPrompt);
});
