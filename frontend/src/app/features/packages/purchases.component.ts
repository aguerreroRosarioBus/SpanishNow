import { IconComponent } from '../../shared/components/icon/icon.component';
import { LoadErrorComponent } from '../../shared/components/load-error/load-error.component';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state.component';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Observable, Subscription } from 'rxjs';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { I18nService } from '../../core/i18n/i18n.service';
import { AuthService } from '../../core/services/auth.service';
import { ChatFormat } from '../chat/chat-format';
import { PackagesService } from './packages.service';
import { RefundRequestComponent } from './refund-request.component';
import { ClassPurchase } from './packages.model';
import { presentInstant } from '../../core/time/class-time';
import { PackageOrientationComponent } from './package-orientation.component';
import { formatPackageValidity } from './package-validity';
import { isClosedPurchase, purchaseStatusKey, purchaseTone, refundKind } from './purchase-state';
import { ClassDialsComponent, classStates } from './class-dials.component';
import { TeacherPhotoComponent } from './teacher-photo.component';
import { firstName, packageTitle } from './package-text';
import { toastFrom } from '../../core/services/toast.service';
@Component({selector:'app-class-purchases',standalone:true,imports:[ClassDialsComponent, TeacherPhotoComponent, IconComponent, EmptyStateComponent, LoadErrorComponent, FormsModule,RouterLink,TranslatePipe,RefundRequestComponent,PackageOrientationComponent],styleUrl:'./purchases.component.scss',templateUrl:'./purchases.component.html'})
export class PurchasesComponent implements OnInit{
  constructor() { toastFrom(() => this.error()); }
  private api=inject(PackagesService);readonly i18n=inject(I18nService);readonly fmt=inject(ChatFormat);readonly auth=inject(AuthService);
  readonly route=inject(ActivatedRoute);private router=inject(Router);private destroy=inject(DestroyRef);private requests=new Subscription();
  readonly teacher=this.route.snapshot.data['teacher']===true;id=0;
  search=signal(''); statusFilter=signal('all');
  readonly purchaseStatuses=['active','paused','exhausted','expired','cancelled'];
  visibleItems=computed(()=>{
    const query=this.search().trim().toLocaleLowerCase(this.i18n.intlLocale());
    const status=this.statusFilter();
    return this.items().filter(p=>(!query || [p.buyerName,this.name(p),p.snapshot.teacherName].some(v=>v?.toLocaleLowerCase(this.i18n.intlLocale()).includes(query))) && (status==='all'||status==='available' ? status==='all'||p.status==='active'&&p.balance.available>0 : p.status===status))
      .slice().sort((a,b)=>Number(b.status==='active'&&b.balance.available>0)-Number(a.status==='active'&&a.balance.available>0)||Date.parse(a.expiresAt)-Date.parse(b.expiresAt)||a.id-b.id);
  });
  items=signal<ClassPurchase[]>([]);busy=signal(false);cancelId=signal(0);pauseId=signal(0);blocked=signal<{id:number;count:number;sessions:{id:number;startsAt:string;status:string}[]}|null>(null);reason=signal('');private failure=signal<unknown>(null);error=computed(()=>this.failure()?this.api.error(this.failure()):'');
  ngOnInit(){this.destroy.onDestroy(()=>this.requests.unsubscribe());this.route.paramMap.pipe(takeUntilDestroyed(this.destroy)).subscribe(p=>{this.requests.unsubscribe();this.requests=new Subscription();this.id=Number(p.get('id'))||0;this.items.set([]);this.cancelId.set(0);this.pauseId.set(0);this.blocked.set(null);this.reason.set('');this.read();});}
  read(){this.busy.set(true);this.failure.set(null);if(this.id)this.watch(this.api.purchase(this.id),p=>{this.items.set([p]);this.busy.set(false);});else this.watch(this.api.purchases(this.teacher),p=>{this.items.set(p);this.busy.set(false);});}
  tone(status:string){return status==='active'?'success':status==='paused'?'warning':status==='cancelled'?'danger':'neutral';}
  inactive(p:ClassPurchase){return p.status==='expired'||isClosedPurchase(p);}
  readonly refundKind=refundKind;
  stateKey(p:ClassPurchase){return purchaseStatusKey(p);}
  stateTone(p:ClassPurchase){return purchaseTone(p);}
  /** Compra cerrada (cancelada o con reembolso aprobado o hecho): se explica en una frase en lugar de mostrar saldo y vencimiento como si valieran (D3-DIN-04). */
  closedNote(p:ClassPurchase){
    if(!isClosedPurchase(p))return '';const kind=refundKind(p);
    if(kind==='refunded')return this.i18n.t('packages.purchase.closedRefunded',{amount:this.i18n.formatMoney(p.refund?.refundedAmount||p.refund?.amount||0,p.refund?.currency||'USD')});
    if(kind==='processing')return this.i18n.t('packages.purchase.closedProcessing',{amount:this.i18n.formatMoney(p.refund?.amount||0,p.refund?.currency||'USD')});
    return this.i18n.t('packages.purchase.closedCancelled');
  }
  /** Créditos sumados o restados a mano: se muestran aparte de lo comprado (D3-DIN-09). */
  adjustNote(p:ClassPurchase){const n=p.adjustedUnits||0;return n>0?this.i18n.t('packages.purchase.adjustedUp',{count:n}):n<0?this.i18n.t('packages.purchase.adjustedDown',{count:-n}):'';}
  ledgerText(e:NonNullable<ClassPurchase['ledger']>[number]){
    if(e.operation==='adjust'){const kind=e.fromBucket==='none'?'add':e.toBucket==='none'?'remove':'restore';return this.i18n.t('packages.ledger.adjust_'+kind,{units:e.units});}
    return this.i18n.t('packages.ledger.'+e.operation)+': '+e.units;
  }
  states(p:ClassPurchase){return classStates(p.balance);}
  /** «1 usada, 1 reservada, 2 por agendar»: usadas y por agendar siempre; el resto, solo si hay. */
  progress(p:ClassPurchase){const b=p.balance;return ([['used',b.consumed],['reserved',b.reserved],['available',b.available],['expired',b.expired],['refunded',b.refunded]] as const)
    .filter(([key,count])=>count>0||key==='used'||key==='available').map(([key,count])=>this.i18n.t('packages.shop.count.'+key,{count})).join(', ');}
  /** Lo primero que quiere saber el alumno: cuántas clases le quedan o qué pasó con el paquete. */
  headline(p:ClassPurchase){
    const t=(key:string,params={})=>this.i18n.t('packages.shop.'+key,params);
    if(isClosedPurchase(p))return packageTitle(this.i18n,this.bought(p));
    if(p.status==='paused')return t('pausedPackage');if(p.status==='expired')return t('expired');
    if(p.balance.available>0)return t('left',{count:p.balance.available});
    return t(p.balance.reserved>0?'allBooked':'allUsed');
  }
  summary(p:ClassPurchase){
    const title=packageTitle(this.i18n,this.bought(p)),name=firstName(p.snapshot.teacherName);
    return name?this.i18n.t('packages.shop.withTeacher',{title,name}):title+'.';
  }
  shortTitle(p:ClassPurchase){return this.i18n.t('packages.shop.shortTitle',{count:p.snapshot.sessionsCount,minutes:p.minutesPerSession});}
  private bought(p:ClassPurchase){return {sessionsCount:p.snapshot.sessionsCount,minutesPerSession:p.minutesPerSession};}
  /** «Activo» no agrega nada: la etiqueta aparece cuando hay algo distinto que saber. */
  badge(p:ClassPurchase){return p.status!=='active'||isClosedPurchase(p);}
  /** Instante del vencimiento: fecha compacta y, aparte, hora exacta con zona IANA y desplazamiento (TZ-07). */
  expiry(p:ClassPurchase){try{return presentInstant(p.expiresAt,this.fmt.timeZone(),this.i18n.locale());}catch{return null;}}
  /** El vencimiento exacto (instante y zona) se muestra aparte; acá el plazo va en días cuando es múltiplo exacto de 24 h (TZ-16). */
  conditions(p:ClassPurchase){return this.i18n.t('packages.purchase.conditions',{count:p.snapshot.sessionsCount,minutes:p.minutesPerSession,seats:p.seatsCovered,period:formatPackageValidity(this.i18n,p.snapshot.validityHours)});}
  renewSuggested(p:ClassPurchase){return p.balance.available<=1||this.untilExpiry(p)<=168;}
  /** Una acción principal por tarjeta: coordinar o ver la agenda mientras haya saldo; si no, renovar (docente) o hablar con la docente (alumna). */
  primary(p:ClassPurchase):'schedule'|'other'{return p.status==='active'&&p.balance.available>0?'schedule':'other';}
  label(key:string,p:ClassPurchase){return this.i18n.t('packages.purchase.actionFor',{action:this.i18n.t(key),name:p.buyerName&&this.teacher?p.buyerName:this.name(p)});}
  name(p:ClassPurchase){return this.i18n.locale()==='es'?p.snapshot.nameEs:p.snapshot.nameEn;}
  instant(value:string){try{const t=presentInstant(value,this.fmt.timeZone(),this.i18n.locale());return t.day+' '+t.time;}catch{return '';}}
  untilExpiry(p:ClassPurchase){return (Date.parse(p.expiresAt)-Date.now())/3600000;}
  /** Horas que le quedan de pausa a la compra y cuándo se reanudaría sola si se pausara ahora (D3-DIN-14). */
  private pauseHoursLeft(p:ClassPurchase){return Math.max(0,p.snapshot.policy.maxPauseHours-(p.pausedHoursUsed||0));}
  pauseLimit(p:ClassPurchase){return formatPackageValidity(this.i18n,this.pauseHoursLeft(p));}
  private day(ms:number){try{const t=presentInstant(new Date(ms).toISOString(),this.fmt.timeZone(),this.i18n.locale());return t.day+' '+t.time;}catch{return '';}}
  pauseUntil(p:ClassPurchase){return this.day(Date.now()+this.pauseHoursLeft(p)*3600000);}
  pauseResume(p:ClassPurchase){return this.day(Date.parse(p.pausedAt||new Date().toISOString())+this.pauseHoursLeft(p)*3600000);}
  change(p:ClassPurchase,action:string){
    if(this.busy())return;this.busy.set(true);this.failure.set(null);this.blocked.set(null);
    this.requests.add(this.api.changePurchase(p,action,action==='cancel'?this.reason():undefined).subscribe({
      next:()=>{this.cancelId.set(0);this.pauseId.set(0);this.reason.set('');this.read();},
      error:e=>{
        const body=(e as {error?:{code?:string;params?:{sessions?:{id:number;startsAt:string;status:string}[];count?:number}}})?.error;
        // Lo que impide pausar o cancelar se dice junto a la tarjeta, con las sesiones a resolver (D3-DIN-15).
        if(body?.code==='sessions_pending_resolution')this.blocked.set({id:p.id,count:body.params?.count??0,sessions:body.params?.sessions??[]});else this.failure.set(e);
        this.busy.set(false);
      }}));
  }
  conversation(p:ClassPurchase,renew:boolean){if(this.busy())return;this.busy.set(true);this.watch(this.api.offer(p.offerId),o=>void this.router.navigate(renew?['/teacher/class-offers/new']:['/messages',o.conversationId],renew?{queryParams:{conversationId:o.conversationId}}:{}));}
  private watch<T>(source:Observable<T>,next:(r:T)=>void){this.requests.add(source.subscribe({next,error:e=>{this.failure.set(e);this.busy.set(false);}}));}
}
