import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { I18N_CATALOGS, I18nService } from '../../core/i18n/i18n.service';
import { AuthService } from '../../core/services/auth.service';
import { LEGAL_SALES_MESSAGES } from '../legal/legal-messages';
import { ChatService } from '../../core/services/chat.service';
import { OfferCreateComponent } from './offer-create.component';
import { OfferDetailComponent } from './offer-detail.component';
import { PackagePaymentComponent } from './package-payment.component';
import { PACKAGE_MESSAGES } from './packages.i18n';
import { PackagesService } from './packages.service';
import { PayoneerSalesComponent } from './payoneer-sales.component';
import { isPayoneerLink } from './payoneer.i18n';

const URL_OK = 'https://link.payoneer.com/Token?t=ABC';
const clean = (el: Element) => el.textContent!.replace(/\s+/g, ' ');
function setup(api: object) {
  TestBed.configureTestingModule({ providers: [
    provideRouter([]), { provide: I18N_CATALOGS, multi: true, useValue: PACKAGE_MESSAGES }, { provide: I18N_CATALOGS, multi: true, useValue: LEGAL_SALES_MESSAGES },
    { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: '10' })), snapshot: { queryParamMap: convertToParamMap({ conversationId: '9' }) } } },
    { provide: ChatService, useValue: { get: () => of({ counterpart: { id: 4, name: 'Lucía Prueba' } }) } },
    { provide: AuthService, useValue: { currentUser: () => ({ id: 4, role: 'student', name: 'Lucía Prueba' }), impersonating: () => false } },
    { provide: PackagesService, useValue: { error: () => 'Error', ...api } }
  ] });
  TestBed.inject(I18nService).setLocale('es');
}
const button = (root: Element, text: string) => [...root.querySelectorAll('button')].find(b => b.textContent!.trim() === text)!;

describe('link de Payoneer', () => {
  it('solo acepta https de payoneer.com', () => {
    expect([URL_OK, 'https://payoneer.com/x'].every(isPayoneerLink)).toBe(true);
    for (const bad of ['', 'payoneer.com/x', 'http://payoneer.com/x', 'https://payoneer.com.evil.com/x', 'https://evilpayoneer.com/x', 'https://a@payoneer.com/x', 'https://payoneer.com/', 'javascript:alert(1)'])
      expect(isPayoneerLink(bad)).toBe(false);
  });
});

describe('alumno: pagar con Payoneer', () => {
  const offer = { id: 10, conversationId: 9, buyerId: 4, canCheckout: true, amount: 6000, currency: 'USD', sessionsCount: 4, minutesPerSession: 50, seatsCovered: 1, status: 'sent',
    expiresAt: '2027-11-05T00:00:00Z', paymentMethod: 'both',
    snapshot: { nameEn: 'Four', nameEs: 'Cuatro', teacherName: 'Solange Prueba', templateVersion: 1, policyVersion: 1, validityHours: 2160, beneficiaryIds: [4], policy: { freeCancelHours: 24, maxPauseHours: 0, maxPauses: 0, refundWindowHours: 360 }, legalDocuments: [], expectationsEs: {}, expectationsEn: {} } };
  const order = { id: 1, provider: 'payoneer', status: 'pending', amount: 6000, currency: 'USD', payoneerUrl: URL_OK, buyerReportedAt: null as string | null };
  const open = (extra: object, current: object | null = null, paymentMethod = 'both') => {
    const data = { ...offer, paymentMethod };
    setup({ offer: () => of(data), checkoutState: () => of({ offer: data, order: current, purchaseId: null }), ...extra });
    const f = TestBed.createComponent(OfferDetailComponent); f.detectChanges();
    return { f, root: f.nativeElement as HTMLElement };
  };
  it('si la docente eligió Hotmart no pregunta nada', () => {
    const { root } = open({}, null, 'hotmart');
    expect(root.querySelector('.pay-methods')).toBeNull(); expect(clean(root)).not.toContain('Payoneer');
  });
  it('si puede elegir, elige Payoneer y recibe el link', () => {
    const checkout = vi.fn((..._args: unknown[]) => of({ order, checkoutUrl: null }));
    const { f, root } = open({ checkout });
    const [hotmart, payoneer] = root.querySelectorAll<HTMLInputElement>('input[name=payMethod]');
    expect(hotmart.checked).toBe(true); payoneer.click(); f.detectChanges();
    f.componentInstance.accepted.set(true); f.componentInstance.pay(); f.detectChanges();
    expect(checkout.mock.calls[0][2]).toMatchObject({ method: 'payoneer' });
    expect(root.querySelector(`a[href="${URL_OK}"]`)).toBeTruthy();
    expect(root.querySelector('[data-testid="pay-button"]')).toBeNull();
  });
  it('si la docente eligió Payoneer no hay nada que elegir y paga así', () => {
    const checkout = vi.fn((..._args: unknown[]) => of({ order, checkoutUrl: null }));
    const { f, root } = open({ checkout }, null, 'payoneer');
    expect(root.querySelector('.pay-methods')).toBeNull(); expect(clean(root)).toContain('Pagar con Payoneer'); expect(clean(root)).toContain('Cuando Solange confirma'); expect(clean(root)).not.toContain('Pagas en Hotmart');
    f.componentInstance.pay(); expect(checkout.mock.calls[0][2]).toMatchObject({ method: 'payoneer' });
  });
  it('con el link: lo abre aparte y «Ya pagué» deja todo a la espera', () => {
    const payoneerReported = vi.fn(() => of({ ...order, payoneerUrl: URL_OK, buyerReportedAt: '2026-12-31T10:00:00Z' }));
    const { f, root } = open({ payoneerReported }, { ...order, payoneerUrl: URL_OK });
    const link = root.querySelector<HTMLAnchorElement>(`a[href="${URL_OK}"]`)!;
    expect(link.target).toBe('_blank'); expect(link.rel).toContain('noopener'); expect(clean(root)).toContain('Paga USD 60 en Payoneer');
    root.querySelector<HTMLButtonElement>('[data-testid="payoneer-reported"]')!.click(); f.detectChanges();
    expect(payoneerReported).toHaveBeenCalledWith(10); expect(clean(root)).toContain('No vuelvas a pagar');
    expect(root.querySelector('.pay-methods')).toBeNull(); expect(root.querySelector('[data-testid="pay-button"]')).toBeNull(); expect(root.querySelector(`a[href="${URL_OK}"]`)).toBeNull();
  });
  it('mientras no avisó que pagó puede volver a Hotmart', () => {
    const { f, root } = open({}, { ...order, payoneerUrl: URL_OK });
    root.querySelector<HTMLInputElement>('input[value=hotmart]')!.click(); f.detectChanges();
    expect(root.querySelector('[data-testid="pay-button"]')).toBeTruthy(); expect(root.querySelector('[data-testid="payoneer-step"]')).toBeNull();
  });
});

