import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { I18N_CATALOGS, I18nService } from '../../core/i18n/i18n.service';
import { PackageLinkComponent } from './package-link.component';
import { PACKAGE_MESSAGES } from './packages.i18n';
import { PackagesService } from './packages.service';

function render(failure?:unknown, teacher:object={}) {
  const currentUser = signal<{role:string}|null>(null);
  const page = { teacher:{name:'Docente Prueba',...teacher}, refundWindowHours:360, nameEn:'Four lessons', nameEs:'Cuatro clases',
    sessionsCount:4,minutesPerSession:30,validityHours:720,priceAmount:6500,currency:'USD',versionId:31 };
  const claim = vi.fn(()=>of({id:42}));
  TestBed.configureTestingModule({ imports:[PackageLinkComponent], providers:[
    provideRouter([]), {provide:I18N_CATALOGS,multi:true,useValue:PACKAGE_MESSAGES},
    {provide:ActivatedRoute,useValue:{paramMap:of(convertToParamMap({id:'5'}))}},
    {provide:AuthService,useValue:{currentUser,impersonating:signal(false)}},
    {provide:PackagesService,useValue:{link:()=>failure ? throwError(()=>failure) : of(page),claim}}
  ]});
  TestBed.inject(I18nService).setLocale('en'); // sin depender del idioma que haya guardado otra prueba
  const fixture = TestBed.createComponent(PackageLinkComponent);
  fixture.detectChanges();
  return { fixture, root:fixture.nativeElement as HTMLElement, claim, currentUser };
}
it('conserva el enlace en alta e ingreso y solo crea la oferta al confirmar como alumno',()=>{
  const {fixture,root,claim,currentUser} = render();
  expect(root.querySelector('h1')!.textContent).toBe('4 classes of 30 minutes');
  expect(root.textContent).toContain('65');
  expect([...root.querySelectorAll('a')].map(a=>a.getAttribute('href'))).toEqual([
    '/auth/register?returnUrl=%2Fp%2F5','/auth/login?returnUrl=%2Fp%2F5']);
  expect(claim).not.toHaveBeenCalled();
  currentUser.set({role:'teacher'}); fixture.detectChanges();
  expect(root.querySelector('button')).toBeNull();
  currentUser.set({role:'student'}); fixture.detectChanges();
  const navigate=vi.spyOn(TestBed.inject(Router),'navigate').mockResolvedValue(true);
  root.querySelector('button')!.click();
  expect(claim).toHaveBeenCalledWith(5,31);
  expect(navigate).toHaveBeenCalledWith(['/class-offers',42]);
});
it('un paquete retirado no ofrece comprar',()=>{
  const {root} = render(new Error());
  expect(root.querySelector('[role=alert]')).toBeTruthy();
  expect(root.querySelector('button')).toBeNull();
});
it('muestra lo que se compra: precio por clase, plazo de devolución y vuelta a la página del docente',()=>{
  const {fixture,root} = render(undefined,{websiteUrl:'https://docente.example/packages/'});
  TestBed.inject(I18nService).setLocale('es'); fixture.detectChanges();
  const text=root.textContent!.replace(/\u00a0/g,' ');
  expect(text).toContain('USD 65');expect(text).not.toContain('65,00');expect(text).toContain('USD 16,25 por clase');
  expect(text).toContain('30 días para usarlas');expect(text).toContain('15 días para pedir la devolución');expect(text).toContain('Conversación en vivo');
  expect(root.querySelector('.buy-back')!.getAttribute('href')).toBe('https://docente.example/packages/');
});
it('con las ventas en pausa lo explica, lleva a la lista de espera y no deja comprar',()=>{
  const paused=(websiteUrl:string|null)=>({error:{code:'sales_paused',params:{teacher:'Docente Prueba',websiteUrl}}});
  const {fixture,root} = render(paused('https://docente.example/packages/'));
  TestBed.inject(I18nService).setLocale('es'); fixture.detectChanges();
  expect(root.querySelector('h1')!.textContent).toBe('Las clases están en pausa');
  expect(root.querySelector('.btn-primary')!.getAttribute('href')).toBe('https://docente.example/packages/');
  expect(root.querySelector('button')).toBeNull();expect(root.querySelector('[role=alert]')).toBeNull();
  TestBed.resetTestingModule();
  const alone=render(paused(null)).root;
  expect(alone.querySelector('a')).toBeNull();expect(alone.textContent).not.toContain('waitlist');
});
it('si las ventas se pausan justo al comprar, pasa a la pantalla de pausa',()=>{
  const {fixture,root,claim,currentUser} = render(); currentUser.set({role:'student'}); TestBed.inject(I18nService).setLocale('es'); fixture.detectChanges();
  claim.mockReturnValueOnce(throwError(()=>({error:{code:'sales_paused',params:{teacher:'Docente',websiteUrl:null}}})) as never);
  root.querySelector('button')!.click(); fixture.detectChanges();
  expect(root.querySelector('h1')!.textContent).toBe('Las clases están en pausa');expect(root.querySelector('button')).toBeNull();
});
