import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { QuizViewComponent } from './quiz-view.component';
import { LessonNavigationStore } from '../lesson-navigation.store';
import { QuizService } from '../../../../core/services/quiz.service';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { toastText } from '../../../../shared/testing/toasts';

it('quiz: conserva selección/borrador y error sin recargar ni reenviar al alternar idioma', () => {
  const quiz = Object.freeze({id: 9, title: 'Evaluación original', passingScore: 70, questions: [{id: 1, prompt: '¿Dónde está María?', options: ['En Córdoba', 'En Madrid']}], bestAttempt: null});
  const api = {getForStudent: vi.fn(() => of(quiz)), submitAttempt: vi.fn(() => throwError(() => ({error: {code: 'unknown', error: 'PRIVATE_INTERNAL'}})))};
  const item = signal({id: 'quiz-1', unit: {id: 1}});
  TestBed.configureTestingModule({providers: [provideRouter([]),
    {provide: QuizService, useValue: api},
    {provide: LessonNavigationStore, useValue: {currentItem: item, currentUnit: () => ({id: 1, title: 'Unidad original'}), unitNumber: () => 1, canGoNextUnit: () => false, canGoPrevious: () => true, courseFinished: () => false, nextCourse: () => null, handleLocked: () => false}}
  ]});
  const i18n = TestBed.inject(I18nService); i18n.setLocale('es');
  const f = TestBed.createComponent(QuizViewComponent); f.detectChanges();
  const c = f.componentInstance; c.choose(0, 1); f.detectChanges(); const answers = c.answers();
  i18n.setLocale('en'); f.detectChanges();
  expect(f.nativeElement.textContent).toContain('1 question');
  expect(f.nativeElement.textContent).toContain('¿Dónde está María?');
  expect(f.nativeElement.querySelectorAll('input')[1].checked).toBe(true);
  expect(c.answers()).toBe(answers); expect(c.quiz()).toBe(quiz); expect(api.getForStudent).toHaveBeenCalledTimes(1);
  c.submit(); f.detectChanges();
  expect(toastText()).toContain('Could not submit your answers');
  i18n.setLocale('es'); f.detectChanges();
  expect(c.submitError()).toContain('No se pudo enviar tus respuestas');
  expect(f.nativeElement.textContent).not.toContain('PRIVATE_INTERNAL'); expect(toastText()).not.toContain('PRIVATE_INTERNAL');
  expect(c.answers()).toBe(answers); expect(api.submitAttempt).toHaveBeenCalledTimes(1);
});

it('quiz corregido: la opción elegida dice «Tu respuesta» y la correcta e incorrecta se marcan con icono y texto', () => {
  const quiz = {id: 9, title: 'Q', passingScore: 70, questions: [{id: 1, prompt: '¿Dónde?', options: ['Córdoba', 'Madrid']}], bestAttempt: null};
  const attempt = {score: 0, passed: false, bestScore: 0, results: [{questionId: 1, correct: false, correctIndex: 0}]};
  TestBed.configureTestingModule({providers: [provideRouter([]),
    {provide: QuizService, useValue: {getForStudent: () => of(quiz), submitAttempt: () => of(attempt)}},
    {provide: LessonNavigationStore, useValue: {currentItem: signal({id: 'quiz-1', unit: {id: 1}}), currentUnit: () => ({id: 1}), unitNumber: () => 1, canGoNextUnit: () => false, canGoPrevious: () => true, courseFinished: () => false, nextCourse: () => null, handleLocked: () => false, quizResults: () => ({}), setQuizResult: () => {}}}
  ]});
  TestBed.inject(I18nService).setLocale('es');
  const f = TestBed.createComponent(QuizViewComponent); f.detectChanges();
  f.componentInstance.choose(0, 1); f.componentInstance.submit(); f.detectChanges();
  const [right, chosen] = Array.from(f.nativeElement.querySelectorAll('.quiz-opt')) as HTMLElement[];
  expect(right.classList).toContain('is-right');
  expect(right.textContent).toContain('Correcta');
  expect(right.textContent).not.toContain('Tu respuesta');
  expect(chosen.classList).toContain('is-chosen-wrong');
  expect(chosen.textContent).toContain('Tu respuesta');
  expect(chosen.textContent).toContain('Incorrecta');
});