describe('docente: pagos de Payoneer', () => {
  const sale = { id: 7, provider: 'payoneer', status: 'pending', amount: 6000, currency: 'USD', payoneerUrl: URL_OK, buyerReportedAt: null as string | null, createdAt: '2026-12-31T10:00:00Z', buyerName: 'Lucía Prueba', nameEs: 'x', nameEn: 'x', sessionsCount: 4, minutesPerSession: 50 };
  const open = (extra: object, api: object) => {
    setup(api);
    const f = TestBed.createComponent(PayoneerSalesComponent); f.componentRef.setInput('sales', [{ ...sale, ...extra }]);
    const changed = vi.fn(); f.componentInstance.changed.subscribe(changed); f.detectChanges();
    return { f, root: f.nativeElement as HTMLElement, changed };
  };
  it('puede cambiar el link de un pago pendiente', async () => {
    const payoneerLink = vi.fn(() => of({})); const { f, root, changed } = open({}, { payoneerLink });
    expect(root.querySelector('input')).toBeNull(); button(root, 'Cambiar el link').click(); f.detectChanges(); await f.whenStable();
    const input = root.querySelector('input')!, send = button(root, 'Enviar link nuevo');
    const type = (value: string) => { input.value = value; input.dispatchEvent(new Event('input')); f.detectChanges(); };
    expect(send.disabled).toBe(true); type('https://otro.com/x'); expect(send.disabled).toBe(true); expect(clean(root)).toContain('Pega el link completo');
    type(` ${URL_OK} `); send.click();
    expect(payoneerLink).toHaveBeenCalledWith(7, URL_OK); expect(changed).toHaveBeenCalledTimes(1);
  });
  it('confirmar pregunta con el monto; cancelar no acredita', () => {
    const payoneerConfirm = vi.fn(() => of({})); const { f, root, changed } = open({ payoneerUrl: URL_OK, buyerReportedAt: '2026-12-31T10:00:00Z' }, { payoneerConfirm });
    button(root, 'Recibí el pago').click(); f.detectChanges();
    const dialog = root.querySelector('[role=dialog]')!; expect(clean(dialog)).toContain('¿Recibiste USD 60?'); expect(clean(dialog)).toContain('Lucía Prueba');
    button(dialog, 'Cancelar').click(); f.detectChanges(); expect(payoneerConfirm).not.toHaveBeenCalled();
    button(root, 'Recibí el pago').click(); f.detectChanges(); button(dialog, 'Recibí el pago').click();
    expect(payoneerConfirm).toHaveBeenCalledTimes(1); expect(payoneerConfirm).toHaveBeenCalledWith(7); expect(changed).toHaveBeenCalledTimes(1);
  });
  it('«No lo recibí» también pregunta, y un error vuelve a leer las ventas', () => {
    const payoneerNotReceived = vi.fn(() => throwError(() => new Error('x'))); const { f, root, changed } = open({ payoneerUrl: URL_OK, buyerReportedAt: '2026-12-31T10:00:00Z' }, { payoneerNotReceived });
    button(root, 'No lo recibí').click(); f.detectChanges(); button(root.querySelector('[role=dialog]')!, 'No lo recibí').click();
    expect(payoneerNotReceived).toHaveBeenCalledWith(7); expect(changed).toHaveBeenCalledTimes(1); expect(f.componentInstance.busy()).toBe(false);
  });
});

