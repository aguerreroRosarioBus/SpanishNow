const {Op}=require('sequelize');
// Solicitud, decisión interna y devolución del proveedor son hechos distintos, todos auditables.
const {createHash}=require('crypto');
const sequelize=require('../config/database');
const {ClassPackagePurchase:Purchase,ClassPackageOrder:Order,AuditLog,User,OutboxJob,ClassOffer:Offer}=require('../models');
const {fail,invalid,only,validId}=require('./legalDocuments');
const purchases=require('./classPurchases');
const offers=require('./classOffers');
const outbox=require('./outbox');
const chat=require('./chatService');
// Devolución aprobada que todavía falta hacer: sola (modo de prueba) o a mano en Hotmart o Payoneer.
const APPROVED=['queued','manual_hotmart','manual_payoneer'];
const TYPES=['voluntary','service_unavailable','group_incomplete','other'];
const reason=value=>typeof value==='string'&&Boolean(value.trim())&&value.length<=500;
const entityType='class_package_purchases';
async function history(p,transaction){return AuditLog.findAll({where:{entityType,entityId:p.id,action:['refund.requested','refund.reviewed','refund.deadline_verified']},order:[['id','ASC']],transaction});}
// `internal` solo para administración: el motivo auditado de una decisión es una nota interna; el comprador solo ve el mensaje que se le escribió (D3-DIN-07).
function requests(rows,order,internal=false){return rows.filter(a=>a.action==='refund.requested').map(a=>{
  const decisions=rows.filter(b=>b.action==='refund.reviewed'&&b.data.requestId===Number(a.id));
  return {id:Number(a.id),reason:a.reason,createdAt:a.createdAt,type:a.data.type,classification:a.data.classification,amount:a.data.amount,currency:a.data.currency,
    status:order.status==='refunded'?'confirmed':decisions.at(-1)?.data.status||'requested',updates:decisions.map(d=>({status:d.data.status,createdAt:d.createdAt,message:d.data.buyerMessage||null,...(internal?{reason:d.reason}:{})}))};
});}
async function preview(p,{transaction,now=new Date(),type='voluntary',internal=false}={}){
  const order=await Order.findByPk(p.orderId,{transaction});const rows=await history(p,transaction);
  const calculated=new Date(p.paidAt.getTime()+p.snapshot.policy.refundWindowHours*3600000);
  const verified=rows.filter(a=>a.action==='refund.deadline_verified').map(a=>new Date(a.data.deadline)).sort((a,b)=>b-a)[0];
  const deadline=new Date(Math.max(calculated.getTime(),verified?.getTime()||0));
  const requestedAt=rows.find(a=>a.action==='refund.requested'&&a.data.type===type)?.createdAt||now;
  const classification=p.snapshot.policy.refundMode==='full_unused_then_review'&&type==='voluntary'&&p.unitsConsumed===0&&requestedAt<=deadline?'standard_full_unused':'individual_review';
  const reservationsPending=await purchases.unresolved(p,transaction,now);
  const result={purchaseId:p.id,orderId:order.id,provider:order.provider,version:p.version,amount:order.amount,currency:order.currency,orderStatus:order.status,refundedAmount:order.refundedAmount,
    deadline:deadline.toISOString(),deadlineVerified:Boolean(verified&&verified>=calculated),classification,reservationsPending,consumed:p.unitsConsumed,available:p.unitsAvailable,reserved:p.unitsReserved,type};
  return {...result,quote:createHash('sha256').update(JSON.stringify(result)).digest('hex'),requests:requests(rows,order,internal)};
}
async function ownPreview(user,id,type){if(type!==undefined&&!TYPES.includes(type))throw invalid(['type']);const p=await purchases.load(user,id);if(p.buyerId!==user.id)throw fail(404,'not_found');return preview(p,{type});}
async function request(user,id,body,key){
  offers.key(key);
  if(!only(body,['version','reason','type','quote'])||!reason(body.reason)||!TYPES.includes(body.type)||typeof body.quote!=='string'||!Number.isSafeInteger(body.version))throw invalid();
  const ref=await purchases.load(user,id);if(ref.buyerId!==user.id)throw fail(404,'not_found');
  return sequelize.transaction(async transaction=>{
    await offers.teacherSettings(ref.teacherId,transaction);const p=await purchases.load(user,id,{transaction,lock:true});
    const rows=await history(p,transaction);const previous=rows.find(a=>a.action==='refund.requested'&&a.actorId===user.id&&a.data.key===key);
    if(previous){if(previous.reason!==body.reason.trim()||previous.data.type!==body.type||previous.data.quote!==body.quote)throw fail(409,'operation_key_conflict');return preview(p,{transaction,type:body.type});}
    if(await AuditLog.findOne({where:{actorId:user.id,action:'refund.requested',entityType,entityId:{[Op.ne]:p.id},'data.key':key},transaction}))throw fail(409,'operation_key_conflict');
    const view=await preview(p,{transaction,type:body.type});
    if(view.version!==body.version||view.quote!==body.quote)throw fail(409,'version_conflict');
    if(view.orderStatus==='refunded')throw fail(409,'refund_already_confirmed');
    if(view.requests.length)throw fail(409,'refund_request_exists');
    await AuditLog.create({actorId:user.id,action:'refund.requested',entityType,entityId:p.id,reason:body.reason.trim(),data:{key,type:body.type,quote:body.quote,classification:view.classification,amount:view.amount,currency:view.currency,deadline:view.deadline,deadlineVerified:view.deadlineVerified,version:p.version}},{transaction});
    await outbox.enqueue({topic:'review.package_refund',aggregateType:entityType,aggregateId:p.id,dedupeKey:`review.package_refund:${p.id}`,payload:{purchaseId:p.id},runAt:new Date()},{transaction});
    return preview(p,{transaction,type:body.type});
  });
}
async function adminList(){
  const refs=await AuditLog.findAll({where:{action:'refund.requested',entityType},order:[['id','DESC']],limit:200});const items=[];
  const purchaseRows=new Map((await Purchase.findAll({where:{id:[...new Set(refs.map(r=>r.entityId))]}})).map(p=>[Number(p.id),p]));
  const people=new Map((await User.findAll({where:{id:[...new Set([...purchaseRows.values()].flatMap(p=>[p.buyerId,p.teacherId]))]},attributes:['id','name']})).map(u=>[u.id,u.name]));
  for(const ref of refs){const p=purchaseRows.get(Number(ref.entityId));if(p)items.push({...await preview(p,{type:ref.data.type,internal:true}),buyerId:p.buyerId,teacherId:p.teacherId,buyerName:people.get(p.buyerId)??null,teacherName:people.get(p.teacherId)??null});}return items;
}
async function review(actor,id,body){
  if(!validId(id)||!only(body,['action','reason','quote','buyerMessage'])||!['approve','manual_update','needs_information'].includes(body.action)||!reason(body.reason)||typeof body.quote!=='string'||body.buyerMessage!==undefined&&(typeof body.buyerMessage!=='string'||body.buyerMessage.length>500)||body.action==='needs_information'&&!reason(body.buyerMessage))throw invalid(['buyerMessage']);
  const request=await AuditLog.findOne({where:{id,action:'refund.requested',entityType}});if(!request)throw fail(404,'not_found');
  const ref=await Purchase.findByPk(request.entityId);
  return sequelize.transaction(async transaction=>{
    await offers.teacherSettings(ref.teacherId,transaction);const p=await Purchase.findByPk(ref.id,{transaction,lock:transaction.LOCK.UPDATE});
    const view=await preview(p,{transaction,type:request.data.type,internal:true});
    if(view.quote!==body.quote)throw fail(409,'version_conflict');
    const latest=view.requests.find(r=>r.id===Number(id));
    if(latest.status==='confirmed')return view;
    let status=APPROVED.includes(latest.status)?latest.status:(body.action==='needs_information'?'needs_information':'manual_followup');
    let closure={};
    if(body.action==='approve'){
      if(view.reservationsPending)throw fail(409,'sessions_pending_resolution');
      if(!['paid','paid_needs_review'].includes(view.orderStatus))throw fail(409,'payment_review_required');
      if(APPROVED.includes(latest.status))return view;
      const order=await Order.findByPk(p.orderId,{transaction});
      const reversals=latest.updates.filter(u=>u.status==='reverted').length;
      status=order.provider==='fake'?'queued':`manual_${order.provider}`;
      // Impedir nuevas reservas durante el trámite; todavía no hay dinero ni créditos reembolsados.
      // Se recuerda el estado previo para poder revertir la aprobación (D3-DIN-02); una compra ya cancelada por el comprador no se toca.
      // Un paquete vencido o ya cancelado conserva su estado: no hay reservas que impedir (D3-DIN-18).
      const keeps=['cancelled','expired'].includes(p.status);
      closure={previousStatus:p.status,statusChanged:!keeps};
      if(!keeps)await p.update({status:'cancelled',cancelledAt:new Date(),version:p.version+1},{transaction});
      if(order.provider==='payoneer')await require('./classPayoneer').email('refund_approved',order.id,transaction);
      if(order.provider==='fake')await outbox.enqueue({topic:'payment.refund',aggregateType:'class_package_orders',aggregateId:p.orderId,dedupeKey:`payment.refund:${p.orderId}${reversals?`:r${reversals}`:''}`,payload:{reason:body.reason.trim()},runAt:new Date()},{transaction});
    }
    await AuditLog.create({actorId:actor.id,action:'refund.reviewed',entityType,entityId:p.id,reason:body.reason.trim(),data:{requestId:Number(id),status,amount:view.amount,currency:view.currency,classification:view.classification,...closure,...(body.buyerMessage?.trim()?{buyerMessage:body.buyerMessage.trim()}:{})}},{transaction});
    return preview(p,{transaction,type:request.data.type,internal:true});
  });
}
// Revierte una aprobación que el proveedor todavía no confirmó: la compra vuelve a su estado anterior y la tarea de devolución se cancela (D3-DIN-02).
async function reverse(actor,id,body){
  if(!validId(id)||!only(body,['reason','quote','buyerMessage'])||!reason(body.reason)||typeof body.quote!=='string'||!reason(body.buyerMessage))throw invalid(['reason','buyerMessage']);
  const request=await AuditLog.findOne({where:{id,action:'refund.requested',entityType}});if(!request)throw fail(404,'not_found');
  const ref=await Purchase.findByPk(request.entityId);
  return sequelize.transaction(async transaction=>{
    await offers.teacherSettings(ref.teacherId,transaction);const p=await Purchase.findByPk(ref.id,{transaction,lock:transaction.LOCK.UPDATE});
    const view=await preview(p,{transaction,type:request.data.type,internal:true});
    if(view.quote!==body.quote)throw fail(409,'version_conflict');
    const latest=view.requests.find(r=>r.id===Number(id));
    if(!APPROVED.includes(latest.status)||!['paid','paid_needs_review'].includes(view.orderStatus))throw fail(409,'refund_not_reversible');
    const jobs={topic:'payment.refund',aggregateType:'class_package_orders',aggregateId:p.orderId};
    if(await OutboxJob.count({where:{...jobs,status:'running'},transaction}))throw fail(409,'refund_in_progress');
    await OutboxJob.update({status:'cancelled'},{where:{...jobs,status:['pending','failed']},transaction});
    const approval=(await history(p,transaction)).filter(a=>a.action==='refund.reviewed'&&Number(a.data.requestId)===Number(id)&&APPROVED.includes(a.data.status)).at(-1);
    const studentCancelled=await AuditLog.findOne({where:{action:'purchase.cancelled',entityType,entityId:p.id},transaction});
    const changed=approval?.data.statusChanged??!studentCancelled;let restored=p.status;
    if(changed&&p.status==='cancelled'){
      const now=new Date();
      restored=approval?.data.previousStatus??(p.pausedAt?'paused':p.expiresAt<=now?'expired':p.unitsAvailable>0||p.unitsReserved>0?'active':'exhausted');
      await p.update({status:restored,cancelledAt:null,version:p.version+1},{transaction});
    }
    await AuditLog.create({actorId:actor.id,action:'refund.reviewed',entityType,entityId:p.id,reason:body.reason.trim(),data:{requestId:Number(id),status:'reverted',amount:view.amount,currency:view.currency,classification:view.classification,restoredStatus:restored,buyerMessage:body.buyerMessage.trim()}},{transaction});
    const offer=await Offer.findByPk(p.offerId,{transaction});
    await chat.appendSystemMessage(offer.conversationId,{eventCode:'package_refund_reverted',offerId:offer.id,eventParams:{purchaseId:p.id},dedupeKey:`purchase:${p.id}:refund_reverted:${id}:${latest.updates.filter(u=>u.status==='reverted').length+1}`},{transaction});
    return preview(p,{transaction,type:request.data.type,internal:true});
  });
}
async function verifyDeadline(actor,id,body){
  if(!validId(id)||!only(body,['deadline','reason'])||!reason(body.reason))throw invalid();
  const deadline=offers.instant(body.deadline);const ref=await Purchase.findByPk(id);if(!ref)throw fail(404,'not_found');
  return sequelize.transaction(async transaction=>{
    await offers.teacherSettings(ref.teacherId,transaction);const p=await Purchase.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});const view=await preview(p,{transaction,internal:true});
    if(deadline<new Date(view.deadline))throw invalid(['deadline']);
    await AuditLog.create({actorId:actor.id,action:'refund.deadline_verified',entityType,entityId:p.id,reason:body.reason.trim(),data:{deadline:deadline.toISOString()}},{transaction});return preview(p,{transaction,internal:true});
  });
}
module.exports={preview,ownPreview,request,adminList,review,reverse,verifyDeadline};
