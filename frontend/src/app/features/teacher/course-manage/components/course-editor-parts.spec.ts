import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { CourseEditModalComponent } from './course-edit-modal.component';
import { CourseManageStore } from '../course-manage.store';
import { CourseService } from '../../../../core/services/course.service';
import { CouponService } from '../../../../core/services/coupon.service';
import { ToastService } from '../../../../core/services/toast.service';
import { HotmartService } from '../../../../core/services/hotmart.service';
import { LegalService } from '../../../legal/legal.service';
import { EXPECTATION_FIELDS, Expectations } from '../../../legal/legal.model';
import { I18N_CATALOGS, I18nService } from '../../../../core/i18n/i18n.service';
import { LEGAL_SALES_MESSAGES } from '../../../legal/legal-messages';
import { Course, Unit } from '../../../../core/models/course.model';

const base = {
  id: 7, title: 'Mi curso', level: 'A2', description: 'Historias', price: 0, currency: 'usd', isPublished: false,
  imageUrl: 'https://cdn.example.com/c.png', units: []
} as unknown as Course;
const lessons = [{ id: 1, stories: [{ id: 2, lessonStatus: 'published' }] }] as unknown as Unit[];
const fullExpectations = (): Expectations => {
  const half = Object.fromEntries(EXPECTATION_FIELDS.map(field => [field, `texto ${field}`]));
  return { en: { ...half }, es: { ...half } } as unknown as Expectations;
};

