import { Component, DestroyRef, ElementRef, inject, input, signal, viewChild, afterNextRender } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { LegalService, consentFor } from '../legal/legal.service';
import { ConsentDocument, LegalConsentComponent } from '../legal/legal-consent/legal-consent.component';

interface GoogleButtons {
  initialize(options:{client_id:string; callback:(response:{credential:string})=>void}):void;
  renderButton(container:HTMLElement,options:Record<string,string>):void;
}
let receive:((credential:string)=>void)|undefined;
let initialized = false;
let loading:Promise<GoogleButtons>|undefined;
function buttons():Promise<GoogleButtons> {
  return loading ??= new Promise<GoogleButtons>((resolve,reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => {
      const api = (window as unknown as {google?:{accounts?:{id?:GoogleButtons}}}).google?.accounts?.id;
      if (api) resolve(api); else reject();
    };
    script.onerror = () => { loading = undefined; reject(); };
    document.head.appendChild(script);
  });
}

@Component({
  selector:'app-google-login', standalone:true, imports:[TranslatePipe,LegalConsentComponent],
  template:`
    <div #button class="d-flex justify-content-center" [class.d-none]="mode() || busy()"></div>
    @if (busy()) { <div class="spinner-border spinner-border-sm" role="status"></div> }
    @if (mode()==='link') {
      <label for="link-password">{{ 'auth.google.confirm' | t }}</label>
      <input #password type="password" id="link-password" class="form-control my-2" autocomplete="current-password">
      <button type="button" class="btn btn-primary w-100" [disabled]="busy()" (click)="submit(password.value)">{{ 'auth.google.link' | t }}</button>
    } @else if (mode()==='signup') {
      @if (terms().length) {
        <app-legal-consent [documents]="docs()" [(accepted)]="accepted" />
      }
      <button type="button" class="btn btn-primary w-100" [disabled]="busy() || (terms().length && !accepted())" (click)="submit()">{{ 'auth.google.create' | t }}</button>
    }
    @if (mode()) { <button type="button" class="btn btn-link" (click)="reset()" [disabled]="busy()">{{ 'auth.google.cancel' | t }}</button> }
    @if (error()) { <p role="alert" class="text-danger">{{ error() }}</p> }
    @if (visible() && !mode() && !busy()) { <p class="text-center small my-3">{{ 'auth.google.email' | t }}</p> }
  `
})
export class GoogleLoginComponent {
  readonly returnUrl = input<string|null>(null);
  readonly button = viewChild.required<ElementRef<HTMLElement>>('button');
  readonly mode = signal<'signup'|'link'|null>(null);
  readonly visible = signal(false);
  readonly busy = signal(false);
  readonly accepted = signal(false);
  readonly error = signal('');
  readonly docs = signal<ConsentDocument[]>([]);
  readonly terms = () => this.docs().filter(d=>d.documentKey==='terms');
  private credential = '';
  private auth = inject(AuthService);
  private router = inject(Router);
  private legal = inject(LegalService);
  private i18n = inject(I18nService);
  private destroy = inject(DestroyRef);

  constructor() {
    const onCredential = (credential:string) => {
      if (this.destroy.destroyed || this.busy() || this.mode()) return;
      this.credential = credential;
      this.submit();
    };
    this.destroy.onDestroy(() => {
      if (receive === onCredential) receive = undefined;
      this.credential = '';
    });
    afterNextRender(() => {
      this.auth.googleConfig().pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: async ({clientId}) => {
          if (!clientId) return;
          try {
            const api = await buttons();
            if (this.destroy.destroyed) return;
            receive = onCredential;
            if (!initialized) {
              api.initialize({client_id:clientId, callback:({credential}) => receive?.(credential)});
              initialized = true;
            }
            api.renderButton(this.button().nativeElement,{type:'standard',size:'large',text:'continue_with',locale:this.i18n.locale()});
            this.visible.set(true);
          } catch { this.error.set(this.i18n.t('auth.google.retry')); }
        }, error:()=>this.error.set(this.i18n.t('auth.google.retry'))
      });
    });
  }
  reset() {
    this.credential = '';
    this.mode.set(null);
    this.accepted.set(false);
    this.error.set('');
  }
  submit(password?:string) {
    if (this.busy() || !this.credential) return;
    this.busy.set(true);
    this.error.set('');
    const locale = this.i18n.locale();
    this.auth.google({credential:this.credential, locale, password, register:this.mode()==='signup',
      legalConsent:this.accepted() ? consentFor(this.terms()) : undefined
    }).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next:()=> void this.router.navigateByUrl(this.returnUrl() || '/student/dashboard'),
      error:err=>{
        const code = err.error?.code;
        if (code==='google_signup_required' || code==='legal_version_changed' || code==='legal_acceptance_required') {
          this.accepted.set(false);
          this.legal.current(locale).pipe(takeUntilDestroyed(this.destroy)).subscribe({
            next:docs=>{
              this.docs.set(docs.filter(d=>d.documentKey==='terms'||d.documentKey==='privacy')
                .map(d=>({documentKey:d.documentKey,version:d.documentVersion,title:d.title})));
              this.mode.set('signup');
              this.busy.set(false);
            },
            error:()=>{ this.reset(); this.busy.set(false); this.error.set(this.i18n.t('auth.google.retry')); }
          });
          return;
        }
        this.busy.set(false);
        if (code==='google_password_required') this.mode.set('link');
        else {
          this.reset();
          this.error.set(this.i18n.t(code==='google_use_password'?'auth.google.password':'auth.google.retry'));
        }
      }
    });
  }
}
