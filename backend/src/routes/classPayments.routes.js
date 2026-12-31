const router=require('express').Router();
const {Op,fn,col,literal}=require('sequelize');
const {authMiddleware,requirePermission}=require('../middlewares/auth.middleware');
const {requireFeature}=require('../config/features');
const {fail,validId}=require('../services/legalDocuments');
const checkout=require('../services/classCheckout');
const payments=require('../services/classPayments');
const review=require('../services/classPaymentReview');
const provider=require('../services/classPackageProvider');
const payoneer=require('../services/classPayoneer');
require('../services/classPackageJobs');
require('../services/classSessionEmails'); // registra email.session al arrancar: tras un reinicio, los correos en cola se envían igual
require('../services/hotmartSync');
const {ClassPackageOrder:Order,ClassPackagePurchase:Purchase,PaymentProviderEvent:Event,OutboxJob,AuditLog}=require('../models');
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const secure=[authMiddleware,(req,res,next)=>req.impersonatedBy?next(fail(403,'forbidden',{reason:'impersonation'})):next()];
const purchaseView=p=>({purchaseStatus:p?.status??null,frozenFromStatus:p?.frozenFromStatus??null,unitsAvailable:p?.unitsAvailable??null,unitsReserved:p?.unitsReserved??null,unitsConsumed:p?.unitsConsumed??null});
router.post('/class-offers/:id/checkout',...secure,requireFeature('class_packages'),wrap(async(req,res)=>res.json(await checkout.start(req.user,req.params.id,req.get('Idempotency-Key'),req.body))));
router.get('/class-offers/:id/checkout',...secure,wrap(async(req,res)=>res.json(await checkout.status(req.user,req.params.id))));
router.post('/class-offers/:id/checkout/fake-complete',...secure,requireFeature('class_packages'),wrap(async(req,res)=>res.json(await checkout.completeFake(req.user,req.params.id))));
// Payoneer: el alumno avisa que pagó y la docente manda el link, confirma o dice que no lo recibió. Sin la función habilitada
// también se puede responder: el dinero de un pago ya hecho no puede quedar sin atender.
router.post('/class-offers/:id/checkout/reported',...secure,wrap(async(req,res)=>res.json(await payoneer.report(req.user,req.params.id))));
router.post('/teacher/class-sales/:orderId/payoneer-link',...secure,wrap(async(req,res)=>res.json(await payoneer.sendUrl(req.user,req.params.orderId,req.body))));
router.post('/teacher/class-sales/:orderId/payoneer-confirm',...secure,wrap(async(req,res)=>res.json(await payoneer.confirm(req.user,req.params.orderId))));
router.post('/teacher/class-sales/:orderId/payoneer-not-received',...secure,wrap(async(req,res)=>res.json(await payoneer.notReceived(req.user,req.params.orderId))));
// Totales de todas las ventas del docente (no solo de la página). Lo cobrado descuenta lo reembolsado y no mezcla monedas.
async function salesSummary(teacherId){
  const rows=await Order.findAll({include:[{association:'offer',where:{teacherId},attributes:[]}],attributes:['status','currency',
    [fn('COUNT',col('ClassPackageOrder.id')),'count'],[fn('SUM',literal('`ClassPackageOrder`.`amount`-`ClassPackageOrder`.`refundedAmount`')),'net']],
    where:{status:['paid','partially_refunded','pending']},group:['ClassPackageOrder.status','ClassPackageOrder.currency'],raw:true});
  const paid=rows.filter(r=>r.status!=='pending');const totals={};
  for(const r of paid)totals[r.currency]=(totals[r.currency]||0)+Number(r.net);
  const count=list=>list.reduce((n,r)=>n+Number(r.count),0);
  return {paid:count(paid),pending:count(rows.filter(r=>r.status==='pending')),totals:Object.entries(totals).sort(([a],[b])=>a.localeCompare(b)).map(([currency,amount])=>({currency,amount}))};
}
router.get('/teacher/class-sales',...secure,requireFeature('class_packages'),wrap(async(req,res)=>{
  if(req.user.role!=='teacher')throw fail(403,'forbidden');
  const {before}=req.query;
  if(before!==undefined&&!validId(before))throw fail(400,'validation_failed');
  const pageSize=50;
  const include=[
    {association:'offer',where:{teacherId:req.user.id},attributes:['snapshot','sessionsCount','minutesPerSession','status']},
    {association:'buyer',attributes:['name']}
  ];
  const rows=await Order.findAll({where:before===undefined?{}:{id:{[Op.lt]:Number(before)}},include,order:[['id','DESC']],limit:pageSize+1});
  const view=o=>({...checkout.present(o),createdAt:o.createdAt,buyerName:o.buyer?.name??null,
    nameEn:o.offer.snapshot.nameEn,nameEs:o.offer.snapshot.nameEs,sessionsCount:o.offer.sessionsCount,minutesPerSession:o.offer.minutesPerSession,canConfirm:payoneer.confirmable(o,o.offer)});
  const items=rows.slice(0,pageSize).map(view);
  // Pagos de Payoneer que esperan algo de la docente: van aparte para que no se pierdan entre las ventas anteriores.
  const waiting=before===undefined?(await Order.findAll({where:{provider:'payoneer',status:'pending'},include,order:[['id','ASC']],limit:100})).map(view):undefined;
  res.json({items,waiting,next:rows.length>pageSize?items.at(-1).id:null,...(before===undefined?{summary:await salesSummary(req.user.id)}:{})});
}));
router.get('/admin/class-payments',...secure,requirePermission('class_payments.review'),wrap(async(req,res)=>{
  const status=req.query.status||'paid_needs_review';if(!['paid_needs_review','paid','refunded','partially_refunded','pending','failed'].includes(status))throw fail(400,'validation_failed');
  const items=await Order.findAll({where:{status},order:[['id','DESC']],limit:200});
  const purchases=new Map((await Purchase.findAll({where:{orderId:items.map(o=>o.id)}})).map(p=>[p.orderId,p]));
  const events=await Event.findAll({where:{outcome:'needs_review'},order:[['id','DESC']],limit:200});
  res.json({items:items.map(o=>({...checkout.present(o),reportedAmount:o.reportedAmount,reportedCurrency:o.reportedCurrency,providerTransactionId:o.providerTransactionId,providerProductId:o.providerProductId,providerOfferCode:o.providerOfferCode,...purchaseView(purchases.get(o.id))})),events:events.map(e=>({id:Number(e.id),orderId:e.orderId,eventType:e.eventType,payload:e.payload,outcome:e.outcome,createdAt:e.createdAt}))});
}));
router.get('/admin/class-provider',...secure,requirePermission('class_provider.verify','class_payments.review'),wrap(async(req,res)=>res.json(await provider.status())));
router.post('/admin/class-provider/verify',...secure,requirePermission('class_provider.verify'),wrap(async(req,res)=>res.json(await provider.verify(req.user,req.body))));
router.post('/admin/class-provider/revoke',...secure,requirePermission('class_provider.verify'),wrap(async(req,res)=>res.json(await provider.revoke(req.user,req.body))));
router.post('/admin/class-payments/:orderId/resolve',...secure,requirePermission('class_payments.review'),wrap(async(req,res)=>res.json(await review.resolve(req.user,req.params.orderId,req.body))));
const JOB_TOPICS=['payment.refund','review.class_payment','review.package_refund','review.incomplete_group','review.refunded_with_reservations','email.purchase_confirmed','email.payoneer'];
router.get('/admin/class-payment-jobs',...secure,requirePermission('class_payments.review'),wrap(async(req,res)=>{
  const jobs=await OutboxJob.findAll({where:{topic:JOB_TOPICS,[require('sequelize').Op.or]:[{status:['pending','running','failed']},{topic:{[require('sequelize').Op.like]:'review.%'},status:'done'}]},order:[['id','DESC']],limit:200});
  const closed=await AuditLog.findAll({where:{action:'payment.attention_resolved',entityType:'outbox_jobs',entityId:jobs.map(j=>Number(j.id))},attributes:['entityId']});
  // `aggregateId` es una compra o una orden según `aggregateType`; la pantalla debe nombrar cada cosa por lo que es (D3-DIN-06).
  const open=jobs.filter(j=>!closed.some(a=>a.entityId===Number(j.id)));
  const orderIds=[...new Set(open.filter(j=>j.aggregateType==='class_package_orders').map(j=>Number(j.aggregateId)))];
  const purchaseIdsOf=j=>j.aggregateType==='class_package_purchases'?[Number(j.aggregateId)]:(j.payload?.purchaseIds||[]).map(Number);
  const wantedPurchases=[...new Set(open.flatMap(purchaseIdsOf))];
  const purchases=await Purchase.findAll({where:{[require('sequelize').Op.or]:[{id:wantedPurchases},{orderId:orderIds}]},attributes:['id','orderId','buyerId']});
  const buyers=new Map((await require('../models').User.findAll({where:{id:[...new Set(purchases.map(p=>p.buyerId))]},attributes:['id','name']})).map(u=>[u.id,u.name]));
  res.json(open.map(j=>{
    const related=j.aggregateType==='class_package_orders'?purchases.filter(p=>Number(p.orderId)===Number(j.aggregateId)):purchases.filter(p=>purchaseIdsOf(j).includes(Number(p.id)));
    return {id:Number(j.id),topic:j.topic,aggregateType:j.aggregateType,aggregateId:j.aggregateId,orderId:j.aggregateType==='class_package_orders'?Number(j.aggregateId):null,purchaseIds:related.map(p=>Number(p.id)),buyerNames:[...new Set(related.map(p=>buyers.get(p.buyerId)).filter(Boolean))],status:j.topic.startsWith('review.')&&j.status==='done'?'attention':j.status,attempts:j.attempts,lastError:j.lastError,runAt:j.runAt};
  }));
}));
router.post('/admin/class-payment-jobs/:id/acknowledge',...secure,requirePermission('class_payments.review'),wrap(async(req,res)=>{
  if(!require('../services/legalDocuments').validId(req.params.id)||!require('../services/legalDocuments').only(req.body,['reason'])||typeof req.body.reason!=='string'||!req.body.reason.trim()||req.body.reason.length>500)throw fail(400,'validation_failed');
  const job=await OutboxJob.findByPk(req.params.id);if(!job||!JOB_TOPICS.includes(job.topic)||!job.topic.startsWith('review.'))throw fail(404,'not_found');
  await AuditLog.create({actorId:req.user.id,action:'payment.attention_resolved',entityType:'outbox_jobs',entityId:Number(job.id),reason:req.body.reason.trim()});res.json({acknowledged:true});
}));
router.post('/admin/class-payment-jobs/:id/retry',...secure,requirePermission('class_payments.review'),wrap(async(req,res)=>{
  if(!require('../services/legalDocuments').validId(req.params.id)||!require('../services/legalDocuments').only(req.body,['reason'])||typeof req.body.reason!=='string'||!req.body.reason.trim()||req.body.reason.length>500)throw fail(400,'validation_failed');
  await require('../config/database').transaction(async transaction=>{
    const job=await OutboxJob.findByPk(req.params.id,{transaction,lock:transaction.LOCK.UPDATE});
    if(!job||!JOB_TOPICS.includes(job.topic))throw fail(404,'not_found');if(job.status!=='failed')throw fail(409,'version_conflict');
    await job.update({status:'pending',attempts:0,runAt:new Date(),lastError:null},{transaction});
    await AuditLog.create({actorId:req.user.id,action:'payment.job_retry',entityType:'outbox_jobs',entityId:Number(job.id),reason:req.body.reason.trim()},{transaction});
  });res.json({retried:true});
}));
router.post('/admin/class-payments/:orderId/fake-refund-complete',...secure,requirePermission('class_payments.review'),wrap(async(req,res)=>{
  if(!require('../services/legalDocuments').validId(req.params.orderId))throw fail(404,'not_found');
  const config=require('../config/payments');if(!config.fake())throw fail(404,'not_found');config.assertSafe();
  const job=await OutboxJob.findOne({where:{topic:'payment.refund',aggregateId:req.params.orderId,status:{[require('sequelize').Op.ne]:'cancelled'}},order:[['id','DESC']]});if(!job)throw fail(404,'not_found');
  await review.refund(job);res.json({confirmed:true});
}));
module.exports=router;
