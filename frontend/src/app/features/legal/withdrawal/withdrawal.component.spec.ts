import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18N_CATALOGS, I18nService } from '../../../core/i18n/i18n.service';
import { LEGAL_SALES_MESSAGES } from '../legal-messages';
import { WithdrawalComponent } from './withdrawal.component';

describe('Botón de arrepentimiento', () => {
  let http: HttpTestingController;
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: I18N_CATALOGS, multi: true, useValue: LEGAL_SALES_MESSAGES }] });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(I18nService).setLocale('es');
  });
  afterEach(() => { http.verify(); TestBed.resetTestingModule(); localStorage.clear(); });

  const open = () => {
    const fixture = TestBed.createComponent(WithdrawalComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const send = () => { el.querySelector('form')!.dispatchEvent(new Event('submit')); fixture.detectChanges(); };
    return { fixture, el, send };
  };

  it('sin iniciar sesión envía el pedido una sola vez y muestra el código', () => {
    const { fixture, el, send } = open();
    fixture.componentInstance.form.setValue({ email: ' ana@correo.test ', detail: '4 clases' });
    fixture.componentInstance.form.controls.email.setErrors(null);
    send(); send();
    const request = http.expectOne(r => r.url.endsWith('/public/withdrawals'));
    expect(request.request.body).toEqual({ email: 'ana@correo.test', detail: '4 clases', locale: 'es' });
    request.flush({ code: 'DEV-ABC234', email: 'ana@correo.test' });
    fixture.detectChanges();
    expect(el.textContent).toContain('DEV-ABC234');
    expect(el.textContent).toContain('La devolución todavía no está confirmada');
    expect(el.querySelector('form')).toBeNull();
  });

  it('pide un correo válido y, si el envío falla, conserva lo escrito para reintentar', () => {
    const { fixture, el, send } = open();
    send();
    expect(el.querySelector('#withdrawal-email-error')).not.toBeNull();
    fixture.componentInstance.form.setValue({ email: 'ana@correo.test', detail: 'curso' });
    send();
    http.expectOne(r => r.url.endsWith('/public/withdrawals')).flush({ code: 'rate_limited' }, { status: 429, statusText: 'Too Many Requests' });
    fixture.detectChanges();
    expect(fixture.componentInstance.errorMessage()).toContain('Demasiadas solicitudes');
    expect(el.querySelector<HTMLTextAreaElement>('#withdrawal-detail')!.value).toBe('curso');
    expect(el.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(false);
  });
});
