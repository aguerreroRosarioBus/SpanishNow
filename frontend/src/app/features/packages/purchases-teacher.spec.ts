import {TestBed} from '@angular/core/testing';
import {provideRouter,ActivatedRoute,convertToParamMap} from '@angular/router';
import {of,throwError} from 'rxjs';
import {PurchasesComponent} from './purchases.component';
import {PackagesService} from './packages.service';
import {AuthService} from '../../core/services/auth.service';
import {I18N_CATALOGS,I18nService} from '../../core/i18n/i18n.service';
import {PACKAGE_MESSAGES} from './packages.i18n';
import {dialSlice} from './class-dials.component';
import {ChatFormat} from '../chat/chat-format';
const base={id:3,offerId:10,buyerId:4,teacherId:2,version:1,status:'active',expiresAt:'2026-12-05T00:00:00Z',paidAt:'2026-10-23T00:00:00Z',pausedAt:null,pauseCount:0,minutesPerSession:50,seatsCovered:1,balance:{granted:4,available:4,reserved:0,consumed:0,expired:0,refunded:0}};
const snap={nameEn:'Four sessions',nameEs:'Cuatro sesiones',sessionsCount:4,validityHours:2160,templateVersion:1,policyVersion:1,policy:{maxPauses:1,refundWindowHours:360,refundMode:'x'}};
let last:HTMLElement;
function render(snapshot:object,opts:{teacher?:boolean;purchase?:object;fail?:boolean;amount?:number}={}){
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({imports:[PurchasesComponent],providers:[provideRouter([]),{provide:I18N_CATALOGS,multi:true,useValue:PACKAGE_MESSAGES},
    {provide:ChatFormat,useValue:{timeZone:()=> 'America/Argentina/Cordoba'}},
    {provide:ActivatedRoute,useValue:{snapshot:{data:{teacher:opts.teacher===true}},paramMap:of(convertToParamMap({}))}},
    {provide:AuthService,useValue:{currentUser:()=>({id:4})}},
    {provide:PackagesService,useValue:{purchases:()=>opts.fail?throwError(()=>({status:500})):of(Array.from({length:opts.amount??1},(_,i)=>({...base,id:base.id+i,snapshot,...(opts.purchase??{})}))),error:()=> 'Error'}}]});
  TestBed.inject(I18nService).setLocale('es');
  const f=TestBed.createComponent(PurchasesComponent);f.detectChanges();last=f.nativeElement as HTMLElement;return last.textContent as string;
}
describe('Saldo de clases: nombre de la docente',()=>{
  it('muestra el nombre real de la docente',()=>{expect(render({...snap,teacherName:'Solange'})).toContain('4 clases de 50 minutos con Solange.');});
  it('si el snapshot no trae teacherName no imprime undefined ni la etiqueta',()=>{
    const text=render(snap);expect(text).not.toContain('undefined');expect(text).not.toContain(' con ');expect(text).toContain('Cuatro sesiones');
  });
});

