import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { GoogleLoginComponent } from './google-login.component';
import { AuthService } from '../../core/services/auth.service';
import { LegalService } from '../legal/legal.service';

it('Google solicita los términos vigentes al crear la cuenta y vuelve al enlace', async () => {
  const google = vi.fn()
    .mockReturnValueOnce(throwError(()=>({error:{code:'google_signup_required'}})))
    .mockReturnValueOnce(of({}));
  const initialize = vi.fn();
  vi.stubGlobal('google',{accounts:{id:{ initialize,renderButton:vi.fn() }}});
  try {
    TestBed.configureTestingModule({ imports:[GoogleLoginComponent], providers:[
      provideRouter([]),
      {provide:AuthService,useValue:{google,googleConfig:()=>of({clientId:'prueba'})}},
      {provide:LegalService,useValue:{current:()=>of([{documentKey:'terms',documentVersion:'3',title:'Terms'}])}}
    ]});
    const navigate = vi.spyOn(TestBed.inject(Router),'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(GoogleLoginComponent);
    fixture.componentRef.setInput('returnUrl','/p/15');
    fixture.detectChanges();
    const script = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]')!;
    script.dispatchEvent(new Event('load'));
    await Promise.resolve();
    script.remove();
    initialize.mock.calls[0][0].callback({credential:'ficticia'});
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button.btn-primary');
    expect(button.disabled).toBe(true);
    fixture.nativeElement.querySelector('input[type=checkbox]').click();
    fixture.detectChanges();
    button.click();
    expect(google).toHaveBeenLastCalledWith(expect.objectContaining({register:true,
      legalConsent:{accepted:true,documents:[{documentKey:'terms',documentVersion:'3'}]}}));
    expect(navigate).toHaveBeenCalledWith('/p/15');
  } finally { vi.unstubAllGlobals(); }
});
