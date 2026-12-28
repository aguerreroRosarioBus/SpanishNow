import { TestBed } from '@angular/core/testing';
import { I18nService } from '../i18n/i18n.service';
import { signal } from '@angular/core';
import { toastFrom, ToastService } from './toast.service';

describe('ToastService sin conexión', () => {
  it('muestra un solo aviso de error cuando se corta la conexión, en cualquier orden', () => {
    const toast = TestBed.inject(ToastService);
    const network = TestBed.inject(I18nService).t('errors.network');

    toast.error('No pudimos cargar los trámites.');
    toast.error(network);
    toast.error('No pudimos cargar los pagos.');
    toast.error(network);

    expect(toast.getToasts().map(t => t.message)).toEqual([network]);
  });

  it('sin falla de red no descarta errores distintos ni avisos de otro tipo', () => {
    const toast = TestBed.inject(ToastService);
    toast.error('Uno');
    toast.error('Dos');
    toast.success('Listo');
    expect(toast.getToasts().map(t => t.message)).toEqual(['Uno', 'Dos', 'Listo']);
  });
});

describe('toastFrom al cambiar de idioma', () => {
  it('traduce el aviso a la vista en vez de mostrarlo dos veces, y no revive uno cerrado', () => {
    const i18n = TestBed.inject(I18nService);
    const toast = TestBed.inject(ToastService);
    i18n.setLocale('es');
    const failed = signal(true);
    TestBed.runInInjectionContext(() => toastFrom(() => failed() ? i18n.t('errors.network') : null));
    TestBed.tick();
    const es = i18n.t('errors.network');
    expect(toast.getToasts().map(t => t.message)).toEqual([es]);

    i18n.setLocale('en');
    TestBed.tick();
    const en = i18n.t('errors.network');
    expect(en).not.toBe(es);
    expect(toast.getToasts().map(t => t.message)).toEqual([en]);

    toast.remove(toast.getToasts()[0].id);
    i18n.setLocale('es');
    TestBed.tick();
    expect(toast.getToasts()).toEqual([]);

    failed.set(false); TestBed.tick();
    failed.set(true); TestBed.tick();
    expect(toast.getToasts().map(t => t.message)).toEqual([es]);
  });
});
