const states={all:'全部',unpaid:'待付款',paid:'已到账待交付',processing:'交付中',review:'待核对',delivered:'已交付'};
const select=`SELECT o.rowid AS seq,o.*,r.trade AS receipt_trade,r.received_at,
 CASE WHEN o.status='pending' THEN CASE WHEN r.order_id IS NULL THEN 'unpaid' ELSE 'paid' END ELSE o.status END AS phase
 FROM orders o LEFT JOIN receipts r ON r.order_id=o.id`;
const button=(text,callback_data)=>({text,callback_data});
const home=[button('返回主菜单','home')];
export async function auditView(db,data,view){
 const m=/^adm:a:(all|unpaid|paid|processing|review|delivered):(\d{1,8})(?::([1-9]\d{0,14}))?$/.exec(data);
 if(!m)return view('此订单入口已失效。',[home]);
 const [,filter,pageText,id]=m,page=Number(pageText),base=`adm:a:${filter}:${page}`;
 if(id){const o=await db.prepare(`${select} WHERE o.rowid=?`).bind(Number(id)).first();
  const rows=[[button('返回订单列表',base)],home];if(!o)return view('订单不存在。',rows);
  return view(`订单明细\n订单号：${o.id}\n购买人：${o.buyer}\n套餐：${o.plan} · ${o.days} 天\n金额：¥${(o.cents/100).toFixed(2)}\n状态：${states[o.phase]}\n到账流水：${o.receipt_trade??'暂无'}\n到账时间：${o.received_at==null?'暂无':new Date(o.received_at*1000).toISOString()}${o.phase==='review'?'\n请核对面板记录，不要重复续费。':''}`,rows);
 }
 const {results}=await db.prepare(`SELECT seq,plan,cents,phase FROM (${select}) WHERE (?='all' OR phase=?) ORDER BY seq DESC LIMIT 9 OFFSET ?`).bind(filter,filter,page*8).all();
 const row=k=>button((filter===k?'✓ ':'')+states[k],`adm:a:${k}:0`);
 const rows=[['all','unpaid','paid'].map(row),['processing','review','delivered'].map(row)];
 for(const o of results.slice(0,8))rows.push([button(`#${o.seq} ${o.plan} · ¥${(o.cents/100).toFixed(2)} · ${states[o.phase]}`,`${base}:${o.seq}`)]);
 const nav=[];if(page)nav.push(button('上一页',`adm:a:${filter}:${page-1}`));if(results.length>8)nav.push(button('下一页',`adm:a:${filter}:${page+1}`));if(nav.length)rows.push(nav);
 return view(`订单审计 · ${states[filter]} · 第 ${page+1} 页${results.length?'':'\n暂无订单。'}`,[...rows,home]);
}
