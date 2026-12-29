import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { TeacherDashboardComponent } from './dashboard/teacher-dashboard.component';
import { AuthService } from '../../core/services/auth.service';
import { CourseService } from '../../core/services/course.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { Course } from '../../core/models/course.model';

describe('Mis cursos', () => {
  const courses = [
    { id: 1, teacherId: 7, title: 'Gratis', level: 'A1', isPublished: true, price: 0, studentCount: 2 },
    { id: 2, teacherId: 7, title: 'De pago', level: 'A2', isPublished: false, price: 2500, currency: 'usd', studentCount: 0 }
  ] as Course[];

  function setup() {
    const api = { getCourses: vi.fn(() => of(courses)), createCourse: vi.fn(() => of({ id: 9, teacherId: 7, title: 'Nuevo', level: 'A1' } as Course)) };
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: CourseService, useValue: api },
      { provide: AuthService, useValue: { currentUser: signal({ id: 7 }), isTeacher: () => true, logout: vi.fn() } }] });
    TestBed.inject(I18nService).setLocale('es');
    const fixture = TestBed.createComponent(TeacherDashboardComponent);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, api };
  }

  it('cada curso muestra estado, precio y alumnos', () => {
    const { el } = setup();
    const [free, paid] = [...el.querySelectorAll('[data-testid="course-meta"]')].map(node => node.textContent!.replace(/\s+/g, ' '));
    expect(free).toContain('Publicado');
    expect(free).toContain('Gratis');
    expect(free).toContain('2 alumnos');
    expect(paid).toContain('Borrador');
    expect(paid).toMatch(/USD\s?25/);
    expect(paid).toContain('Sin alumnos');
  });

  it('«Editar» abre el editor de la gestión del curso: no hay un segundo formulario', () => {
    const { el } = setup();
    const edit = [...el.querySelectorAll('a')].find(a => a.textContent?.trim() === 'Editar')!;
    expect(edit.getAttribute('href')).toBe('/teacher/course/1/manage?edit=1');
    expect(el.querySelector('#edit-title')).toBeNull();
  });

  it('al crear un curso se sigue en su gestión', () => {
    const { fixture, api } = setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const component = fixture.componentInstance;
    component.openCreateModal();
    component.courseForm.patchValue({ title: 'Nuevo curso', description: 'Una descripción larga', level: 'A1' });
    component.createCourse();
    expect(api.createCourse).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(['/teacher/course', 9, 'manage']);
  });
});
