import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { I18N_CATALOGS } from '../../core/i18n/i18n.service';
import { PackageLinkComponent } from './package-link.component';
import { PACKAGE_MESSAGES } from './packages.i18n';
import { PackagesService } from './packages.service';

function render(unavailable=false) {
  const currentUser = signal<{role:string}|null>(null);
  const page = { teacher:{name:'Docente'}, nameEn:'Four lessons', nameEs:'Cuatro clases',
    sessionsCount:4,minutesPerSession:30,validityHours:720,priceAmount:6500,currency:'USD',versionId:31 };
  const claim = vi.fn(()=>of({id:42}));
  TestBed.configureTestingModule({ imports:[PackageLinkComponent], providers:[
    provideRouter([]), {provide:I18N_CATALOGS,multi:true,useValue:PACKAGE_MESSAGES},
    {provide:ActivatedRoute,useValue:{paramMap:of(convertToParamMap({id:'5'}))}},
    {provide:AuthService,useValue:{currentUser,impersonating:signal(false)}},
    {provide:PackagesService,useValue:{link:()=>unavailable ? throwError(()=>new Error()) : of(page),claim}}
  ]});
  const fixture = TestBed.createComponent(PackageLinkComponent);
  fixture.detectChanges();
  return { fixture, root:fixture.nativeElement as HTMLElement, claim, currentUser };
}
it('conserva el enlace en alta e ingreso y solo crea la oferta al confirmar como alumno',()=>{
  const {fixture,root,claim,currentUser} = render();
  expect(root.textContent).toContain('4 × 30');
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
  const {root} = render(true);
  expect(root.querySelector('[role=alert]')).toBeTruthy();
  expect(root.querySelector('button')).toBeNull();
});
