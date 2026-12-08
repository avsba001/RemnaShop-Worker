import test from 'node:test';
import assert from 'node:assert/strict';
import {hwidView} from './hwid.mjs';
import {menuAction} from './menus.mjs';
const env={ADMIN_ID:'1',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'test-only'};
const view=(text,rows)=>({text,rows});
test('HWID pages use the documented read-only routes and fields',async()=>{
 const request=(path,payload)=>async (url,options)=>{
  assert.equal(url.href,env.PANEL_URL+path);assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
  assert.equal(options.headers.Authorization,'Bearer test-only');return Response.json({response:payload});
 };
 const stats=await hwidView(env,false,view,request('/api/hwid/devices/stats',{stats:{totalHwidDevices:10,totalUniqueDevices:8,averageHwidDevicesPerUser:2.5}}));
 assert.match(stats.text,/人均设备：2.5/);assert.equal(stats.rows[0][0].callback_data,'adm:hwid:top');
 const top=await hwidView(env,true,view,request('/api/hwid/devices/top-users?start=0&size=10',{total:1,users:[{id:12,username:'alice',devicesCount:5}]}));
 assert.match(top.text,/alice \(#12\)：5/);
});
test('HWID configuration, upstream errors and authorization fail closed',async()=>{
 let called=0;
 const remote=async()=>{called++;return new Response('test-only', {status:401})};
 assert.match((await hwidView({},false,view,remote)).text,/先配置/);
 assert.match((await hwidView({...env,PANEL_URL:'http://panel.invalid'},false,view,remote)).text,/不可用/);assert.equal(called,0);
 const failure=await hwidView(env,false,view,remote);assert.match(failure.text,/不可用/);assert.doesNotMatch(failure.text,/test-only/);assert.equal(called,1);
 for(const data of ['adm:hwid','adm:hwid:top']){
  const blocked=await menuAction({env,cb:{id:'q',data},m:{message_id:1},user:2,buyer:'2',reply:x=>x});
  assert.equal(blocked.method,'answerCallbackQuery');
 }
 const result=await menuAction({env:{ADMIN_ID:'1'},cb:{id:'q',data:'adm:hwid'},m:{message_id:1},user:1,buyer:'1',reply:x=>x});
 assert.match(result.text,/先配置/);
});
