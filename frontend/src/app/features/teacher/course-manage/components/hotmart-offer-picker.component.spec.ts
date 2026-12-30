import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { CourseEditModalComponent } from './course-edit-modal.component';
import { CourseManageStore } from '../course-manage.store';
import { CourseService } from '../../../../core/services/course.service';
import { CouponService } from '../../../../core/services/coupon.service';
import { ToastService } from '../../../../core/services/toast.service';
import { HotmartService } from '../../../../core/services/hotmart.service';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { Course } from '../../../../core/models/course.model';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { LegalService } from '../../../legal/legal.service';

describe('Editar curso: precio tomado de la oferta de Hotmart', () => {
  const course = { id: 7, title: 'Mi curso', price: 1000, currency: 'usd', isPublished: false, units: [] } as unknown as Course;

  function setup(connected: boolean, saved: Partial<Course> = {}) {
    const updateCourse = vi.fn(() => of(course));
    TestBed.configureTestingModule({ providers: [
      { provide: CourseManageStore, useValue: { course: signal<Course | null>({ ...course, ...saved }), courseId: signal(7), units: signal([]), close: vi.fn() } },
      { provide: CourseService, useValue: { getCourses: () => of([]), updateCourse } },
      { provide: CouponService, useValue: { list: () => of([]) } },
      { provide: HotmartService, useValue: {
        setup: () => of({ canManage: false, configured: false }), reviewer: () => of({ email: 'hotmart-ab@prueba.spanishnow.invalid', password: 'Sn-clave' }), connection: () => of({ webhookUrl: 'https://example.test/w', pending: false, verifiedAt: '2026-11-25T12:00:00Z' }),
        apiStatus: () => of({ connected }), products: () => of([{ id: '555', name: 'Curso TPRS' }]),
        offers: () => of([{ code: 'of1', name: 'Oferta', price: { amount: 150000, currency: 'PYG' }, url: 'https://pay.hotmart.com/X1' }])
      } },
      { provide: ToastService, useValue: { success: vi.fn(), warning: vi.fn(), show: vi.fn() } }
    ] });
    TestBed.inject(I18nService).setLocale('es');
    const fixture = TestBed.createComponent(CourseEditModalComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const choose = (id: string, value: string) => {
      const select = el.querySelector<HTMLSelectElement>(id)!;
      select.value = value;
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };
    return { fixture, el, choose, updateCourse };
  }

  const paid = (el: HTMLElement, fixture: { detectChanges(): void }) => { el.querySelector<HTMLButtonElement>('[data-part="sale"]')!.click(); fixture.detectChanges(); };

  it('al elegir la oferta se completan precio, moneda y enlace, y no se escriben a mano', () => {
    const { fixture, el, choose, updateCourse } = setup(true);
    choose('#hotmartPickProduct', '555');
    choose('#hotmartPickOffer', 'of1');
    const form = fixture.componentInstance.form;
    expect(form.getRawValue()).toMatchObject({ hotmartProductId: '555', price: 150000, currency: 'pyg', hotmartCheckoutUrl: 'https://pay.hotmart.com/X1?off=of1' });
    expect(el.querySelector('#coursePrice')).toBeNull();
    expect(el.querySelector('#hotmartProduct')).toBeNull();
    expect(el.querySelector('#hotmartUrl')).toBeNull();
    expect(el.querySelector('[data-testid="offer-price"]')!.textContent).toContain('lo define la oferta de Hotmart');
    fixture.componentInstance.save();
    expect((updateCourse.mock.calls[0] as unknown[])[1]).toMatchObject({ price: 150000, currency: 'pyg', hotmartOfferCode: 'of1' });
  });

  it('quitar el producto deja sin efecto la oferta guardada y permite escribir los datos a mano', () => {
    const { el, choose, fixture, updateCourse } = setup(true, { price: 150000, currency: 'pyg', hotmartProductId: '555', hotmartOfferCode: 'of1', hotmartCheckoutUrl: 'https://pay.hotmart.com/X1?off=of1' });
    expect(el.querySelector('#coursePrice')).toBeNull();
    choose('#hotmartPickProduct', '');
    el.querySelector<HTMLButtonElement>('[data-testid="write-by-hand"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('#coursePrice')!.disabled).toBe(false);
    fixture.componentInstance.save();
    expect((updateCourse.mock.calls[0] as unknown[])[1]).toMatchObject({ hotmartOfferCode: '' });
  });

  it('sin la API conectada no aparece y se escribe como antes; las diferencias detectadas se avisan', () => {
    const { el } = setup(false, { hotmartCheck: { issues: ['price_mismatch'], checkedAt: '2026-12-01T00:00:00Z' } });
    expect(el.querySelector('[data-testid="offer-picker"]')).toBeNull();
    expect(el.querySelector('[data-testid="hotmart-check"]')!.textContent).toContain('El precio en Hotmart es distinto');
  });
});

describe('Editar curso: los tres pasos para vender con Hotmart', () => {
  const course = { id: 7, title: 'Viajes en español', price: 0, currency: 'usd', isPublished: false, units: [] } as unknown as Course;
  const offer = (url: string | null) => ({ code: 'of1', name: 'Oferta', price: { amount: 2000, currency: 'USD' }, url });

  function setup(options: { products?: object[]; offers?: object[]; saved?: Partial<Course> } = {}) {
    const updateCourse = vi.fn(() => of(course));
    const list = [...(options.products ?? [])];
    const warning = vi.fn();
    TestBed.configureTestingModule({ providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map([['id', '7']]) } } },
      { provide: LegalService, useValue: { expectations: () => of({ version: 0, expectations: null }), errorMessage: () => 'error' } },
      { provide: CourseManageStore, useValue: { course: signal<Course | null>({ ...course, ...options.saved }), courseId: signal(7), units: signal([]), close: vi.fn() } },
      { provide: CourseService, useValue: { getCourses: () => of([]), updateCourse } },
      { provide: CouponService, useValue: { list: () => of([]) } },
      { provide: HotmartService, useValue: {
        connection: () => of({ webhookUrl: 'https://example.test/w', pending: false, verifiedAt: '2026-11-25T12:00:00Z' }),
        reviewer: () => of({ email: 'hotmart-ab@prueba.spanishnow.invalid', password: 'Sn-clave' }),
        apiStatus: () => of({ connected: true }), products: () => of([...list]), offers: () => of(options.offers ?? [offer('https://pay.hotmart.com/X1')])
      } },
      { provide: ToastService, useValue: { success: vi.fn(), warning, show: vi.fn() } }
    ] });
    TestBed.inject(I18nService).setLocale('es');
    const fixture = TestBed.createComponent(CourseEditModalComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const click = (selector: string) => { el.querySelector<HTMLElement>(selector)!.click(); fixture.detectChanges(); };
    const choose = (id: string, value: string) => {
      const select = el.querySelector<HTMLSelectElement>(id)!;
      select.value = value; select.dispatchEvent(new Event('change')); fixture.detectChanges();
    };
    click('[data-part="sale"]');
    return { fixture, el, click, choose, list, updateCourse, warning };
  }

  it('«De pago» muestra los pasos, con los datos para copiar y sin campos de precio ni de ID', () => {
    const { el, click } = setup();
    expect(el.querySelector('[data-testid="free-course"]')).not.toBeNull();
    click('#coursePaid');
    expect([...el.querySelectorAll('[data-step]')].map(step => step.getAttribute('data-step'))).toEqual(['create', 'choose', 'ready']);
    const value = (id: string) => el.querySelector<HTMLInputElement>(id)!.value;
    expect(el.querySelector('a[href="https://app.hotmart.com/products/producer"]')).not.toBeNull();
    expect(value('#hotmartCopyName')).toBe('Viajes en español');
    expect(value('#hotmartCopyLink')).toBe(`${location.origin}/student/course/7/play`);
    expect(value('#hotmartCopyUser')).toBe('hotmart-ab@prueba.spanishnow.invalid');
    expect(value('#hotmartCopyPassword')).toBe('Sn-clave');
    expect(value('#hotmartCopyThanks')).toBe(`${location.origin}/checkout/thanks`);
    // Cada dato va junto al paso de Hotmart donde se pega.
    expect([...el.querySelectorAll('[data-create]')].map(step => step.getAttribute('data-create'))).toEqual(['product', 'price', 'area', 'thanks', 'submit']);
    expect(el.querySelector('[data-create="area"]')!.textContent).toContain('Switch to an external members area');
    expect(el.querySelector('[data-create="area"] #hotmartCopyPassword')).not.toBeNull();
    expect(el.querySelector('#hotmartCopyLinkNote')!.textContent).toContain('bórralo antes de pegar');
    expect(el.querySelector('[data-create="thanks"] #hotmartCopyThanks')).not.toBeNull();
    expect(el.querySelector('#coursePrice')).toBeNull();
    expect(el.querySelector('#hotmartProduct')).toBeNull();
    expect(el.querySelector('[data-testid="no-products"]')!.textContent).toContain('Actualizar lista');
  });

  it('«Actualizar lista» trae el producto recién creado, dice en qué está y elige la única oferta', () => {
    const { el, click, choose, list, fixture } = setup();
    click('#coursePaid');
    list.push({ id: '555', name: 'Viajes', active: false, status: 'IN_REVIEW' });
    click('[data-testid="refresh-products"]');
    choose('#hotmartPickProduct', '555');
    expect(el.querySelector('[data-testid="product-status"]')!.textContent).toContain('Hotmart lo está revisando');
    expect(fixture.componentInstance.form.getRawValue()).toMatchObject({ hotmartProductId: '555', price: 20, hotmartCheckoutUrl: 'https://pay.hotmart.com/X1?off=of1' });
    expect(el.querySelector('[data-testid="sale-checklist"] [data-done="false"]')!.textContent).toContain('Hotmart aprobó el producto');
    expect(fixture.componentInstance.blockers().map(item => item.key)).toContain('hotmart_active');
  });

  it('si Hotmart no da el enlace completo, pide pegarlo y el campo no desaparece al escribir', () => {
    const { el, click, choose, fixture } = setup({ products: [{ id: '555', name: 'Viajes', active: true, status: 'ACTIVE' }], offers: [offer(null)] });
    click('#coursePaid');
    choose('#hotmartPickProduct', '555');
    expect(el.querySelector('#hotmartUrlHelp')!.textContent).toContain('hay que pegarlo');
    expect(el.querySelector('#hotmartUrlHelp')!.textContent).not.toMatch(/\bID\b/);
    const input = el.querySelector<HTMLInputElement>('#hotmartUrl')!;
    input.value = 'https://pay.hotmart.com/Z9'; input.dispatchEvent(new Event('input')); fixture.detectChanges();
    expect(el.querySelector('#hotmartUrl')).not.toBeNull();
    expect(el.querySelectorAll('[data-testid="sale-checklist"] [data-done="false"]')).toHaveLength(0);
  });

  it('con el producto pausado dice que hay que activarlo, no que Hotmart lo apruebe', () => {
    const { el, click, choose, fixture } = setup({ products: [{ id: '555', name: 'Viajes', active: false, status: 'PAUSED' }] });
    click('#coursePaid');
    choose('#hotmartPickProduct', '555');
    expect(el.querySelector('[data-testid="product-status"]')!.textContent).toContain('Enable sales');
    const pending = el.querySelector('[data-testid="sale-checklist"] [data-done="false"]')!.textContent;
    expect(pending).toContain('ahora está pausado');
    expect(pending).not.toContain('aprobó');
    expect(fixture.componentInstance.blockers().map(item => item.key)).toEqual(['hotmart_paused']);
  });

  it('si el servidor no deja publicar, el mensaje nombra lo que falta', () => {
    const { click, choose, fixture, updateCourse } = setup({ products: [{ id: '555', name: 'Viajes', active: true }] });
    click('#coursePaid');
    choose('#hotmartPickProduct', '555');
    const refuse = (missing: unknown) => {
      updateCourse.mockReturnValueOnce(throwError(() => ({ status: 409, error: { code: 'course_sales_not_ready', params: { missing } } })) as never);
      fixture.componentInstance.save();
      return fixture.componentInstance.errorMessage();
    };
    expect(refuse(['hotmart_paused'])).toBe('Para publicarlo falta: Activar el producto en Hotmart: está pausado (Venta).');
    expect(refuse(['algo_nuevo'])).toBe('Conecta el cobro de este curso antes de publicarlo.');
    expect(fixture.componentInstance.isSaving()).toBe(false);
  });

  it('un curso de pago sin precio no se publica como gratis, y volver a «Gratis» guarda precio cero sin oferta', () => {
    const { click, choose, fixture, updateCourse, warning } = setup({ products: [{ id: '555', name: 'Viajes', active: true }] });
    click('#coursePaid');
    fixture.componentInstance.form.controls.isPublished.setValue(true);
    fixture.componentInstance.save();
    expect(updateCourse).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalled();
    choose('#hotmartPickProduct', '555');
    click('#courseFree');
    fixture.componentInstance.save();
    expect((updateCourse.mock.calls[0] as unknown[])[1]).toMatchObject({ price: 0 });
    expect((updateCourse.mock.calls[0] as unknown[])[1]).not.toHaveProperty('hotmartOfferCode');
  });

  it('abrir o actualizar un curso ya guardado sin oferta no le cambia el precio ni el enlace', () => {
    const { el, click, fixture } = setup({
      products: [{ id: '555', name: 'Viajes', active: true }],
      saved: { price: 3500, hotmartProductId: '555', hotmartCheckoutUrl: 'https://pay.hotmart.com/VIEJO' }
    });
    const kept = () => expect(fixture.componentInstance.form.getRawValue()).toMatchObject({ price: 35, hotmartCheckoutUrl: 'https://pay.hotmart.com/VIEJO' });
    kept();
    click('[data-testid="refresh-products"]');
    kept();
    expect(el.querySelector('[data-testid="offer-price"]')).toBeNull();
  });

  it('cambiar de producto no arrastra el precio ni el enlace del anterior', () => {
    const two = [offer('https://pay.hotmart.com/X1'), { ...offer('https://pay.hotmart.com/X1'), code: 'of2' }];
    const { el, choose, fixture } = setup({
      products: [{ id: '555', name: 'Viajes', active: true }, { id: '777', name: 'Otro', active: true }], offers: two,
      saved: { price: 3500, isPublished: true, hotmartProductId: '555', hotmartOfferCode: 'of1', hotmartCheckoutUrl: 'https://pay.hotmart.com/X1?off=of1' }
    });
    choose('#hotmartPickProduct', '777');
    expect(fixture.componentInstance.form.getRawValue()).toMatchObject({ hotmartProductId: '777', price: 0, hotmartCheckoutUrl: '' });
    expect(el.querySelector('[data-testid="sale-checklist"] li')!.getAttribute('data-done')).toBe('false');
  });
});