const expiry='2027-01-21T19:43:00.000Z';
const balance={granted:4,available:3,reserved:0,consumed:1,expired:0,refunded:0};
describe('Saldo de clases: jerarquía de la tarjeta (#71)',()=>{
  it('vista docente: nombre de la alumna, avance con una barra por clase y sin estados en cero',()=>{
    const text=render({...snap,teacherName:'Solange'},{teacher:true,purchase:{buyerName:'Lucía Fernández',expiresAt:expiry,balance}});
    expect(last.querySelector('.buyer')?.textContent).toContain('Lucía Fernández');
    expect(last.querySelector('.badge-status')).toBeNull(); // activo es lo normal: no lleva etiqueta
    expect([...last.querySelectorAll('.bars i')].map(i=>i.getAttribute('data-state'))).toEqual(['used','available','available','available']);
    expect(text).toContain('1 usada, 3 por agendar');expect(text).not.toContain('reservada');expect(text).not.toContain('vencida');expect(text).not.toContain('devuelta');
    expect(text).not.toContain('Docente:');
    expect(last.querySelector('dl')).toBeNull();
  });
  it('sin nombre de la alumna no imprime undefined ni null',()=>{
    const text=render(snap,{teacher:true,purchase:{buyerName:null}});
    expect(text).not.toContain('undefined');expect(text).not.toContain('null');expect(last.querySelector('.buyer')).toBeNull();
  });
  it('el vencimiento es fecha compacta y, aparte, hora exacta con zona IANA y desplazamiento',()=>{
    const text=render(snap,{purchase:{expiresAt:expiry,balance}});
    expect(text).toContain('Úsalas hasta el 21 ene 2027.');expect(text).toContain('Vence el 21 ene 2027');
    expect(text).toContain('16:43 · America/Argentina/Cordoba · UTC-03:00');
    expect(text).not.toContain('Vigente hasta');
  });
  it('una compra vencida dice «Venció el»',()=>{
    expect(render(snap,{purchase:{status:'expired',expiresAt:expiry}})).toContain('Venció el 21 ene 2027');
  });
  it('la vigencia conserva las horas reales y agrega los días solo como ayuda',()=>{
    const text=render(snap,{purchase:{expiresAt:expiry,balance}});
    expect(text).toContain('4 clases × 50 min · plazas: 1 · vigencia: 90 días desde el pago');
    const odd=render({...snap,validityHours:100},{purchase:{expiresAt:expiry,balance}});
    expect(odd).toContain('vigencia: 100 horas desde el pago');expect(odd).not.toContain('días');
  });
  it('una sola acción principal por tarjeta y «Actualizar estado» ya no está suelto',()=>{
    render(snap,{purchase:{expiresAt:expiry,balance}});
    expect(last.querySelectorAll('.btn-primary').length).toBe(1);
    expect(last.querySelector('.btn-primary')?.textContent?.trim()).toBe('Coordinar una clase');
    expect(last.querySelector('.card-actions a[href="/schedule"]')?.textContent?.trim()).toBe('Ver agenda');
    expect(last.textContent).not.toContain('Actualizar estado');
  });
  it('sin saldo se abre conversación; con saldo la agenda tiene prioridad y la renovación sigue disponible',()=>{
    render(snap,{purchase:{expiresAt:expiry,balance:{...balance,available:0,consumed:4},status:'exhausted'}});
    expect(last.querySelector('.btn-primary')?.textContent?.trim()).toBe('Abrir conversación privada');
    render(snap,{teacher:true,purchase:{expiresAt:expiry,balance:{...balance,available:1}}});
    expect(last.querySelector('.card-top .card-actions')?.textContent?.trim()).toBe('Ver agenda');expect(last.textContent).toContain('Enviar nueva oferta');
    render(snap,{teacher:true,purchase:{expiresAt:'2030-01-01T00:00:00Z',balance}});
    expect(last.querySelector('.card-top .card-actions')?.textContent?.trim()).toBe('Ver agenda');
  });
  it('«Reintentar» aparece solo junto a un error',()=>{
    render(snap,{purchase:{balance}});
    expect(last.textContent).not.toContain('Reintentar');
    render(snap,{fail:true});
    expect(last.textContent).toContain('Reintentar');
  });
  it('las claves nuevas existen en es y en',()=>{
    const keys=Object.keys(PACKAGE_MESSAGES.es).filter(k=>/^packages\.purchase\.(expires|expiredOn|expiryExact|availableOf|conditions|retry|scheduleStudent|scheduleTeacher|actionFor)$/.test(k));
    expect(keys.length).toBe(9);
    for(const k of keys)expect(PACKAGE_MESSAGES.en[k]).toBeDefined();
  });
});

