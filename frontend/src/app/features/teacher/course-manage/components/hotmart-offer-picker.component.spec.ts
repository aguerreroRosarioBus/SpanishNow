import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { CourseEditModalComponent } from './course-edit-modal.component';
import { CourseManageStore } from '../course-manage.store';
import { CourseService } from '../../../../core/services/course.service';
import { CouponService } from '../../../../core/services/coupon.service';
import { ToastService } from '../../../../core/services/toast.service';
import { HotmartService } from '../../../../core/services/hotmart.service';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { Course } from '../../../../core/models/course.model';

describe('Editar curso: precio tomado de la oferta de Hotmart', () => {
  const course = { id: 7, title: 'Mi curso', price: 1000, currency: 'usd', isPublished: false, units: [] } as unknown as Course;

  function setup(connected: boolean, saved: Partial<Course> = {}) {
    const updateCourse = vi.fn(() => of(course));
    TestBed.configureTestingModule({ providers: [
      { provide: CourseManageStore, useValue: { course: signal<Course | null>({ ...course, ...saved }), courseId: signal(7), units: signal([]), close: vi.fn() } },
      { provide: CourseService, useValue: { getCourses: () => of([]), updateCourse } },
      { provide: CouponService, useValue: { list: () => of([]) } },
      { provide: HotmartService, useValue: {
        setup: () => of({ canManage: false, configured: false }), connection: () => of({ webhookUrl: 'https://example.test/w', pending: false, verifiedAt: '2026-11-25T12:00:00Z' }),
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

  it('al elegir la oferta se completan precio, moneda y enlace, y no se pueden escribir a mano', () => {
    const { fixture, el, choose, updateCourse } = setup(true);
    choose('#hotmartPickProduct', '555');
    choose('#hotmartPickOffer', 'of1');
    const form = fixture.componentInstance.form;
    expect(form.getRawValue()).toMatchObject({ hotmartProductId: '555', price: 150000, currency: 'pyg', hotmartCheckoutUrl: 'https://pay.hotmart.com/X1?off=of1' });
    expect(el.querySelector<HTMLInputElement>('#coursePrice')!.disabled).toBe(true);
    expect(el.textContent).toContain('El precio viene de la oferta de Hotmart.');
    fixture.componentInstance.save();
    expect((updateCourse.mock.calls[0] as unknown[])[1]).toMatchObject({ price: 150000, currency: 'pyg', hotmartOfferCode: 'of1' });
  });

  it('volver a «escribirlo a mano» quita la oferta guardada y deja editar el precio', () => {
    const { el, choose, fixture, updateCourse } = setup(true, { price: 150000, currency: 'pyg', hotmartProductId: '555', hotmartOfferCode: 'of1', hotmartCheckoutUrl: 'https://pay.hotmart.com/X1?off=of1' });
    expect(el.querySelector<HTMLInputElement>('#coursePrice')!.value).toBe('150000');
    choose('#hotmartPickProduct', '');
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
