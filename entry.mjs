import a from './0001.sql';
import b from './0002.sql';
import c from './0003.sql';
import d from './0004.sql';
import e from './0005.sql';
import f from './0006.sql';
import g from './0007.sql';
import h from './0008.sql';
import i from './0009.sql';
import j from './0010.sql';
import k from './0011.sql';
import l from './0012.sql';
import m from './0013.sql';
import n from './0014.sql';
import o from './0015.sql';
import p from './0016.sql';
import q from './0017.sql';
import r from './0018.sql';
import s from './0019.sql';
import t from './0020.sql';
import {manualDeliveryEnabled} from './manual-alipay.mjs';
import {deliverPurchase,purchaseConfig} from './purchase.mjs';
import {processReceipts} from './payment.mjs';
import {deliverRenewal} from './renewal.mjs';
import {runAutoCleanup,autoCleanupEnabled} from './cleanup.mjs';
import {runReminders,remindersEnabled} from './reminders.mjs';
import {init} from './init.mjs';
import {route} from './telegram.mjs';
const migrations=[a,b,c,d,e,f,g,h,i,j,k,l,m,n,o,p,q,r,s,t];
let ready;
function initialize(db){
  return ready ??= init(db,migrations).catch(error=>{ready=undefined;throw error});
}
export default {
async scheduled(_event,env){
  const fulfillRenewals=env.ZPAY_RENEWALS_ENABLED==='1';
  const fulfillPurchases=Boolean(purchaseConfig(env));
  const manual=manualDeliveryEnabled(env);
  if(!remindersEnabled(env)&&!autoCleanupEnabled(env)&&!fulfillRenewals&&!fulfillPurchases&&!manual)return;
  await initialize(env.DB);
  const jobs=await Promise.allSettled([runReminders(env),runAutoCleanup(env),
    ...(fulfillRenewals?[processReceipts(env.DB,order=>deliverRenewal(env,order))]:[]),
    ...(fulfillPurchases?[processReceipts(env.DB,order=>deliverPurchase(env,order),'purchase')]:[]),
    ...(manual?[processReceipts(env.DB,order=>deliverRenewal(env,order),'renewal',true),
      processReceipts(env.DB,order=>deliverPurchase(env,order),'purchase',true)]:[])]);
  if(jobs.some(job=>job.status==='rejected'))throw Error('Scheduled subscription operation failed');
},
async fetch(request,env){
  const path=new URL(request.url).pathname;
  if(!['/health','/telegram/webhook','/payments/zpay/return','/payments/zpay/notify'].includes(path))return new Response('not found',{status:404});
  try{await initialize(env.DB);}catch{return new Response('database unavailable',{status:503})}
  if(path==='/health')return Response.json({service:'remnashop-worker',schema:20,mode:'test-shop',panelProbe:2});
  return route(request,env);
}};
