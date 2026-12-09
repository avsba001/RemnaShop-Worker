import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {init} from './init.mjs';
import {localHarness} from './sqlite-harness.mjs';
import {geoCheck} from './geocheck.mjs';
import {menuAction} from './menus.mjs';

const node='0754d589-f006-4aac-8e00-127bcc529d22';
const env={ADMIN_ID:'1',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'mock'};
const view=(text,rows)=>({text,rows});

test('GeoCheck selects a node, sends one POST and queries the saved job',async()=>{
  const h=localHarness(),db=h.getD1Database();
  const paths=[];
  let timeout=false,completed=false;
  const request=async(url,opts)=>{
    const path=url.pathname;
    paths.push([opts.method,path]);
    assert.equal(url.origin,env.PANEL_URL);
    assert.equal(opts.redirect,'error');
    if(path==='/api/nodes')return Response.json({response:[{uuid:node,name:'测试节点'}]});
    if(opts.method==='POST'){
      assert.equal(path,`/api/connections/geocheck/${node}`);
      assert.equal(opts.body,'{}');
      if(timeout)throw Error('timeout');
      return Response.json({response:{jobId:'job/1'}},{status:201});
    }
    assert.equal(path,'/api/connections/geocheck/job%2F1');
    return Response.json({response:{isCompleted:completed,isFailed:false,result:completed?{nodeUuid:node,success:true}:null}});
  };
  const open=action=>geoCheck(env,db,'1',action,view,request);
  const button=result=>result.rows[0][0].callback_data;
  try{
    const ddl=Array.from({length:7},(_,i)=>readFileSync(new URL(`000${i+1}.sql`,import.meta.url),'utf8'));
    await init(db,ddl.slice(0,6));await init(db,ddl);
    const pick=button(await open('adm:geo:0'));
    const confirm=button(await open(pick));
    const [first]=await Promise.all([open(confirm),open(confirm)]);
    const result=button(first);
    assert.match((await open(result)).text,/尚未完成/);
    completed=true;
    assert.match((await open(result)).text,/检测已完成：成功/);
    assert.equal(paths.filter(([method])=>method==='POST').length,1);
    timeout=true;
    const second=button(await open(pick));
    assert.match((await open(second)).text,/待核对/);
    await open(second);
    assert.equal(paths.filter(([method])=>method==='POST').length,2);
    assert.equal(db.prepare("SELECT count(*) AS n FROM node_checks WHERE status='review'").first().n,1);
  }finally{h.dispose()}
});

test('GeoCheck refuses non-admin callbacks',async()=>{
  const blocked=await menuAction({env,buyer:'2',user:2,cb:{id:'q',data:'adm:geo:0'},m:{message_id:1},reply:x=>x});
  assert.equal(blocked.method,'answerCallbackQuery');
});