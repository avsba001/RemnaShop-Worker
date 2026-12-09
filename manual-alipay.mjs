export const manualMerchant='manual-alipay';
const idPattern='[a-f0-9]{32}';
const tradePattern=/^\d{12,64}$/;
const filePattern=/^[A-Za-z0-9_-]{20,512}$/;
const queue=[[{text:'返回人工审核列表',callback_data:'adm:manual'}]];
const orders=[[{text:'返回我的订单',callback_data:'orders'}]];
export const manualEnabled=env=>env.MANUAL_ALIPAY_ENABLED==='1'&&Boolean(env.ADMIN_ID);
export const manualDeliveryEnabled=env=>Boolean(env.ADMIN_ID&&env.PANEL_URL&&env.PANEL_TOKEN);

export async function loadManualSettings(env){
  const row=await env.DB.prepare('SELECT enabled,qr_file_id FROM manual_alipay_settings WHERE id=1').first();
  return {...env,MANUAL_ALIPAY_ENABLED:row?.enabled==null?env.MANUAL_ALIPAY_ENABLED:String(row.enabled),
    MANUAL_ALIPAY_QR_FILE_ID:row?.qr_file_id??env.MANUAL_ALIPAY_QR_FILE_ID};
}

const eligible=`(SELECT quote_id FROM zpay_renewals WHERE merchant='manual-alipay'
 UNION ALL SELECT quote_id FROM zpay_purchases WHERE merchant='manual-alipay')`;
const proofPrompt='付款凭证：请直接回复这条消息，发送支付宝交易号或付款截图。';
const approvalPrompt='核实支付宝实际到账后，请回复交易号和实收金额（元），用竖线分隔。';
const force_reply={force_reply:true};
const uploadPrompt='请回复这条消息，发送支付宝收款码照片。';
const settingsBack=[[{text:'返回人工支付宝设置',callback_data:'adm:manual-settings'}]];
const labels={submitted:'待审核',approved:'已核实到账',rejected:'审核未通过'};

