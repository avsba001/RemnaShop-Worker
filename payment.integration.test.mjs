import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {Miniflare} from 'miniflare';
import {init} from './init.mjs';
import {checkout} from './ledger.mjs';
import {processReceipts} from './payment.mjs';
import {renewalOptions,confirmRenewal,deliverRenewal} from './renewal.mjs';
import {purchaseOptions,purchaseConfig,confirmPurchase,deliverPurchase,purchaseSubscription} from './purchase.mjs';

const sqlite=process.env.LEDGER_SQLITE_ONLY==='1';
const migrations=Array.from({length:20},(_,i)=>readFileSync(new URL(`${String(i+1).padStart(4,'0')}.sql`,import.meta.url),'utf8'));
const sign=fields=>createHash('md5').update(Object.keys(fields).sort().map(key=>`${key}=${fields[key]}`).join('&')+'local-test').digest('hex');

test(`${sqlite?'SQLite adapter':'local workerd'}: ZPAY renewal checkout, callback and single delivery`,async()=>{
  const root=fileURLToPath(new URL('.',import.meta.url));
  const bindings={ZPAY_KEY:'local-test',ZPAY_PID:'111'};
  const mf=sqlite
    ? (await import('./sqlite-harness.mjs')).localHarness()
    : new Miniflare({modules:true,modulesRoot:root,scriptPath:root+'payment.mjs',compatibilityDate:'2025-07-01',
      compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],bindings,cf:false});
  try{
    const DB=await mf.getD1Database('DB');
    await init(DB,migrations.slice(0,16));
    await DB.prepare("INSERT INTO plans VALUES ('p',8,2300,30)").run();
    await DB.prepare("INSERT INTO subscription_bindings(origin,panel_user,telegram_id) VALUES ('https://panel.invalid',42,7)").run();
    await DB.prepare("INSERT INTO renewal_quotes(id,origin,panel_user,buyer,plan,cents,days) VALUES ('legacy','https://panel.invalid',42,'7','p',2300,30)").run();
    await checkout(DB,'legacy','7','p');
    await init(DB,migrations);
    const env={...bindings,DB,TG_WEBHOOK_SECRET:'test',PANEL_URL:'https://panel.invalid',PANEL_TOKEN:'panel-test',
      PAYMENT_PUBLIC_URL:'https://worker.invalid',ZPAY_RENEWALS_ENABLED:'1'};
    let owner=7, writes=0, extend=async()=>{};
    const panel=async(url,options)=>{
      assert.equal(url.origin,env.PANEL_URL);
      assert.equal(options.redirect,'error');
      assert.equal(options.headers.Authorization,'Bearer panel-test');
      if(options.method==='GET'){
        assert.equal(url.pathname,'/api/users/stream');
        assert.equal(url.searchParams.get('telegramId'),'7');
        return Response.json({response:{users:owner===7?[{id:42,telegramId:7}]:[],hasMore:false}});
      }
      assert.equal(options.method,'POST');
      assert.equal(url.pathname,'/api/users/42/actions/extend');
      assert.deepEqual(JSON.parse(options.body),{days:30});
      writes++;
      await extend();
      return Response.json({response:{id:42,expireAt:'2027-01-10T00:00:00Z'}});
    };
    const process=()=>processReceipts(DB,order=>deliverRenewal(env,order,panel));
    const quote=async(update,config=env)=>(await renewalOptions(config,'7',42,update,panel)).rows[0][0].callback_data.slice(10);
    const newOrder=async(update,config=env)=>confirmRenewal(config,'7',await quote(update,config),panel);
    const phase=async id=>(await DB.prepare('SELECT status FROM orders WHERE id=?').bind(id).first()).status;
    const countReceipts=async()=>(await DB.prepare('SELECT count(*) n FROM receipts').first()).n;
    const notify=(id,trade,changes={},suffix='',route='notify')=>{
      const fields={money:'23.00',out_trade_no:id,pid:'111',trade_no:trade,trade_status:'TRADE_SUCCESS',type:'alipay',...changes};
      return mf.dispatchFetch(`http://local/payments/zpay/${route}?${new URLSearchParams({...fields,sign:sign(fields)})}${suffix}`);
    };
    assert.equal((await notify('legacy','old')).status,400);
    const disabled={...env,ZPAY_RENEWALS_ENABLED:'0'};
    const testOrder=await newOrder(1,disabled);
    assert.equal(testOrder.paymentUrl,null);
    assert.equal((await notify(testOrder.order.id,'test')).status,400);
    const first=await quote(1);
    assert.notEqual(first,testOrder.order.id);
    assert.equal(await confirmRenewal(disabled,'7',first,panel),null);
    const orders=await Promise.all(Array.from({length:4},()=>confirmRenewal(env,'7',first,panel)));
    assert.equal(new Set(orders.map(order=>order.paymentUrl)).size,1);
    assert.equal((await DB.prepare('SELECT stock FROM plans').first()).stock,5);
    const url=new URL(orders[0].paymentUrl);
    const {sign:sentSign,sign_type,...fields}=Object.fromEntries(url.searchParams);
    assert.equal(url.origin+url.pathname,'https://zpayz.cn/submit.php');
    assert.equal(sign_type,'MD5');
    assert.equal(sentSign,sign(fields));
    assert.equal(fields.notify_url,'https://worker.invalid/payments/zpay/notify');
    assert.equal(fields.return_url,'https://worker.invalid/payments/zpay/return');
    assert.equal(fields.out_trade_no,first);
    assert.equal(fields.money,'23.00');
    assert.ok(!orders[0].paymentUrl.includes('local-test'));
    for(const changes of [{pid:'222'},{money:'22.99'},{trade_status:'WAIT_BUYER_PAY'},{out_trade_no:'missing'},{type:'other'}]){
      assert.equal((await notify(first,'tr1',changes)).status,400);
    }
    assert.equal((await notify(first,'tr1',{},'&money=23.00')).status,400);
    assert.equal((await notify(first,'tr1',{},'&name=tampered')).status,400);
    await notify(first,'tr1',{},'','return');
    assert.equal(await countReceipts(),0);
    const acks=await Promise.all(Array.from({length:6},()=>notify(first,'tr1').then(r=>r.text())));
    assert.deepEqual(acks,Array(6).fill('success'));
    assert.equal((await notify(first,'tr2')).status,400);
    assert.equal((await confirmRenewal(env,'7',first,panel)).paymentUrl,null);
    assert.equal(writes,0);
    const entered=Promise.withResolvers(), resume=Promise.withResolvers();
    extend=async()=>{entered.resolve();await resume.promise};
    const inFlight=process();
    try{
      await Promise.race([entered.promise,inFlight.then(()=>{throw Error('delivery never reached panel')})]);
      const {order:second}=await newOrder(2);
      assert.equal((await notify(second.id,'tr1')).status,400);
      assert.equal(await (await notify(second.id,'tr2')).text(),'success');
      await process();
      assert.equal(writes,1);
      assert.equal(await phase(second.id),'pending');
    }finally{resume.resolve();await inFlight;extend=async()=>{}}
    await Promise.all([process(),process()]);
    assert.equal(writes,2);
    assert.equal(await phase(first),'delivered');
    const {order:third}=await newOrder(3);
    await notify(third.id,'tr3');
    extend=async()=>{throw Error('response lost')};
    await process();
    assert.equal(await phase(third.id),'review');
    assert.equal(await (await notify(third.id,'tr3')).text(),'success');
    const {order:fourth}=await newOrder(4);
    await notify(fourth.id,'tr4');
    await DB.prepare("UPDATE orders SET status='processing',trade='tr4',claimed_at=unixepoch()-900 WHERE id=?").bind(fourth.id).run();
    await process();
    assert.equal(await phase(fourth.id),'review');
    const {order:fifth}=await newOrder(5);
    await notify(fifth.id,'tr5');
    owner=8;
    await process();
    assert.equal(await phase(fifth.id),'review');
    assert.equal(writes,3);
    assert.equal(await countReceipts(),5);
    const purchaseEnv={...env,ZPAY_PURCHASES_ENABLED:'1'};
    const squad='92345678-1234-1234-1234-123456789abc';
    await DB.prepare("INSERT INTO purchase_profiles VALUES ('p',?, 'MONTH',?)").bind(123,JSON.stringify([squad])).run();
    const purchaseId=(await purchaseOptions(purchaseEnv,'7',40,purchaseConfig(purchaseEnv)))[0][0].callback_data.slice(8);
    assert.equal(await confirmPurchase(purchaseEnv,'8',purchaseId),null);
    const purchases=await Promise.all([confirmPurchase(purchaseEnv,'7',purchaseId),confirmPurchase(purchaseEnv,'7',purchaseId)]);
    assert.ok(purchases[0].link);
    assert.equal(purchases[0].link,purchases[1].link);
    await DB.prepare("UPDATE purchase_profiles SET traffic=999 WHERE plan='p'").run();
    assert.equal((await notify(purchaseId,'tr1')).status,400);
    assert.equal(await (await notify(purchaseId,'tr6')).text(),'success');
    assert.equal(await (await notify(purchaseId,'tr6')).text(),'success');
    await process();
    assert.equal(await phase(purchaseId),'pending');
    let creations=0;
    const create=async(url,options)=>{
      assert.equal(url.href,'https://panel.invalid/api/users');
      assert.equal(options.method,'POST');
      const body=JSON.parse(options.body);
      assert.equal(body.username,`rs_${purchaseId}`);
      assert.equal(body.telegramId,7);
      assert.equal(body.trafficLimitBytes,123);
      assert.equal(body.trafficLimitStrategy,'MONTH');
      assert.deepEqual(body.activeInternalSquads,[squad]);
      creations++;
      return Response.json({response:{...body,id:43}},{status:201});
    };
    const purchaseJob=()=>processReceipts(DB,order=>deliverPurchase(purchaseEnv,order,create),'purchase');
    await Promise.all([purchaseJob(),purchaseJob()]);
    assert.equal(creations,1);
    assert.equal(await phase(purchaseId),'delivered');
    const view=(text,rows)=>({text,rows});
    const lookup=async()=>Response.json({response:{id:43,telegramId:7,username:`rs_${purchaseId}`,subscriptionUrl:'https://sub.invalid/key'}});
    assert.equal((await purchaseSubscription(purchaseEnv,'7',purchaseId,view,lookup)).rows[0][0].url,'https://sub.invalid/key');
    assert.match((await purchaseSubscription(purchaseEnv,'8',purchaseId,view,()=>assert.fail('unauthorized upstream read'))).text,/不属于/);
  }finally{await mf.dispose()}
});
