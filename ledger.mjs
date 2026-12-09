const read = (db,id)=>db.prepare('SELECT * FROM orders WHERE id=?').bind(id).first();

// id is a server-issued confirmation ID, stable across clicks, not a Telegram update ID.
export async function checkout(db,id,buyer,plan,quote=null){
  await db.prepare(`INSERT INTO orders(id,buyer,plan,cents,days)
    SELECT ?,?,id,cents,days FROM plans WHERE id=? AND (? IS NULL OR (cents=? AND days=?))
    ON CONFLICT(id) DO NOTHING`)
    .bind(id,buyer,plan,quote?.cents??null,quote?.cents??null,quote?.days??null).run();
  const row=await read(db,id);
  if(!row || row.buyer!==buyer || row.plan!==plan) throw Error('invalid confirmation');
  return row;
}

// Internal only: caller authenticates the gateway, merchant, currency and successful trade first.
export async function fulfillVerified(db,id,trade,cents,send){
  if(typeof trade!=='string'||!trade.trim()||!Number.isSafeInteger(cents)||cents<=0) throw Error('invalid receipt');
  const claim=await db.prepare(`UPDATE orders SET trade=?,status='processing',claimed_at=unixepoch()
    WHERE id=? AND cents=? AND status='pending'`).bind(trade,id,cents).run();
  const order=await read(db,id);
  if(!order || order.cents!==cents) throw Error('receipt mismatch');
  // A paid renewal can wait while another order extends the same subscription.
  if(claim.meta.changes===0 && order.status==='pending' && order.trade===null)return 'pending';
  if(order.trade!==trade)throw Error('receipt mismatch');
  if(claim.meta.changes!==1) return order.status;
  let status='delivered';
  try { await send(order); } catch { status='review'; }
  const result=await db.prepare(`UPDATE orders SET status=? WHERE id=? AND trade=? AND status='processing'`)
    .bind(status,id,trade).run();
  if(result.meta.changes!==1) throw Error('manual reconciliation required');
  return status;
}
