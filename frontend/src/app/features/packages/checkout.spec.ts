import {TestBed} from '@angular/core/testing';
import {ActivatedRoute,convertToParamMap,provideRouter} from '@angular/router';
import {of,Subject,throwError} from 'rxjs';
import {OfferDetailComponent} from './offer-detail.component';
import {PackagesService} from './packages.service';
import {AuthService} from '../../core/services/auth.service';
import {ChatFormat} from '../chat/chat-format';
import {I18N_CATALOGS,I18nService} from '../../core/i18n/i18n.service';
import {PACKAGE_MESSAGES} from './packages.i18n';
import {LEGAL_SALES_MESSAGES} from '../legal/legal-messages';
const offer={id:10,conversationId:9,buyerId:4,canCheckout:true,amount:9000,currency:'USD',sessionsCount:4,minutesPerSession:50,seatsCovered:1,status:'sent',expiresAt:'2026-11-05T00:00:00Z',snapshot:{nameEn:'Four sessions',nameEs:'Cuatro sesiones',teacherName:'Docente ficticio',templateVersion:3,policyVersion:1,validityHours:2160,policy:{freeCancelHours:24,maxPauseHours:720,maxPauses:1,refundWindowHours:360,refundMode:'full_unused_then_review'},legalDocuments:[{documentKey:'terms',version:'3',content:{en:{title:'Terms',body:'text'},es:{title:'Términos',body:'texto'}}}]}};
function fixture(api:unknown){TestBed.configureTestingModule({imports:[OfferDetailComponent],providers:[provideRouter([]),{provide:I18N_CATALOGS,multi:true,useValue:PACKAGE_MESSAGES},{provide:I18N_CATALOGS,multi:true,useValue:LEGAL_SALES_MESSAGES},{provide:ActivatedRoute,useValue:{paramMap:of(convertToParamMap({id:'10'}))}},{provide:ChatFormat,useValue:{timeZone:()=> 'America/Argentina/Cordoba'}},{provide:AuthService,useValue:{currentUser:()=>({id:4,name:'Lucía Prueba'})}},{provide:PackagesService,useValue:api}]});const f=TestBed.createComponent(OfferDetailComponent);f.detectChanges();return f;}
const bought={id:77,status:'active',expiresAt:'2027-03-31T16:16:00Z',balance:{granted:4,available:4,reserved:0,consumed:0,expired:0,refunded:0}};
describe('checkout W05',()=>{
 it('una oferta incompleta no rompe la pantalla, no inventa versiones y no permite pagar',()=>{
   const checkout=vi.fn();
   const partial={...offer,snapshot:{...offer.snapshot,policy:undefined,templateVersion:undefined,policyVersion:undefined}};
   const f=fixture({offer:()=>of(partial),checkoutState:()=>of({offer:partial,order:null,purchaseId:null}),checkout,error:()=> 'Error'});
   TestBed.inject(I18nService).setLocale('es'); f.detectChanges();
   expect(f.nativeElement.querySelector('[data-testid="incomplete-offer"]')).toBeTruthy();
   expect(f.nativeElement.textContent).not.toContain('undefined');
   expect(f.nativeElement.textContent).not.toContain('{hours}');
   expect(f.nativeElement.textContent).toContain('Actualizar estado');
   f.componentInstance.accepted.set(true); f.componentInstance.pay(); expect(checkout).not.toHaveBeenCalled();
 });
 it('retorno solo lee estado; requiere aceptación y simular confirmación es otra acción',()=>{
   const pending=new Subject<any>();const checkout=vi.fn<(...args:any[])=>any>(()=>pending);const purchase=vi.fn(()=>of(bought));const fakeComplete=vi.fn(()=>of({offer:{...offer,status:'paid'},order:{id:1,provider:'fake',status:'paid'},purchaseId:77}));
   const f=fixture({offer:()=>of(offer),checkoutState:()=>of({offer,order:null,purchaseId:null}),checkout,fakeComplete,purchase,error:()=> 'Error'});const c=f.componentInstance;
   expect(fakeComplete).not.toHaveBeenCalled();c.pay();expect(checkout).not.toHaveBeenCalled();
   c.accepted.set(true);c.pay();c.pay();expect(checkout).toHaveBeenCalledTimes(1);expect(checkout.mock.calls[0][2]).toMatchObject({legalConsent:{accepted:true,documents:[{documentKey:'terms',documentVersion:'3'}]}});
   pending.next({order:{id:1,provider:'fake',status:'pending'},checkoutUrl:'http://localhost:4200/class-offers/10?checkout=fake'});c.completeFake();f.detectChanges();
   expect(c.purchaseId()).toBe(77);expect(c.payable()).toBe(false);expect(f.nativeElement.querySelector('a[href="/class-packages/77"]')).toBeTruthy();
 });
 it('red fallida e idioma conservan la clave de checkout y el snapshot aceptado',()=>{
   const checkout=vi.fn<(...args:any[])=>any>(()=>throwError(()=>new Error('network')));const f=fixture({offer:()=>of(offer),checkoutState:()=>of({offer,order:null,purchaseId:null}),checkout,error:()=> 'Error'});const c=f.componentInstance;
   c.accepted.set(true);c.pay();TestBed.inject(I18nService).setLocale('es');c.pay();expect(checkout.mock.calls[0][1]).toBe(checkout.mock.calls[1][1]);expect(c.offer()!.amount).toBe(9000);expect(c.accepted()).toBe(true);
 });
 it('AC03: mientras la compra está en curso el botón se deshabilita, muestra carga y un segundo clic no lanza otra compra',()=>{
   const pending=new Subject<any>();const checkout=vi.fn<(...args:any[])=>any>(()=>pending);
   const f=fixture({offer:()=>of(offer),checkoutState:()=>of({offer,order:null,purchaseId:null}),checkout,error:()=> 'Error'});const c=f.componentInstance;const root:HTMLElement=f.nativeElement;
   const button=()=>root.querySelector<HTMLButtonElement>('[data-testid="pay-button"]')!;
   c.accepted.set(true);f.detectChanges();expect(button().disabled).toBe(false);expect(root.querySelector('[data-testid="pay-loading"]')).toBeNull();
   button().click();f.detectChanges();
   expect(button().disabled).toBe(true);expect(button().getAttribute('aria-busy')).toBe('true');expect(root.querySelector('[data-testid="pay-loading"]')).toBeTruthy();
   button().click();c.pay();expect(checkout).toHaveBeenCalledTimes(1);
   pending.next({order:{id:1,provider:'fake',status:'pending'},checkoutUrl:null});f.detectChanges();
   expect(button().disabled).toBe(false);expect(root.querySelector('[data-testid="pay-loading"]')).toBeNull();
 });
 it('un link de pago vencido devuelve el intento como fallido y el siguiente clic usa una clave nueva',()=>{
   const checkout=vi.fn<(...args:any[])=>any>(()=>of({order:{id:1,provider:'hotmart',status:'failed'},checkoutUrl:null}));
   const f=fixture({offer:()=>of(offer),checkoutState:()=>of({offer,order:null,purchaseId:null}),checkout,error:()=> 'Error'});const c=f.componentInstance;
   c.accepted.set(true);c.pay();c.pay();expect(checkout).toHaveBeenCalledTimes(2);expect(checkout.mock.calls[0][1]).not.toBe(checkout.mock.calls[1][1]);
 });
});
describe('W37 pago y confirmación',()=>{
 const paid={...offer,status:'paid',teacher:{photoUrl:'https://media.example/foto.png'}};
 const open=(purchase:()=>unknown)=>{
   const f=fixture({offer:()=>of(paid),checkoutState:()=>of({offer:{...paid,teacher:undefined},order:{id:1,provider:'hotmart',status:'paid'},purchaseId:77}),purchase,error:()=> 'Error'});
   TestBed.inject(I18nService).setLocale('es');f.detectChanges();return f.nativeElement as HTMLElement;
 };
 it('antes de pagar: qué pasa después, total sin decimales de más y todas las condiciones a mano, sin casilla marcada',()=>{
   const f=fixture({offer:()=>of(offer),checkoutState:()=>of({offer,order:null,purchaseId:null}),error:()=> 'Error'});TestBed.inject(I18nService).setLocale('es');f.detectChanges();
   const root:HTMLElement=f.nativeElement,text=root.textContent!.replace(/\u00a0/g,' ');
   expect(root.querySelector('h1')!.textContent).toBe('4 clases de 50 minutos');expect(root.querySelector('.offer-price')!.textContent!.replace(/\u00a0/g,' ')).toBe('USD 90');
   expect(text).toContain('Pagas en Hotmart');expect(text).toContain('90 días para usarlas');expect(text).not.toContain('Actualizar estado');
   const terms=root.querySelector('[data-testid="offer-conditions"]')!;expect(terms.textContent).toContain('Tienes 15 días desde el pago para pedir la devolución');expect(terms.textContent).toContain('Paquete versión 3');
   expect(root.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false);
 });
 it('compra sin usar: saluda, dice cómo seguir y conserva la foto aunque el estado del pago no la traiga',()=>{
   const root=open(()=>of(bought)),text=root.textContent!.replace(/\u00a0/g,' ');
   expect(root.querySelector('h1')!.textContent).toBe('¡Listo, Lucía! Ya tienes tus 4 clases');
   expect(root.querySelector('.done a.btn-primary')!.getAttribute('href')).toBe('/messages/9');expect(root.querySelector('a[href="/class-packages/77"]')).toBeTruthy();
   expect(root.querySelector('img')!.getAttribute('src')).toBe('https://media.example/foto.png');expect(text).toContain('31 mar 2027');expect(text).toContain('USD 90');
   expect(root.querySelector('[data-testid="offer-conditions"]')).toBeTruthy();expect(root.querySelector('[data-testid="pay-button"]')).toBeNull();
 });
 it('con clases ya usadas, o si no se pudo leer la compra, muestra el detalle pagado y el enlace al paquete',()=>{
   for(const read of [()=>of({...bought,balance:{...bought.balance,available:3,consumed:1}}),()=>throwError(()=>new Error('red'))]){
     TestBed.resetTestingModule();const root=open(read);
     expect(root.querySelector('.done')).toBeNull();expect(root.querySelector('.offer-status')!.textContent).toBe('Pagada');expect(root.querySelector('a[href="/class-packages/77"]')).toBeTruthy();
   }
 });
});
describe('W37 oferta enviada, vista por la docente',()=>{
 const sent={...offer,canCheckout:false,canManage:true,buyerName:'Noah Prueba',sentAt:'2026-12-31T16:16:00Z'};
 const open=(extra:object={},api:object={})=>{const f=fixture({offer:()=>of({...sent,...extra}),error:()=> 'Error',...api});TestBed.inject(I18nService).setLocale('es');f.detectChanges();return {f,root:f.nativeElement as HTMLElement};};
 const states=(root:HTMLElement)=>[...root.querySelectorAll('.steps li')].map(li=>li.getAttribute('data-state'));
 it('dice para quién es, en qué está y qué puede hacer; las condiciones quedan plegadas',()=>{
   const {root}=open();
   expect(root.querySelector('h1')!.textContent).toBe('Oferta para Noah Prueba');expect(states(root)).toEqual(['done','now','next']);expect(root.textContent).toContain('Esperando el pago');
   expect(root.querySelector('.btn-primary')!.getAttribute('href')).toBe('/messages/9');expect(root.textContent).toContain('Escribirle a Noah');expect(root.querySelector(`a[href*="replacesOfferId=${offer.id}"]`)).toBeTruthy();
   expect(root.querySelector<HTMLDetailsElement>('[data-testid="offer-conditions"]')!.open).toBe(false);expect(root.querySelector('[data-testid="pay-button"]')).toBeNull();
 });
 it('cancelar pide un motivo y conserva el nombre del alumno',()=>{
   const cancelOffer=vi.fn((_id:number,_reason:string)=>of({...offer,status:'cancelled'}));const {f,root}=open({},{cancelOffer});
   const input=root.querySelector<HTMLInputElement>('#cancelReason')!,button=root.querySelector<HTMLButtonElement>('[data-testid="cancel-offer"] button')!;
   expect(button.disabled).toBe(true);input.value=' Cambio de plan ';input.dispatchEvent(new Event('input'));f.detectChanges();button.click();f.detectChanges();
   expect(cancelOffer).toHaveBeenCalledWith(offer.id,'Cambio de plan');expect(root.querySelector('h1')!.textContent).toBe('Oferta para Noah Prueba');
   expect(states(root)).toEqual(['done','stopped']);expect(root.querySelector('[data-testid="cancel-offer"]')).toBeNull();expect(root.textContent).toContain('Enviar otra oferta');
 });
 it('pagada lleva a los paquetes vendidos; vencida ofrece enviar otra',()=>{
   const paid=open({status:'paid'}).root;expect(states(paid)).toEqual(['done','done','done']);expect(paid.querySelector('a[href="/teacher/class-purchases"]')).toBeTruthy();expect(paid.querySelector('[data-testid="cancel-offer"]')).toBeNull();
   TestBed.resetTestingModule();const expired=open({status:'expired'}).root;expect(expired.textContent).toContain('La oferta venció sin pago');expect(states(expired)).toEqual(['done','stopped']);
 });
});
