import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, switchMap, takeUntil } from 'rxjs';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { I18nService } from '../../core/i18n/i18n.service';
import { formatPackageValidity } from './package-validity';
import { ChatFormat } from '../chat/chat-format';
import { PackagesService } from './packages.service';
import { ClassOffer, ClassOrder, ClassPurchase, CheckoutState } from './packages.model';
import { EXPECTATION_FIELDS } from '../legal/legal.model';
import { LegalConsentComponent } from '../legal/legal-consent/legal-consent.component';
import { consentFor } from '../legal/legal.service';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { AuthService } from '../../core/services/auth.service';
import { presentInstant } from '../../core/time/class-time';
import { firstName, packageTitle, shortMoney } from './package-text';
import { Perk, PerkListComponent } from './perk-list.component';
import { TeacherPhotoComponent } from './teacher-photo.component';
import { OfferTrackingComponent } from './offer-tracking.component';
import { NgTemplateOutlet } from '@angular/common';
import { toastFrom } from '../../core/services/toast.service';
@Component({selector:'app-offer-detail',standalone:true,imports:[RouterLink,TranslatePipe,LegalConsentComponent,IconComponent,PerkListComponent,TeacherPhotoComponent,OfferTrackingComponent,NgTemplateOutlet],templateUrl:'./offer-detail.component.html',styleUrl:'./offer-detail.component.scss'})
export class OfferDetailComponent implements OnInit {
  constructor() { toastFrom(() => this.error()); }
  readonly api=inject(PackagesService); readonly i18n=inject(I18nService); readonly fmt=inject(ChatFormat);
  private route=inject(ActivatedRoute); private destroyRef=inject(DestroyRef);private document=inject(DOCUMENT);
  readonly fields=EXPECTATION_FIELDS; offer=signal<ClassOffer|null>(null);order=signal<ClassOrder|null>(null);purchaseId=signal<number|null>(null);
  private failure=signal<unknown>(null);error=computed(()=>this.failure()?this.api.error(this.failure()):'');
  readonly name=computed(()=>{const o=this.offer();return o?(this.i18n.locale()==='es'?o.snapshot.nameEs:o.snapshot.nameEn):'';});
  readonly documents=computed(()=>(this.offer()?.snapshot.legalDocuments||[]).map(d=>({documentKey:d.documentKey,version:d.version,title:d.content[this.i18n.locale()].title})));
  readonly needsConsent=computed(()=>this.documents().some(d=>d.documentKey!=='privacy'));
  readonly policyDetails = computed(() => {
    const policy = this.offer()?.snapshot.policy;
    return policy && ['freeCancelHours','maxPauseHours','maxPauses','refundWindowHours'].every(key => Number.isFinite(policy[key as keyof typeof policy])) ? policy : null;
  });
  readonly versionsAvailable = computed(() => Number.isInteger(this.offer()?.snapshot.templateVersion) && Number.isInteger(this.offer()?.snapshot.policyVersion));
  readonly conditionsComplete = computed(() => !!this.policyDetails() && this.versionsAvailable() && Number.isFinite(this.offer()?.snapshot.validityHours));
  readonly expectationEntries = computed(() => {
    const expectations = this.offer()?.snapshot.expectations;
    const locale = this.i18n.locale();
    return this.fields.flatMap(field => {
      const own = expectations?.[locale]?.[field]?.trim();
      const fallback = expectations?.[locale === 'es' ? 'en' : 'es']?.[field]?.trim();
      const text = own || (fallback ? `${fallback} [${locale === 'es' ? 'EN' : 'ES'}]` : '');
      return text ? [{ field, text }] : [];
    });
  });
  readonly payable=computed(()=>Boolean(this.offer()?.canCheckout&&['sent','checkout_pending'].includes(this.offer()!.status)&&(!this.order()||['pending','failed'].includes(this.order()!.status))));
  /** La etiqueta sigue al pago: «Pago pendiente» tras ir a pagar y «Pago en revisión» cuando se recibió con diferencias (D3-DIN-16). */
  readonly statusKey=computed(()=>{const o=this.offer();if(!o)return '';const status=this.order()?.status;return status==='paid_needs_review'?'packages.offer.status.under_review':o.status==='sent'&&status==='pending'?'packages.offer.status.checkout_pending':`packages.offer.status.${o.status}`;});
  /** La compra, para la pantalla de «¡Listo!»: `undefined` mientras se lee y `null` si no se pudo. */
  readonly purchase=signal<ClassPurchase|null|undefined>(undefined);
  readonly paid=computed(()=>Boolean(this.offer()?.canCheckout&&this.offer()!.status==='paid'&&this.purchaseId()));
  /** La bienvenida es para una compra sin usar; después, esta página vuelve a ser el detalle de la oferta. */
  readonly welcome=computed(()=>{const p=this.purchase();return this.paid()&&p?.status==='active'&&p.balance.available===p.balance.granted?p:null;});
  private readonly auth=inject(AuthService);
  readonly title=computed(()=>{const o=this.offer();return o?packageTitle(this.i18n,o):'';});
  readonly teacherName=computed(()=>firstName(this.offer()?.snapshot.teacherName));
  readonly doneTitle=computed(()=>{const name=firstName(this.auth.currentUser()?.name);return this.i18n.t(name?'packages.shop.done':'packages.shop.doneNoName',{count:this.offer()?.sessionsCount??0,name});});
  /** Medio de pago elegido; si ya hay un pago abierto, el de ese pago. */
  private readonly chosen=signal<'hotmart'|'payoneer'|null>(null);
  readonly payoneerOrder=computed(()=>{const o=this.order();return o?.provider==='payoneer'&&o.status==='pending'?o:null;});
  /** Cómo se paga lo decide la docente; el alumno elige solo si ella lo dejó abierto. */
  readonly offered=computed(()=>this.offer()?.paymentMethod??'hotmart');
  readonly method=computed(()=>{const o=this.offered();return o!=='both'?o:this.chosen()??(this.payoneerOrder()?'payoneer':'hotmart');});
  readonly methods=['hotmart','payoneer'] as const;
  readonly reported=computed(()=>Boolean(this.payoneerOrder()?.buyerReportedAt));
  choose(method:'hotmart'|'payoneer'){if(!this.busy())this.chosen.set(method);}
  report(){const o=this.offer();if(!o||!this.payoneerOrder()?.payoneerUrl||this.busy())return;this.busy.set(true);this.failure.set(null);
    this.api.payoneerReported(o.id).pipe(takeUntil(this.routeChanges),takeUntilDestroyed(this.destroyRef)).subscribe({next:order=>{this.order.set(order);this.busy.set(false);},error:e=>{this.failure.set(e);this.busy.set(false);this.reload();}});}
  readonly perks=computed<Perk[]>(()=>{
    const o=this.offer();if(!o)return [];
    const perk=(icon:string,key:string,params:Record<string,string>={}):Perk=>({icon,title:this.i18n.t('packages.shop.'+key,{count:o.sessionsCount,...params}),text:this.i18n.t(`packages.shop.${key}Text`,{count:o.sessionsCount})});
    const by=this.offered(),name=this.teacherName(),kind=by==='both'?'Both':'Payoneer';
    const pay=by==='hotmart'?perk('credit-card','payOn'):{icon:'credit-card',title:this.i18n.t('packages.payoneer.payOn'+kind),text:this.i18n.t(`packages.payoneer.payOn${kind}Text`,{name})};
    const arrive=perk('package','arrive');if(by==='payoneer')arrive.text=this.i18n.t('packages.payoneer.arriveText',{name});
    return [pay,arrive,...(Number.isFinite(o.snapshot.validityHours)?[perk('clock','validity',{period:this.validityLabel(o.snapshot.validityHours)})]:[])];
  });
  /** Sin nada que esperar ni reparar, el botón de actualizar solo distrae de pagar. */
  readonly refreshable=computed(()=>{const o=this.offer();return Boolean(o&&['draft','sent','checkout_pending'].includes(o.status)&&(!o.canCheckout||this.order()||!this.conditionsComplete()));});
  readonly statusShown=computed(()=>!(this.payable()&&!this.order()));
  money(amount:number,currency:string){return shortMoney(this.i18n,amount,currency);}
  moment(value:string){try{return presentInstant(value,this.fmt.timeZone(),this.i18n.locale());}catch{return null;}}
  accepted=signal(false);busy=signal(false);private key=crypto.randomUUID();private routeChanges=new Subject<void>();
  ngOnInit(){this.route.paramMap.pipe(switchMap(p=>{this.routeChanges.next();this.busy.set(false);this.failure.set(null);this.offer.set(null);this.order.set(null);this.purchaseId.set(null);this.purchase.set(undefined);this.accepted.set(false);this.chosen.set(null);this.key=crypto.randomUUID();return this.api.offer(Number(p.get('id')));}),takeUntilDestroyed(this.destroyRef)).subscribe({next:o=>{this.offer.set(o);if(o.canCheckout)this.loadState(o.id);},error:e=>this.failure.set(e)});}
  instant(value:string){return this.i18n.formatInstant(value,this.fmt.timeZone());}
  private loadState(id:number){this.api.checkoutState(id).pipe(takeUntil(this.routeChanges),takeUntilDestroyed(this.destroyRef)).subscribe({next:s=>this.apply(s),error:e=>this.failure.set(e)});}
  private apply(s:CheckoutState){if(s.offer.id!==this.offer()?.id)return;this.offer.update(o=>({...s.offer,canCheckout:s.offer.canCheckout??o?.canCheckout,teacher:s.offer.teacher??o?.teacher}));this.order.set(s.order);this.purchaseId.set(s.purchaseId);
    if(this.paid()&&!this.purchase())this.api.purchase(s.purchaseId!).pipe(takeUntil(this.routeChanges),takeUntilDestroyed(this.destroyRef)).subscribe({next:p=>this.purchase.set(p),error:()=>this.purchase.set(null)});}
  reload(){const o=this.offer();if(!o)return;if(o.canCheckout)this.loadState(o.id);else this.api.offer(o.id).pipe(takeUntil(this.routeChanges),takeUntilDestroyed(this.destroyRef)).subscribe({next:o=>this.offer.set(o),error:e=>this.failure.set(e)});}
  pay(){const o=this.offer();if(!o||!this.conditionsComplete()||!this.payable()||this.busy()||this.needsConsent()&&!this.accepted())return;this.busy.set(true);this.failure.set(null);
    const docs=o.snapshot.legalDocuments;
    this.api.checkout(o.id,this.key,{locale:this.i18n.locale(),method:this.method(),...(this.needsConsent()?{legalConsent:consentFor(docs)}:{})}).pipe(takeUntil(this.routeChanges),takeUntilDestroyed(this.destroyRef)).subscribe({next:r=>{
      if(this.offer()?.id!==o.id)return;this.order.set(r.order);this.chosen.set(null);this.busy.set(false);if(r.order.status==='failed')this.key=crypto.randomUUID();
      if(r.order.provider==='hotmart'&&r.order.status==='pending'&&r.checkoutUrl){const url=new URL(r.checkoutUrl);if(url.protocol==='https:'&&url.hostname==='pay.hotmart.com')this.document.defaultView?.location.assign(url.toString());}
    },error:e=>{this.failure.set(e);this.busy.set(false);}});
  }
  completeFake(){const o=this.offer();if(!o||this.order()?.provider!=='fake'||this.busy())return;this.busy.set(true);this.failure.set(null);this.api.fakeComplete(o.id).pipe(takeUntil(this.routeChanges),takeUntilDestroyed(this.destroyRef)).subscribe({next:s=>{this.apply(s);this.busy.set(false);},error:e=>{this.failure.set(e);this.busy.set(false);}});}
  cancel(reason:string){const o=this.offer();if(!o||!o.canManage||!reason||this.busy())return;this.busy.set(true);this.api.cancelOffer(o.id,reason).pipe(takeUntil(this.routeChanges),takeUntilDestroyed(this.destroyRef)).subscribe({next:s=>{this.offer.set({...s,canManage:true,teacher:o.teacher,buyerName:o.buyerName});this.busy.set(false);},error:e=>{this.failure.set(e);this.busy.set(false);}});}
  validityLabel(hours: number) { return formatPackageValidity(this.i18n, hours); }
}
