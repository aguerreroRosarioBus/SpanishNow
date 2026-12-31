const {randomBytes}=require('crypto');
const sequelize=require('../config/database');
const {User,Conversation,ClassPackageOrder:Order,ClassOffer:Offer,ClassPackagePurchase:Purchase,ClassCohort:Cohort}=require('../models');
const payments=require('../config/payments');
const offers=require('./classOffers');
const legal=require('./legalDocuments');
const {fail,invalid,persistedSecond}=legal;
const present=order=>order?{id:order.id,offerId:order.offerId,provider:order.provider,status:order.status,amount:order.amount,currency:order.currency,paidAt:order.paidAt,refundedAt:order.refundedAt,refundedAmount:order.refundedAmount,checkoutExpiresAt:order.checkoutExpiresAt??null,reviewReason:order.reviewReason,...(order.provider==='payoneer'?{payoneerUrl:order.payoneerUrl??null,buyerReportedAt:order.buyerReportedAt??null}:{})}:null;
function checkoutUrl(offer,order,user){
  if(order.provider==='payoneer')return null; // el link está en la orden y puede tardar: lo manda la docente
  if(order.provider==='fake')return `${payments.frontendUrl()}/class-offers/${offer.id}?checkout=fake`;
  const url=new URL(offer.snapshot.hotmartCheckoutUrl);
  url.searchParams.set('off',offer.hotmartOfferCode);url.searchParams.set('sck',order.checkoutRef);
  url.searchParams.set('email',user.email);if(user.name)url.searchParams.set('name',user.name);
  return url.toString();
}
async function buyerOffer(user,id,options={}){
  const offer=await offers.load(user,id,options);
  if(offer.buyerId!==user.id)throw fail(404,'not_found');return offer;
}
async function status(user,id){
  const offer=await buyerOffer(user,id);
  const order=await Order.findOne({where:{offerId:offer.id,buyerId:user.id},order:[['id','DESC']]});
  const purchase=await Purchase.findOne({where:{offerId:offer.id},attributes:['id']});
  // Con un pago de Payoneer avisado la oferta sigue abierta aunque haya pasado su fecha, hasta que la docente responda.
  const held=order?.status==='pending'&&order.buyerReportedAt?{status:offer.status}:{};
  return {offer:{...offers.present(offer),...held,canCheckout:true,canManage:false},order:present(order),purchaseId:purchase?.id||null};
}
async function start(user,id,idempotencyKey,body={}){
  offers.key(idempotencyKey);
  if(body.method!==undefined&&!['hotmart','payoneer'].includes(body.method))throw invalid(['method']);
  const provider=body.method==='payoneer'?'payoneer':payments.fake()?'fake':'hotmart';
  const ref=await buyerOffer(user,id);
  payments.assertSafe();
  return sequelize.transaction(async transaction=>{
    await offers.teacherSettings(ref.teacherId,transaction,{selling:true});
    await Conversation.findByPk(ref.conversationId,{transaction,lock:transaction.LOCK.UPDATE});
    const offer=await buyerOffer(user,id,{transaction,lock:transaction.LOCK.UPDATE});
    // También serializa una clave reutilizada por el mismo comprador entre ofertas/docentes distintos.
    await User.findByPk(user.id,{transaction,lock:transaction.LOCK.UPDATE});
    const payoneer=require('./classPayoneer');
    if(provider==='payoneer'&&!await payoneer.enabled(offer.teacherId,transaction))throw fail(409,'payoneer_unavailable');
    const hotmartConnectionId=provider==='payoneer'?null:await require('./classPackageProvider').assertSelling({teacherId:offer.teacherId,transaction});
    const prior=await Order.findOne({where:{buyerId:user.id,idempotencyKey},order:[['id','DESC']],transaction});
    if(prior&&prior.offerId!==offer.id)throw fail(409,'operation_key_conflict');
    // Un intento fallido o vencido no bloquea otro: la misma clave puede abrir un link nuevo mientras la oferta siga vigente.
    if(prior&&prior.status!=='pending'&&prior.status!=='failed')return {order:present(prior),checkoutUrl:null};
    if(offer.expiresAt<=new Date())throw fail(409,'offer_expired');
    if(!['sent','checkout_pending'].includes(offer.status))throw fail(409,'offer_not_payable');
    if(await Order.findOne({where:{offerId:offer.id,status:['paid','paid_needs_review','partially_refunded','refunded']},transaction}))throw fail(409,'offer_not_payable');
    if(offer.cohortId){
      const cohort=await Cohort.findByPk(offer.cohortId,{transaction});
      if(!cohort||!['forming','ready'].includes(cohort.status)||cohort.formingDeadlineAt<=new Date())throw fail(409,'group_incomplete');
    }
    const now=new Date();
    let existing=await Order.findOne({where:{offerId:offer.id,status:'pending'},transaction,lock:transaction.LOCK.UPDATE});
    // Link vencido: se cierra el intento (un pago posterior queda en revisión manual) y se abre uno nuevo con otra referencia.
    if(existing?.checkoutExpiresAt&&existing.checkoutExpiresAt<=now){await existing.update({status:'failed',failedAt:persistedSecond(now),reviewReason:'checkout_link_expired'},{transaction});existing=null;}
    // Cambio de medio de pago: se cierra el intento anterior (un pago que llegue igual queda en revisión). Con un pago de Payoneer
    // ya avisado no se cambia: el alumno podría pagar dos veces.
    if(existing?.buyerReportedAt&&existing.provider!==provider)throw fail(409,'payoneer_payment_reported');
    const change=existing&&existing.provider!==provider?existing:null;
    const docs=offer.snapshot.legalDocuments||[];const contractual=docs.filter(d=>d.documentKey!=='privacy');
    const locale=body.locale||user.locale||'en';legal.validateConsent(body.legalConsent,contractual,locale);
    if(change){await change.update({status:'failed',failedAt:persistedSecond(now),reviewReason:'payment_method_changed'},{transaction});existing=null;}
    const order=existing||await Order.create({offerId:offer.id,buyerId:user.id,amount:offer.amount,currency:offer.currency,provider,hotmartConnectionId,...(provider==='payoneer'?{payoneerUrl:await payoneer.fixedUrl(offer,transaction)}:{}),status:'pending',checkoutRef:randomBytes(16).toString('hex'),idempotencyKey,checkoutExpiresAt:provider==='payoneer'?null:new Date(Math.min(now.getTime()+payments.checkoutLinkTtlMinutes()*60000,offer.expiresAt.getTime()))},{transaction});
    if(!existing&&provider==='payoneer'&&!order.payoneerUrl)await payoneer.notify('requested',order,offer,transaction);
    await legal.recordAcceptances(user.id,docs,{locale,context:'checkout',contextType:'class_offer',contextId:offer.id,transaction});
    await offer.update({status:'checkout_pending'},{transaction});
    return {order:present(order),checkoutUrl:checkoutUrl(offer,order,user)};
  });
}
function fakeBody(order,offer,event='PURCHASE_APPROVED',eventId=`fake-package-${order.id}-approved`){
  const digits=new Intl.NumberFormat('en',{style:'currency',currency:order.currency}).resolvedOptions().maximumFractionDigits;
  return {id:eventId,event,version:'2.0.0',creation_date:Date.now(),data:{product:{id:offer.hotmartProductId},buyer:{email:'fictional-buyer@fake.invalid'},purchase:{transaction:`FAKE-PACKAGE-${order.id}`,status:event==='PURCHASE_REFUNDED'?'REFUNDED':'APPROVED',approved_date:Date.now(),price:{value:order.amount/10**digits,currency_value:order.currency},offer:{code:offer.hotmartOfferCode},origin:{sck:order.checkoutRef}}}};
}
async function completeFake(user,id){
  if(!payments.fake())throw fail(404,'not_found');payments.assertSafe();
  const offer=await buyerOffer(user,id);
  const order=await Order.findOne({where:{offerId:offer.id,buyerId:user.id,provider:'fake'},order:[['id','DESC']]});
  if(!order)throw fail(404,'not_found');
  if(order.status==='pending'&&order.checkoutExpiresAt&&order.checkoutExpiresAt<=new Date())throw fail(409,'checkout_link_expired');
  const body=fakeBody(order,offer);
  body.data.buyer.email=user.email;
  await require('./classPayments').handleEvent(body,{provider:'fake'});
  return status(user,id);
}
module.exports={present,buyerOffer,status,start,fakeBody,completeFake};