export async function manualAlipay({env,db,cb,m,user,buyer,reply,view,send}){
  const data=cb?.data??'',admin=buyer===String(env.ADMIN_ID??'');
  if(data.startsWith('adm:manual-settings')){
    if(!admin)return reply({method:'answerCallbackQuery',callback_query_id:cb.id,text:'仅管理员可用。',show_alert:true});
    if(data==='adm:manual-settings:upload')return reply({method:'sendMessage',chat_id:user,text:uploadPrompt,reply_markup:force_reply});
    const qr=filePattern.test(env.MANUAL_ALIPAY_QR_FILE_ID??'');
    if(data==='adm:manual-settings:preview'&&qr)
      return reply({method:'sendPhoto',chat_id:user,photo:env.MANUAL_ALIPAY_QR_FILE_ID,caption:'当前支付宝收款码',protect_content:true});
    if(data==='adm:manual-settings:enable')return view('确认开启后，买家可以创建人工支付宝订单。',
      [[{text:'确认开启人工收款',callback_data:'adm:manual-settings:on'}],...settingsBack]);
    if(['adm:manual-settings:on','adm:manual-settings:off'].includes(data)){
      const enabled=data.endsWith(':on')?1:0;
      if(enabled&&!manualDeliveryEnabled(env))return view('请先配置面板连接，再开启人工收款。',settingsBack);
      await db.prepare(`INSERT INTO manual_alipay_settings(id,enabled) VALUES (1,?)
        ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled`).bind(enabled).run();
      return view(enabled?'人工支付宝已开启。':'人工支付宝已停止接收新订单，已有订单仍可补交凭证和审核。',settingsBack);
    }
    const active=manualEnabled(env);
    return view(`支付宝人工审核：${active?'开启':'关闭'}\n收款码：${qr?'已上传':'未上传'}\n未上传时，买家需先联系客服取得收款信息。请核实支付宝到账后再批准。`,[
      [{text:active?'关闭人工收款':'开启人工收款',callback_data:`adm:manual-settings:${active?'off':'enable'}`}],
      [{text:'上传支付宝收款码',callback_data:'adm:manual-settings:upload'}],
      ...(qr?[[{text:'预览收款码',callback_data:'adm:manual-settings:preview'}]]:[]),
      [{text:'待审核订单',callback_data:'adm:manual'}],[{text:'返回收款设置',callback_data:'adm:pay'}],
    ]);
  }
  if(!cb&&m.reply_to_message?.from?.is_bot&&m.reply_to_message.text===uploadPrompt){
    if(!admin)return send(user,'仅管理员可用。');
    const photo=m.photo?.at(-1)?.file_id;
    if(!filePattern.test(photo??'')||!Number.isSafeInteger(m.message_id))return send(user,'未保存，请以照片形式回复上传提示。',settingsBack);
    const row=await db.prepare(`INSERT INTO manual_alipay_settings(id,qr_file_id,photo_message_id,photo_admin) VALUES (1,?,?,?)
      ON CONFLICT(id) DO UPDATE SET qr_file_id=excluded.qr_file_id,photo_message_id=excluded.photo_message_id,photo_admin=excluded.photo_admin
      WHERE manual_alipay_settings.photo_admin IS NOT excluded.photo_admin OR manual_alipay_settings.photo_message_id<excluded.photo_message_id
      RETURNING id`).bind(photo,m.message_id,buyer).first();
    return send(user,row?'支付宝收款码已保存，收款开关未改变。':'这张收款码已处理，未覆盖较新的图片。',settingsBack);
  }
  const orderMatch=new RegExp(`^manual:(${idPattern})$`).exec(data);
  if(orderMatch){
    const id=orderMatch[1];
    const order=await db.prepare(`SELECT o.cents,o.status,a.state FROM orders o JOIN ${eligible} e ON e.quote_id=o.id
      LEFT JOIN manual_alipay a ON a.order_id=o.id WHERE o.id=? AND o.buyer=?`).bind(id,buyer).first();
    if(!order||order.status!=='pending')return view('此订单当前不可提交付款凭证。',orders);
    if(order.state&&order.state!=='rejected')return view(labels[order.state],orders);
    const body=`${proofPrompt}\n订单：${id}\n应付：¥${(order.cents/100).toFixed(2)}`;
    if(manualEnabled(env)&&filePattern.test(env.MANUAL_ALIPAY_QR_FILE_ID??'')&&order.state!=='rejected')
      return reply({method:'sendPhoto',chat_id:user,photo:env.MANUAL_ALIPAY_QR_FILE_ID,caption:body,reply_markup:force_reply});
    const note=order.state==='rejected'?'上次审核未通过。如已付款，请勿再次付款，直接补交凭证。':
      manualEnabled(env)?'请先联系客服取得支付宝收款信息。':'人工收款已暂停。请勿再付款；如已付款，仍可提交凭证。';
    return reply({method:'sendMessage',chat_id:user,text:`${body}\n${note}`,reply_markup:force_reply});
  }
  if(!cb&&m.reply_to_message?.from?.is_bot){
    const parent=m.reply_to_message;
    const proof=new RegExp(`^${proofPrompt}\\n订单：(${idPattern})\\n`).exec(parent.caption??parent.text??'');
    if(proof){
      const photo=m.photo?.at(-1)?.file_id,trade=m.text?.trim();
      const type=filePattern.test(photo??'')?'photo':tradePattern.test(trade??'')?'trade':null;
      if(!type||!Number.isSafeInteger(m.message_id))return send(user,'请发送付款截图或有效的支付宝交易号。',orders);
      const row=await db.prepare(`INSERT INTO manual_alipay(order_id,proof_type,proof,message_id)
        SELECT o.id,?,?,? FROM orders o JOIN ${eligible} e ON e.quote_id=o.id WHERE o.id=? AND o.buyer=? AND o.status='pending'
        ON CONFLICT(order_id) DO UPDATE SET proof_type=excluded.proof_type,proof=excluded.proof,message_id=excluded.message_id,state='submitted',
        reviewer=NULL,confirmed_trade=NULL,reviewed_at=NULL,submitted_at=unixepoch(),revision=manual_alipay.revision+1
        WHERE manual_alipay.state='rejected' AND excluded.message_id>manual_alipay.message_id RETURNING state`).bind(type,type==='photo'?photo:trade,m.message_id,proof[1],buyer).first();
      return send(user,row?'凭证已提交，请等待管理员核实。':'此订单已有凭证、未找到，或已进入交付。',orders);
    }
    const approval=new RegExp(`^${approvalPrompt}\\n订单：(${idPattern})\\n凭证版本：(\\d+)$`).exec(parent.text??'');
    if(approval){
      if(!admin)return send(user,'仅管理员可用。');
      const parts=(m.text??'').split(/[|｜]/).map(s=>s.trim());
      if(parts.length!==2||!tradePattern.test(parts[0])||!/^\d{1,9}(?:\.\d{1,2})?$/.test(parts[1]))return send(user,'格式无效，未确认到账。',queue);
      const [yuan,fraction='']=parts[1].split('.'),cents=Number(yuan)*100+Number(fraction.padEnd(2,'0'));
      try{
        const row=await db.prepare(`UPDATE manual_alipay SET state='approved',reviewer=?,confirmed_trade=?,reviewed_at=unixepoch()
          WHERE order_id=? AND state='submitted' AND revision=? AND (proof_type='photo' OR proof=?)
          AND EXISTS(SELECT 1 FROM orders WHERE id=order_id AND cents=? AND status='pending') RETURNING state`)
          .bind(buyer,parts[0],approval[1],Number(approval[2]),parts[0],cents).first();
        return send(user,row?'已确认到账，等待后台交付。':'金额、交易号或审核状态不匹配，未确认到账。',queue);
      }catch(e){
        if(/unique constraint|manual payment order/i.test(String(e.message)))return send(user,'该交易号已使用，或订单已有到账记录。',queue);
        throw e;
      }
    }
  }
  if(!/^adm:manual(?::|$)/.test(data))return null;
  if(!admin)return reply({method:'answerCallbackQuery',callback_query_id:cb.id,text:'仅管理员可用。',show_alert:true});
  const item=new RegExp(`^adm:manual:([dpar]):(${idPattern})(?::(\\d+))?$`).exec(data);
  if(!item){
    const page=Number(/^adm:manual:(\d{1,6})$/.exec(data)?.[1]??0);
    const {results}=await db.prepare(`SELECT a.order_id,o.cents FROM manual_alipay a JOIN orders o ON o.id=a.order_id
      WHERE a.state='submitted' ORDER BY a.submitted_at,a.order_id LIMIT 11 OFFSET ?`).bind(page*10).all();
    const rows=results.slice(0,10).map(r=>[{text:`${r.order_id.slice(0,8)} · ¥${(r.cents/100).toFixed(2)}`,callback_data:`adm:manual:d:${r.order_id}`}]);
    const nav=[];
    if(page)nav.push({text:'上一页',callback_data:`adm:manual:${page-1}`});
    if(results.length>10)nav.push({text:'下一页',callback_data:`adm:manual:${page+1}`});
    if(nav.length)rows.push(nav);
    return view(`人工支付宝待审核 · 第 ${page+1} 页${rows.length?'':'\n暂无待审核订单。'}`,[...rows,[{text:'返回收款设置',callback_data:'adm:pay'}]]);
  }
  const [,action,id,version]=item;
  const row=await db.prepare(`SELECT a.*,o.buyer,o.cents FROM manual_alipay a JOIN orders o ON o.id=a.order_id WHERE a.order_id=?`).bind(id).first();
  if(!row||row.state!=='submitted')return view('此凭证已处理或不存在。',queue);
  if(action==='p'&&row.proof_type==='photo')return reply({method:'sendPhoto',chat_id:user,photo:row.proof,caption:`付款截图 · ${id}`,protect_content:true});
  if(action==='a'&&Number(version)===row.revision)return reply({method:'sendMessage',chat_id:user,text:`${approvalPrompt}\n订单：${id}\n凭证版本：${version}`,reply_markup:force_reply});
  if(action==='r'&&Number(version)===row.revision){
    await db.prepare(`UPDATE manual_alipay SET state='rejected',reviewer=?,reviewed_at=unixepoch()
      WHERE order_id=? AND state='submitted' AND revision=?`).bind(buyer,id,Number(version)).run();
    return view('审核已处理，请在订单列表查看状态。',queue);
  }
  const rows=[];
  if(row.proof_type==='photo')rows.push([{text:'查看付款截图',callback_data:`adm:manual:p:${id}`}]);
  rows.push([{text:'核实到账',callback_data:`adm:manual:a:${id}:${row.revision}`},
    {text:'驳回凭证',callback_data:`adm:manual:r:${id}:${row.revision}`}]);
  return view(`人工支付宝审核\n订单：${id}\n买家：${row.buyer}\n应收：¥${(row.cents/100).toFixed(2)}\n凭证：${row.proof_type==='photo'?'付款截图':row.proof}`, [...rows,...queue]);
}
