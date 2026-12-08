import {DatabaseSync} from 'node:sqlite';
import {paymentRoute} from './payment.mjs';

export function localHarness(file=':memory:'){
  const sql=new DatabaseSync(file);
  const db={prepare(text){
    const statement=()=>sql.prepare(text);
    function bound(args){return {bind:(...values)=>bound(values),run:()=>({meta:statement().run(...args)}),
      all:()=>({results:statement().all(...args)}),first:()=>statement().get(...args)}}
    return bound([]);
  },batch(list){sql.exec('BEGIN');try{const rows=list.map(s=>s.all());sql.exec('COMMIT');return rows}
    catch(e){sql.exec('ROLLBACK');throw e}}};
  return {getD1Database:()=>db,dispose:()=>sql.close(),dispatchFetch:url=>paymentRoute(new Request(url),{DB:db,ZPAY_KEY:'local-test',ZPAY_PID:'111'})};
}
