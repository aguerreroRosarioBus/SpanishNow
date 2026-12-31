import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { I18nService } from '../../core/i18n/i18n.service';
import { formatPackageValidity } from './package-validity';
import { ChatService } from '../../core/services/chat.service';
import { ToastService } from '../../core/services/toast.service';
import { PackagesService } from './packages.service';
import { ClassCohort,CompleteTemplate,PaymentMethod,hasVersion } from './packages.model';
import { PaymentMethodComponent, paymentReady } from './payment-method.component';
import { firstName, packageTitle, shortMoney } from './package-text';
import { Perk, PerkListComponent } from './perk-list.component';
import { TeacherPhotoComponent } from './teacher-photo.component';
import { EXPECTATION_FIELDS } from '../legal/legal.model';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { toastFrom } from '../../core/services/toast.service';
@Component({
  selector: 'app-offer-create', standalone: true, imports: [RouterLink, TranslatePipe, IconComponent, PaymentMethodComponent, PerkListComponent, TeacherPhotoComponent],
  templateUrl: './offer-create.component.html', styleUrl: './offer-create.component.scss'
})
export class OfferCreateComponent implements OnInit {
  constructor() { toastFrom(() => this.error()); }
  private api=inject(PackagesService); private chat=inject(ChatService); private router=inject(Router);private toast=inject(ToastService);
  readonly i18n=inject(I18nService); readonly fields=EXPECTATION_FIELDS;
  readonly conversationId=Number(inject(ActivatedRoute).snapshot.queryParamMap.get('conversationId'));
  readonly replacesOfferId=Number(inject(ActivatedRoute).snapshot.queryParamMap.get('replacesOfferId'))||null;
  items=signal<CompleteTemplate[]>([]);incomplete=signal(0);selectedId=signal(0);selected=computed(()=>this.items().find(p=>p.id===this.selectedId()));
  readonly expectationEntries = computed(() => {
    const expectations = this.selected()?.current.expectations;
    const locale = this.i18n.locale();
    return this.fields.flatMap(field => {
      const own = expectations?.[locale]?.[field]?.trim();
      const fallback = expectations?.[locale === 'es' ? 'en' : 'es']?.[field]?.trim();
      const text = own || (fallback ? `${fallback} [${locale === 'es' ? 'EN' : 'ES'}]` : '');
      return text ? [{ field, text }] : [];
    });
  });
  recipient=signal('');busy=signal(false);loaded=signal(false);private failure=signal<unknown>(null);error=computed(()=>this.failure()?this.api.error(this.failure()):'');
  readonly cohortId=Number(inject(ActivatedRoute).snapshot.queryParamMap.get('cohortId'))||null;
  private cohort:ClassCohort|null=null;private buyerId=0;private key='';private sent='';
  /** Con Payoneer apagado no se pregunta nada: se paga en Hotmart. */
  readonly payoneer=signal(false);readonly method=signal<PaymentMethod>('hotmart');readonly payoneerUrl=signal('');
  readonly ready=computed(()=>!this.payoneer()||paymentReady(this.method(),this.payoneerUrl()));
  readonly buyer=computed(()=>firstName(this.recipient()));
  price(p:CompleteTemplate){return shortMoney(this.i18n,p.current.priceAmount,p.current.currency);}
  title(p:CompleteTemplate){return packageTitle(this.i18n,p.current);}
  /** Dos paquetes con las mismas clases se distinguen por el nombre que les puso la docente. */
  detail(p:CompleteTemplate){
    const lasts=this.i18n.t('packages.shop.validity',{count:p.current.sessionsCount,period:this.validityLabel(p.current.validityHours)});
    return this.items().some(other=>other.id!==p.id&&this.title(other)===this.title(p))?`${this.name(p)} · ${lasts}`:lasts;
  }
  readonly perks=computed<Perk[]>(()=>{
    const p=this.selected();if(!p)return [];
    const count=p.current.sessionsCount,rules=p.policy?.rules,t=(key:string,params={})=>this.i18n.t(key,{count,...params});
    return [
      {icon:'package',title:this.title(p),text:t(p.current.modality==='group'?'packages.shop.group':'packages.shop.individual')},
      {icon:'clock',title:t('packages.shop.validity',{period:this.validityLabel(p.current.validityHours)}),text:t('packages.shop.validityText')},
      ...(rules?.refundWindowHours&&rules.refundMode==='full_unused_then_review'?[{icon:'rotate-ccw',title:t('packages.shop.refund',{period:this.validityLabel(rules.refundWindowHours)}),text:t('packages.send.refundText')}]:[])
    ];
  });
  ngOnInit(){
    // D-05: una oferta nace en una conversación; sin ella no hay a quién ofrecérsela.
    if(!this.conversationId){this.toast.info(this.i18n.t('packages.ui.offerNeedsConversation'));void this.router.navigate(['/messages'],{replaceUrl:true});return;}
    this.reload();
  }
  reload(){this.busy.set(true);this.failure.set(null);forkJoin({settings:this.api.settings(),items:this.api.list(),conversation:this.chat.get(this.conversationId),cohort:this.cohortId?this.api.group(this.cohortId):of(null)}).subscribe({next:r=>{this.payoneer.set(Boolean(r.settings.payoneerEnabled));this.cohort=r.cohort;this.buyerId=r.conversation.counterpart.id;this.incomplete.set(r.items.filter(p=>!hasVersion(p)).length);this.items.set(r.items.filter(hasVersion).filter(p=>p.status==='active' && (r.cohort?p.current.id===r.cohort.templateVersionId:p.current.modality==='individual')));this.recipient.set(r.conversation.counterpart.name);this.loaded.set(true);this.busy.set(false);if(r.cohort&&this.items().length)this.select(this.items()[0].id);},error:e=>{this.busy.set(false);this.failure.set(e);}});}
  name(p:CompleteTemplate){return this.i18n.locale()==='es'?p.current.nameEs:p.current.nameEn;}
  select(id:number){this.selectedId.set(id);this.sent='';const saved=this.selected()?.payment;this.method.set(saved?.method??'hotmart');this.payoneerUrl.set(saved&&!saved.stale?saved.url??'':'');}
  send(){const p=this.selected();if(!p || this.busy() || !this.ready())return;this.busy.set(true);this.failure.set(null);
    const body={templateVersionId:p.current.id,...(this.cohort?{cohortId:this.cohort.id,beneficiaryIds:p.current.billing==='per_group'?this.cohort.members!.map(m=>m.userId):[this.buyerId]}:{}),
      ...(this.payoneer()?{paymentMethod:this.method(),...(this.method()==='hotmart'?{}:{payoneerUrl:this.payoneerUrl().trim()})}:{})};
    // Reintentar lo mismo conserva la clave; si cambió algo, es otro envío.
    const content=JSON.stringify(body);if(content!==this.sent){this.sent=content;this.key=crypto.randomUUID();}
    const request=this.replacesOfferId?this.api.replaceOffer(this.replacesOfferId,body,this.key):this.api.sendOffer(this.conversationId,body,this.key);
    request.subscribe({next:o=>void this.router.navigate(['/class-offers',o.id]),error:e=>{this.busy.set(false);this.failure.set(e);}});
  }
  validityLabel(hours: number) { return formatPackageValidity(this.i18n, hours); }
}
