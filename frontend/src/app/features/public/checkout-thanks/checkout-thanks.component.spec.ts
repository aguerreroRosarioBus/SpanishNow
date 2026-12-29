import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CheckoutThanksComponent } from './checkout-thanks.component';
import { of } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { AuthService } from '../../../core/services/auth.service';
import { EnrollmentService } from '../../../core/services/enrollment.service';
import { PublicCatalogService } from '../../../core/services/public-catalog.service';
import { rememberPendingPurchase } from '../../../shared/utils/pending-purchase';

describe('C-05: /checkout/thanks no afirma un pago que no conoce', () => {
  beforeEach(() => { localStorage.clear(); TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient()] }); });
  afterEach(() => { TestBed.resetTestingModule(); localStorage.clear(); });

  for (const [locale, titulo, condicional] of [['es', 'Gracias', 'Si completaste la compra'], ['en', 'Thank you', 'If your purchase went through']] as const) {
    it(`muestra «${titulo}» y un aviso condicional (${locale})`, () => {
      TestBed.inject(I18nService).setLocale(locale);
      const fixture = TestBed.createComponent(CheckoutThanksComponent);
      fixture.detectChanges();
      const texto: string = fixture.nativeElement.textContent;
      expect(fixture.nativeElement.querySelector('h1').textContent).toContain(titulo);
      expect(texto).toContain(condicional);
      expect(texto).not.toMatch(/Pago recibido|Payment received/);
    });
  }
});

describe('/checkout/thanks con sesión: espera la confirmación y lleva al curso', () => {
  const render = (enrolled: number[], pending?: number) => {
    localStorage.clear();
    if (pending) rememberPendingPurchase(pending);
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: PublicCatalogService, useValue: { confirmPurchase: () => of(undefined) } },
      { provide: AuthService, useValue: { isAuthenticated: () => true, isStudent: () => true } },
      { provide: EnrollmentService, useValue: { getMyCourses: () => of(enrolled.map(courseId => ({ courseId }))) } }] });
    TestBed.inject(I18nService).setLocale('es');
    const fixture = TestBed.createComponent(CheckoutThanksComponent);
    fixture.detectChanges();
    return fixture;
  };
  afterEach(() => { TestBed.resetTestingModule(); localStorage.clear(); });

  it('con el curso ya activado muestra «Ir a mi curso» y no pide iniciar sesión', () => {
    const el: HTMLElement = render([7], 7).nativeElement;
    expect(el.querySelector('a.btn')!.textContent).toContain('Ir a mi curso');
    expect(el.querySelector('a.btn')!.getAttribute('href')).toBe('/student/course/7/play');
    expect(el.textContent).not.toContain('Inicia sesión');
    expect(localStorage.getItem('pendingCoursePurchase')).toBeNull();
  });

  it('mientras no llega la confirmación avisa que se está confirmando', () => {
    const fixture = render([], 7);
    expect(fixture.nativeElement.textContent).toContain('Estamos confirmando tu compra');
    fixture.destroy();
  });

  it('sin saber qué curso era, lleva a «Mis cursos»', () => {
    const el: HTMLElement = render([]).nativeElement;
    expect(el.querySelector('a.btn')!.getAttribute('href')).toBe('/student/dashboard');
  });
});

describe('/checkout/thanks cuando el aviso de Hotmart no llega', () => {
  const ref = `crs${'a'.repeat(30)}`;
  const render = (logged: boolean) => {
    localStorage.clear();
    rememberPendingPurchase(7, ref);
    const confirmPurchase = vi.fn(() => of(undefined));
    TestBed.configureTestingModule({ providers: [provideRouter([]),
      { provide: PublicCatalogService, useValue: { confirmPurchase } },
      { provide: AuthService, useValue: { isAuthenticated: () => logged, isStudent: () => logged } },
      { provide: EnrollmentService, useValue: { getMyCourses: () => of([]) } }] });
    TestBed.inject(I18nService).setLocale('es');
    const fixture = TestBed.createComponent(CheckoutThanksComponent);
    fixture.detectChanges();
    return { fixture, confirmPurchase };
  };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); TestBed.resetTestingModule(); localStorage.clear(); });

  it('a los 30 segundos le pide al servidor que pregunte, insiste dos veces y después deja el aviso', () => {
    const { fixture, confirmPurchase } = render(true);
    vi.advanceTimersByTime(28000);
    expect(confirmPurchase).not.toHaveBeenCalled();
    vi.advanceTimersByTime(4000);
    fixture.detectChanges();
    expect(confirmPurchase).toHaveBeenCalledExactlyOnceWith(ref);
    expect(fixture.nativeElement.textContent).toContain('preguntando a Hotmart');
    vi.advanceTimersByTime(100000);
    fixture.detectChanges();
    expect(confirmPurchase).toHaveBeenCalledTimes(3);
    expect(fixture.nativeElement.textContent).toContain('aparecerá en «Mis cursos»');
    vi.advanceTimersByTime(60000);
    expect(confirmPurchase).toHaveBeenCalledTimes(3);
  });

  it('sin sesión también pide que se busque la compra', () => {
    const { confirmPurchase } = render(false);
    vi.advanceTimersByTime(31000);
    expect(confirmPurchase).toHaveBeenCalledExactlyOnceWith(ref);
  });
});
