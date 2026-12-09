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
import {init} from './init.mjs';
import {route} from './telegram.mjs';
let ready=false;
export default {async fetch(request,env){
  const path=new URL(request.url).pathname;
  if(!['/health','/telegram/webhook','/payments/zpay/return','/payments/zpay/notify'].includes(path))return new Response('not found',{status:404});
  try{if(!ready){await init(env.DB,[a,b,c,d,e,f,g,h,i,j,k]);ready=true;}}catch{return new Response('database unavailable',{status:503})}
  if(path==='/health')return Response.json({service:'remnashop-worker',schema:11,mode:'test-shop'});
  return route(request,env);
}};
