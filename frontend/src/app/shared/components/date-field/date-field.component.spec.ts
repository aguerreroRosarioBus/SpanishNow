import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { I18nService } from '../../../core/i18n/i18n.service';
import { DateFieldComponent } from './date-field.component';
import { addMonths, isDate, monthGrid, parseDate, parseTime } from './date-field.logic';

@Component({ standalone: true, imports: [DateFieldComponent, ReactiveFormsModule], template: `
  <app-date-field inputId="d" [formControl]="day" [min]="min" /><app-date-field inputId="t" time [formControl]="moment" />` })
class HostComponent { day = new FormControl(''); moment = new FormControl(''); min = ''; }

describe('fecha escrita', () => {
  it('lee día/mes en español y mes/día en inglés', () => {
    expect(parseDate('5/1/2027', false)).toBe('2027-01-05'); expect(parseDate('5/1/2027', true)).toBe('2027-05-01');
    expect(parseDate('05-01-27', false)).toBe('2027-01-05'); expect(parseDate('05012027', false)).toBe('2027-01-05');
  });
  it('rechaza fechas y horas que no existen', () => {
    for (const text of ['31/2/2027', '12/13/2027', '5/1', 'hola', '']) expect(parseDate(text, false)).toBe('');
    for (const text of ['24:00', '9:60', '13 pm', 'x', '']) expect(parseTime(text)).toBe('');
    expect(isDate('2027-02-29')).toBe(false); expect(isDate('2028-02-29')).toBe(true);
  });
  it('acepta la hora como se suele escribir', () => {
    expect(['9', '930', '9:30', '21.15', '9:30 pm', '12 am'].map(parseTime)).toEqual(['09:00', '09:30', '09:30', '21:15', '21:30', '00:00']);
  });
  it('cambia de mes sin saltarse uno y cubre seis semanas', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28'); expect(addMonths('2027-01-15', -1)).toBe('2026-12-15');
    const grid = monthGrid('2027-01-11', 1);
    expect(grid).toHaveLength(42); expect(grid[0]).toBe('2026-12-28'); expect(monthGrid('2027-01-11', 0)[0]).toBe('2026-12-27');
  });
});

describe('DateFieldComponent', () => {
  function render(set: (h: HostComponent) => void = () => {}) {
    const fixture = TestBed.createComponent(HostComponent); TestBed.inject(I18nService).setLocale('es'); set(fixture.componentInstance); fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement, input = (id: string) => el.querySelector<HTMLInputElement>('#' + id)!;
    const type = (field: HTMLInputElement, text: string, leave = true) => { field.value = text; field.dispatchEvent(new Event('input')); if (leave) field.dispatchEvent(new Event('blur')); fixture.detectChanges(); };
    return { fixture, host: fixture.componentInstance, el, input, type, openDay: () => { el.querySelector<HTMLButtonElement>('.open')!.click(); fixture.detectChanges(); } };
  }

  it('muestra el valor guardado y guarda el mismo formato que el campo nativo', () => {
    const { host, input, type } = render(h => { h.day.setValue('2027-01-05'); h.moment.setValue('2027-01-05T14:50'); });
    expect(input('d').value).toBe('05/01/2027'); expect(input('t').value).toBe('05/01/2027');
    type(input('d'), '6/2/2027'); expect(host.day.value).toBe('2027-02-06'); expect(input('d').value).toBe('06/02/2027');
  });

  it('elige un día en el calendario, cierra y respeta la fecha mínima', () => {
    const { host, el, openDay, fixture } = render(h => { h.day.setValue('2027-01-20'); h.min = '2027-01-10'; });
    openDay();
    expect(el.querySelector<HTMLButtonElement>('[data-date="2027-01-09"]')!.disabled).toBe(true);
    expect(el.querySelector('[data-date="2027-01-20"]')!.getAttribute('aria-pressed')).toBe('true');
    el.querySelector<HTMLButtonElement>('[data-date="2027-01-12"]')!.click(); fixture.detectChanges();
    expect(host.day.value).toBe('2027-01-12'); expect(el.querySelector('.panel')).toBeNull();
  });

  it('una fecha mal escrita avisa e impide guardar, en lugar de perderse', () => {
    const { host, el, input, type } = render();
    type(input('d'), '31/2/2027');
    expect(host.day.value).toBe(''); expect(host.day.invalid).toBe(true); expect(input('d').value).toBe('31/2/2027'); expect(el.querySelector('.error')).toBeTruthy();
    type(input('d'), ''); expect(host.day.valid).toBe(true); expect(el.querySelector('.error')).toBeNull();
  });

  it('con hora, solo hay valor cuando están el día y la hora', () => {
    const { host, el, input, type } = render(), time = el.querySelector<HTMLInputElement>('.time')!;
    type(input('t'), '5/1/2027'); expect(host.moment.value).toBe('');
    type(time, '930'); expect(host.moment.value).toBe('2027-01-05T09:30'); expect(time.value).toBe('09:30');
    type(time, ''); expect(host.moment.value).toBe('');
  });

  it('se maneja con el teclado y Escape cierra el calendario sin llegar al diálogo de afuera', () => {
    const { host, el, openDay, fixture } = render(h => h.day.setValue('2027-01-31')), outer = vi.fn();
    document.addEventListener('keydown', outer, true);
    openDay();
    const key = (name: string) => { el.querySelector('.grid')!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })); fixture.detectChanges(); };
    key('ArrowRight'); expect(el.querySelector('.day[tabindex="0"]')!.getAttribute('data-date')).toBe('2027-02-01');
    key('PageDown'); expect(el.querySelector('.day[tabindex="0"]')!.getAttribute('data-date')).toBe('2027-03-01');
    outer.mockClear(); key('Escape');
    expect(outer).not.toHaveBeenCalled(); expect(el.querySelector('.panel')).toBeNull(); expect(host.day.value).toBe('2027-01-31');
    document.removeEventListener('keydown', outer, true);
  });
});