describe('W20 estados de la tarjeta: reembolso y ajustes (D3-DIN-04, D3-DIN-09)',()=>{
  const refund=(status:string,extra:object={})=>({amount:5000,currency:'USD',refundedAmount:0,status,...extra});
  it('reembolso aprobado sin confirmar: «Reembolso en trámite», sin saldo ni vencimiento como si valieran',()=>{
    const text=render(snap,{purchase:{status:'cancelled',expiresAt:expiry,refund:refund('queued')}}).replace(/\u00a0/g,' ');
    expect(last.querySelector('.badges .badge-status')?.textContent?.trim()).toBe('Reembolso en trámite');
    expect(text).toContain('Reembolso de USD 50,00 aprobado');expect(text).not.toContain('por agendar');expect(text).not.toContain('Vence el');expect(text).not.toContain('Úsalas');expect(last.querySelector('app-class-dials')).toBeNull();
  });
  it('reembolsado: «Reembolsado» con el importe devuelto; el docente ve lo mismo',()=>{
    const purchase={status:'cancelled',expiresAt:expiry,balance:{granted:4,available:0,reserved:0,consumed:0,expired:0,refunded:4},refund:refund('confirmed',{refundedAmount:5000})};
    for(const teacher of [false,true]){const text=render(snap,{teacher,purchase}).replace(/\u00a0/g,' ');expect(last.querySelector('.badges .badge-status')?.textContent?.trim()).toBe('Reembolsado');expect(text).toContain('Se reembolsaron USD 50,00');expect(text).not.toContain('Vence el');}
  });
  it('reembolso solicitado: la compra sigue activa y se avisa con una etiqueta',()=>{
    render(snap,{purchase:{refund:refund('requested')}});
    const badges=[...last.querySelectorAll('.badges .badge-status')].map(b=>b.textContent?.trim());expect(badges).toEqual(['Reembolso solicitado']);expect(last.textContent).toContain('Te quedan 4 clases por agendar');
  });
  it('cancelada sin reembolso: avisa que no se puede reservar; vencida conserva «Venció el»',()=>{
    expect(render(snap,{purchase:{status:'cancelled'}})).toContain('Compra cancelada. Ya no se pueden reservar clases.');
    const text=render(snap,{purchase:{status:'expired',expiresAt:expiry,balance:{granted:4,available:0,reserved:0,consumed:0,expired:4,refunded:0}}});expect(text).toContain('Venció el');
  });
  it('el saldo ajustado se muestra aparte y el historial dice si sumó o restó',()=>{
    const text=render(snap,{purchase:{adjustedUnits:1,balance:{granted:5,available:5,reserved:0,consumed:0,expired:0,refunded:0}}});
    expect(text).toContain('Te quedan 5 clases por agendar');expect(text).toContain('Incluye 1 más por un ajuste del equipo.');
    const detail=render(snap,{purchase:{adjustedUnits:-3,ledger:[{id:1,operation:'adjust',units:1,createdAt:'2026-11-25T21:38:00Z',reason:'Alta',fromBucket:'none',toBucket:'available'},{id:2,operation:'adjust',units:4,createdAt:'2026-11-25T21:39:00Z',reason:'Baja',fromBucket:'available',toBucket:'none'},{id:3,operation:'adjust',units:1,createdAt:'2026-11-25T21:40:00Z',reason:null,fromBucket:'consumed',toBucket:'available'}]}});
    expect(detail).toContain('Ajuste: se sumó 1');expect(detail).toContain('Ajuste: se restó 4');expect(detail).toContain('Ajuste: se devolvió 1 clase(s) ya usada(s)');expect(detail).toContain('Se descontaron 3 por un ajuste del equipo.');
  });
  it('aprobación revertida: la compra vuelve a verse activa, sin etiqueta de reembolso',()=>{
    const text=render(snap,{purchase:{refund:refund('reverted')}});
    expect([...last.querySelectorAll('.badges .badge-status')].map(b=>b.textContent?.trim())).toEqual([]);expect(text).toContain('Te quedan 4 clases por agendar');
  });
});

describe('W37 relojes de clases',()=>{
  it('un reloj por clase, en orden y con su estado escrito',()=>{
    render(snap,{purchase:{balance:{granted:6,available:2,reserved:1,consumed:1,expired:1,refunded:1}}});
    expect([...last.querySelectorAll('app-class-dials li')].map(li=>li.textContent!.trim())).toEqual(['Usada','Reservada','Por agendar','Por agendar','Vencida','Devuelta']);
  });
  it('la porción pintada es lo que dura la clase: media vuelta con 30 minutos, 300 grados con 50',()=>{
    expect(dialSlice(30).hands).toBe('M30 6V30L30.00 54.00');expect(dialSlice(50).hands).toBe('M30 6V30L9.22 18.00');
    expect(dialSlice(30).area).toContain('0 0 1');expect(dialSlice(50).area).toContain('0 1 1');expect(dialSlice(90).area).not.toContain('NaN');
  });
  it('el título cuenta lo que pasa con el paquete',()=>{
    const head=(purchase:object)=>{render(snap,{purchase});return last.querySelector('h2')!.textContent;};
    expect(head({balance:{...balance,available:1,consumed:3}})).toBe('Te queda 1 clase por agendar');
    expect(head({status:'exhausted',balance:{...balance,available:0,reserved:1,consumed:3}})).toBe('Ya agendaste todas tus clases');
    expect(head({status:'exhausted',balance:{...balance,available:0,consumed:4}})).toBe('Ya usaste todas tus clases');
    expect(head({status:'expired'})).toBe('Este paquete venció');expect(head({status:'paused',pausedAt:'2026-12-01T00:00:00Z'})).toBe('Tu paquete está en pausa');
  });
});
describe('W37 buscador de paquetes',()=>{
  it('aparece desde 2 paquetes, para el alumno y para la docente',()=>{
    for(const teacher of [false,true]) for(const amount of [1,2]){
      render(snap,{teacher,amount});
      expect(last.querySelectorAll('#purchaseSearch, #purchaseStatus').length).toBe(amount>1?2:0);
    }
  });
});