describe('Editor del curso en tres partes', () => {
  function setup(saved: Partial<Course> = {}, options: { units?: Unit[]; verified?: boolean; deleteCode?: string } = {}) {
    const updateCourse = vi.fn((_id: number, data: Partial<Course>) => of({ ...base, ...saved, ...data }));
    const deleteCourse = vi.fn(() => options.deleteCode
      ? throwError(() => ({ status: 409, error: { code: options.deleteCode, params: {} } })) : of(undefined));
    const legal = {
      expectations: vi.fn(() => of({ version: 0, expectations: null })),
      saveExpectations: vi.fn((_id: number, _version: number, expectations: Expectations) => of({ version: 1, expectations })),
      errorMessage: () => 'error'
    };
    let accept: (() => void) | null = null;
    const store = {
      course: signal<Course | null>({ ...base, ...saved }), courseId: signal(7), units: signal(options.units ?? []), close: vi.fn(),
      confirm: vi.fn((_title: string, _message: string, _button: string, onConfirm: () => void) => { accept = onConfirm; })
    };
    TestBed.configureTestingModule({ providers: [
      provideRouter([]),
      { provide: I18N_CATALOGS, multi: true, useValue: LEGAL_SALES_MESSAGES },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map([['id', '7']]) } } },
      { provide: CourseManageStore, useValue: store },
      { provide: CourseService, useValue: { getCourses: () => of([]), updateCourse, deleteCourse } },
      { provide: CouponService, useValue: { list: () => of([]) } },
      { provide: LegalService, useValue: legal },
      { provide: HotmartService, useValue: {
        reviewer: () => of({ email: 'hotmart-ab@prueba.spanishnow.invalid', password: 'Sn-clave' }),
        connection: () => of({ webhookUrl: 'https://example.test/w', pending: false, verifiedAt: options.verified ? '2026-11-25T12:00:00Z' : null }),
        apiStatus: () => of({ connected: false })
      } },
      { provide: ToastService, useValue: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), show: vi.fn() } }
    ] });
    TestBed.inject(I18nService).setLocale('es');
    const fixture = TestBed.createComponent(CourseEditModalComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const open = (part: 'info' | 'sale' | 'publish') => { el.querySelector<HTMLButtonElement>(`[data-part="${part}"]`)!.click(); fixture.detectChanges(); };
    const part = (name: string) => el.querySelector<HTMLElement>(`[data-section="${name}"]`)!;
    const button = (label: string) => [...el.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
    return { fixture, el, open, part, button, updateCourse, deleteCourse, legal, store, accept: () => { accept!(); fixture.detectChanges(); } };
  }

  it('se divide en Información, Venta y Publicación y se ve una parte por vez', () => {
    const { el, open, part } = setup();
    expect([...el.querySelectorAll('[data-part]')].map(b => b.textContent!.trim())).toEqual(['Información', 'Venta', 'Publicación']);
    expect(part('info').hidden).toBe(false);
    expect(part('sale').hidden).toBe(true);
    expect(part('info').querySelector<HTMLSelectElement>('#courseLevel')!.value).toBe('A2');
    open('publish');
    expect(part('info').hidden).toBe(true);
    expect(part('publish').hidden).toBe(false);
    expect(part('publish').querySelector('#courseSlug')).toBeTruthy();
    expect(part('publish').textContent).toContain('Dirección de la página');
    expect(el.textContent).not.toContain('Slug');
  });

  it('en un curso gratis el cobro se reduce a una línea; con precio aparecen la cuenta y el producto', () => {
    const { el, open, part, fixture } = setup();
    open('sale');
    expect(part('sale').querySelector('[data-testid="free-course"]')!.textContent).toContain('Este curso es gratis');
    expect(el.querySelector('app-teacher-hotmart-connection')).toBeNull();
    expect(el.querySelector('#hotmartProduct')).toBeNull();
    el.querySelector<HTMLInputElement>('#coursePaid')!.click();
    fixture.detectChanges();
    expect(part('sale').querySelector('[data-testid="free-course"]')).toBeNull();
    expect(el.querySelector('app-teacher-hotmart-connection')).toBeTruthy();
    expect(el.querySelector('#hotmartProduct')).toBeTruthy();
    expect(el.querySelector('#hotmartOwnAccount')).toBeNull();
    expect(el.textContent).not.toContain('Conexión compartida');
  });

  it('un enlace a medio escribir en un curso que pasa a ser gratis no impide guardar', () => {
    const { fixture, updateCourse } = setup({ price: 2500 });
    fixture.componentInstance.form.patchValue({ hotmartCheckoutUrl: 'https://otro.example/x' });
    fixture.componentInstance.setPaid(false);
    fixture.componentInstance.save();
    expect(updateCourse).toHaveBeenCalledWith(7, expect.objectContaining({ price: 0, hotmartCheckoutUrl: '' }));
  });

  it('Publicación dice qué falta para publicar un curso con precio y lleva a la parte donde se arregla', () => {
    const { el, open, part, fixture } = setup({ price: 2500, description: '', imageUrl: undefined });
    open('publish');
    const blockers = el.querySelector('[data-testid="publish-blockers"]')!;
    expect(blockers.textContent).toContain('El producto de Hotmart');
    expect(blockers.textContent).toContain('La oferta o el enlace de pago de Hotmart');
    expect(blockers.textContent).toContain('Conectar tu cuenta de Hotmart');
    const suggestions = el.querySelector('[data-testid="publish-suggestions"]')!;
    expect(suggestions.textContent).toContain('Publicar al menos una lección.');
    expect(suggestions.textContent).toContain('Escribir la descripción del curso.');
    expect(suggestions.textContent).toContain('Añadir una imagen de portada.');
    blockers.querySelector('button')!.click();
    fixture.detectChanges();
    expect(part('sale').hidden).toBe(false);
  });

  it('con todo listo (o gratis) no falta nada; si la plataforma cobra sola no se pide Hotmart', () => {
    const ready = setup({ price: 2500, hotmartProductId: '123', hotmartCheckoutUrl: 'https://pay.hotmart.com/X', hotmartOwnAccount: true }, { verified: true, units: lessons });
    ready.open('publish');
    expect(ready.el.querySelector('[data-testid="publish-blockers"]')).toBeNull();
    expect(ready.el.querySelector('[data-testid="publish-ready"]')!.textContent).toContain('No falta nada');
    expect(ready.el.querySelector('[data-testid="publish-suggestions"]')).toBeNull();
    TestBed.resetTestingModule();
    const platform = setup({ price: 2500, platformPayments: true });
    platform.open('publish');
    expect(platform.el.querySelector('[data-testid="publish-blockers"]')).toBeNull();
  });

  it('las expectativas están dentro de Venta y se guardan con el mismo «Guardar cambios»', () => {
    const { el, open, button, updateCourse, legal, fixture } = setup();
    expect(el.querySelector('app-expectations-editor')).toBeNull();
    open('sale');
    const details = el.querySelector<HTMLDetailsElement>('[data-testid="course-expectations"]')!;
    expect(details.querySelector('summary')!.textContent).toContain('Expectativas de venta');
    const editor = details.querySelector('app-expectations-editor')!;
    expect(editor.querySelector('button[type="submit"]')).toBeNull();
    expect(editor.querySelector('.breadcrumb-nav')).toBeNull();
    const fields = editor.querySelectorAll('textarea');
    expect(fields.length).toBe(EXPECTATION_FIELDS.length * 2);
    // Una sola casilla escrita: faltan las demás, así que no se guarda nada y se muestra dónde.
    fields[0].value = 'Para quien empieza';
    fields[0].dispatchEvent(new Event('input'));
    open('info');
    button('Guardar cambios').click();
    fixture.detectChanges();
    expect(updateCourse).not.toHaveBeenCalled();
    expect(legal.saveExpectations).not.toHaveBeenCalled();
    expect(details.hidden).toBe(false);
    expect(editor.textContent).toContain('Completa todos los campos en ambos idiomas.');
    fields.forEach(field => { field.value = 'listo'; field.dispatchEvent(new Event('input')); });
    button('Guardar cambios').click();
    fixture.detectChanges();
    expect(legal.saveExpectations).toHaveBeenCalledWith(7, 0, expect.objectContaining({ es: expect.objectContaining({ audience: 'listo' }) }));
    expect(updateCourse).toHaveBeenCalledTimes(1);
  });

  it('sin tocar las expectativas, guardar no crea una versión nueva', () => {
    const { open, button, updateCourse, legal } = setup();
    legal.expectations.mockReturnValue(of({ version: 3, expectations: fullExpectations() }) as never);
    open('sale');
    button('Guardar cambios').click();
    expect(updateCourse).toHaveBeenCalledTimes(1);
    expect(legal.saveExpectations).not.toHaveBeenCalled();
  });

  it('eliminar pide confirmación y vuelve a Mis cursos', () => {
    const { open, button, deleteCourse, store, accept } = setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    open('publish');
    button('Eliminar curso').click();
    expect(deleteCourse).not.toHaveBeenCalled();
    expect(store.confirm).toHaveBeenCalledTimes(1);
    accept();
    expect(deleteCourse).toHaveBeenCalledWith(7);
    expect(store.close).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/teacher/dashboard']);
  });

  it.each([['course_has_students', 'tiene alumnos'], ['course_has_orders', 'tiene ventas']])(
    'si no se puede eliminar (%s) lo explica y ofrece despublicarlo', (deleteCode, reason) => {
      const { el, open, button, updateCourse, store, accept } = setup({ isPublished: true }, { deleteCode });
      open('publish');
      button('Eliminar curso').click();
      accept();
      expect(el.querySelector('[data-testid="delete-blocked"]')!.textContent).toContain(reason);
      button('Despublicarlo').click();
      expect(updateCourse).toHaveBeenCalledWith(7, { isPublished: false });
      expect(store.course()?.isPublished).toBe(false);
      expect(store.close).not.toHaveBeenCalled();
    });
});