describe('docente: elegir cómo se paga', () => {
  const current = { id: 33, version: 3, priceAmount: 6500, currency: 'USD', nameEs: 'Cuatro', nameEn: 'Four', sessionsCount: 4, minutesPerSession: 50, seatsCovered: 1, validityHours: 2160, modality: 'individual' };
  const offerPage = (payment: object | undefined, payoneerEnabled = true) => {
    const sendOffer = vi.fn((..._args: unknown[]) => throwError(() => new Error('red')));
    setup({ settings: () => of({ payoneerEnabled }), list: () => of([{ id: 2, status: 'active', current, payment }]), sendOffer });
    const f = TestBed.createComponent(OfferCreateComponent); f.detectChanges(); f.componentInstance.select(2); f.detectChanges();
    return { f, c: f.componentInstance, root: f.nativeElement as HTMLElement, sendOffer };
  };
  const pick = (root: Element, value: string) => root.querySelector<HTMLInputElement>(`input[type=radio][value=${value}]`)!.click();
  it('oferta con Payoneer: no se puede enviar sin el link', () => {
    const { f, c, root, sendOffer } = offerPage(undefined);
    expect(button(root, 'Enviar esta oferta').disabled).toBe(false); expect(root.querySelector('input[type=url]')).toBeNull();
    for (const value of ['payoneer', 'both']) { pick(root, value); f.detectChanges(); expect(button(root, 'Enviar esta oferta').disabled).toBe(true); }
    c.send(); expect(sendOffer).not.toHaveBeenCalled(); expect(clean(root)).toContain('Carga el link de Payoneer'); expect(clean(root)).toContain('USD 65');
    pick(root, 'payoneer'); c.payoneerUrl.set(URL_OK); f.detectChanges(); button(root, 'Enviar esta oferta').click(); c.send();
    expect(sendOffer.mock.calls[0][1]).toEqual({ templateVersionId: 33, paymentMethod: 'payoneer', payoneerUrl: URL_OK });
    expect(sendOffer.mock.calls[1][2]).toBe(sendOffer.mock.calls[0][2]);
    c.method.set('hotmart'); c.send(); expect(sendOffer.mock.calls[2][1]).toEqual({ templateVersionId: 33, paymentMethod: 'hotmart' }); expect(sendOffer.mock.calls[2][2]).not.toBe(sendOffer.mock.calls[0][2]);
  });
  it('la oferta arranca con lo guardado en el paquete, salvo un link de otro precio', () => {
    expect(offerPage({ method: 'both', url: URL_OK, stale: false }).c.ready()).toBe(true); TestBed.resetTestingModule();
    const { c } = offerPage({ method: 'both', url: URL_OK, stale: true }); expect(c.method()).toBe('both'); expect(c.payoneerUrl()).toBe(''); expect(c.ready()).toBe(false);
  });
  it('con Payoneer apagado no pregunta nada', () => {
    const { c, root, sendOffer } = offerPage(undefined, false);
    expect(root.querySelector('[data-testid="offer-payment"]')).toBeNull(); c.send(); expect(sendOffer.mock.calls[0][1]).toEqual({ templateVersionId: 33 });
  });
  it('paquete: avisa si cambió el precio y guarda la elección para la versión vigente', () => {
    const packagePayment = vi.fn(() => of({ id: 5 })); setup({ packagePayment });
    const f = TestBed.createComponent(PackagePaymentComponent);
    f.componentRef.setInput('item', { id: 5, current, payment: { method: 'payoneer', url: URL_OK, stale: true } }); f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    expect(clean(root)).toContain('Cambió el precio'); expect(clean(root)).toContain('Cómo se paga: Hotmart');
    button(root, 'Guardar').click(); expect(packagePayment).toHaveBeenLastCalledWith(5, { paymentMethod: 'payoneer', payoneerUrl: URL_OK, version: 3 });
    pick(root, 'hotmart'); f.detectChanges(); button(root, 'Guardar').click(); expect(packagePayment).toHaveBeenLastCalledWith(5, { paymentMethod: 'hotmart', payoneerUrl: null, version: 3 });
  });
});
