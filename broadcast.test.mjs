import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {init} from './init.mjs';
import {localHarness} from './sqlite-harness.mjs';
import {broadcastView,draftBroadcast,riskAudit} from './broadcast.mjs';
import {menuAction} from './menus.mjs';

const env={ADMIN_ID:'1',TG_BROADCAST_ENABLED:'1',TG_BOT_TOKEN:'123:mock'};
const view=(text,rows)=>({text,rows});
const button=r=>r.rows[0][0].callback_data;

test('broadcast freezes recipients and sends once per recipient after confirmation',async()=>{
 const h=localHarness(),db=h.getD1Database(),sent=[];
 const open=(action,e=env)=>broadcastView(e,db,'1',action,view,undefined,async (url,opts)=>{
  assert.equal(url,'https://api.telegram.org/bot123:mock/copyMessage');
  assert.equal(opts.redirect,'error');
  const body=JSON.parse(opts.body);sent.push(body.chat_id);
  assert.equal(body.from_chat_id,1);assert.equal(body.message_id,12);
  if(body.chat_id===2)throw Error('timeout');
  return Response.json({ok:true});
 });
 try{
  const migrations=Array.from({length:11},(_,i)=>readFileSync(new URL(`${String(i+1).padStart(4,'0')}.sql`,import.meta.url),'utf8'));
  await init(db,migrations.slice(0,10));await init(db,migrations);
  db.prepare("INSERT INTO plans VALUES ('p',-1,100,30)").run();
  const order=(id,buyer)=>db.prepare("INSERT INTO orders(id,buyer,plan,cents,days) VALUES (?,?,'p',100,30)").bind(id,buyer).run();
  order('a','2');order('b','2');order('c','9007199254740991');order('d','1');
  const draft=await draftBroadcast(env,db,'1',{message_id:12,document:{file_name:'file'}},view);
  const confirm=button(draft);
  await open(confirm,{...env,TG_BROADCAST_ENABLED:'0'});
  assert.equal(db.prepare('SELECT confirmed FROM broadcasts').first().confirmed,0);
  order('late','3');
  const replay=await draftBroadcast(env,db,'1',{message_id:12,text:'different'},view);assert.equal(button(replay),confirm);
  const step=button(await open(confirm));
  await Promise.all([open(step),open(step)]);assert.deepEqual(sent,[2]);
  const [job]=((await db.prepare('SELECT id FROM broadcasts').all()).results);
  const next=button(await open(`adm:cast:view:${job.id}`));assert.equal(Buffer.byteLength(next),64);
  await open(next);await open(step);assert.deepEqual(sent,[2,9007199254740991]);
  assert.match((await open(`adm:cast:view:${job.id}`)).text,/已发送 1.*待核对 1/);
  assert.match((await riskAudit(db,0,view)).text,/暂无记录/);
  db.prepare("INSERT INTO risk_events(panel_user,score,level,action) VALUES (7,100,'medium','observed')").run();
  assert.match((await riskAudit(db,0,view)).text,/#7.*100.*observed/);
  for(const data of [step,'adm:ra:0']){
   const r=await menuAction({env,db,buyer:'2',user:2,cb:{id:'q',data},m:{message_id:1},reply:x=>x});
   assert.equal(r.method,'answerCallbackQuery');
  }
 }finally{h.dispose()}
});
