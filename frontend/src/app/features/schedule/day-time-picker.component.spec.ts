import { TestBed } from '@angular/core/testing';
import { DayTimePickerComponent } from './day-time-picker.component';
import { I18nService } from '../../core/i18n/i18n.service';

describe('DayTimePickerComponent', () => {
  afterEach(() => { vi.useRealTimers(); localStorage.clear(); });
  function create(now: string, timeZone: string, value = '') {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(now));
    TestBed.configureTestingModule({ imports: [DayTimePickerComponent] });
    TestBed.inject(I18nService).setLocale('es');
    const fixture = TestBed.createComponent(DayTimePickerComponent), emitted: string[] = [];
    fixture.componentRef.setInput('timeZone', timeZone); fixture.componentRef.setInput('value', value);
    fixture.componentInstance.valueChange.subscribe(v => { emitted.push(v); fixture.componentRef.setInput('value', v); });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const click = (selector: string) => { el.querySelector<HTMLButtonElement>(selector)!.click(); fixture.detectChanges(); };
    return { fixture, el, emitted, click };
  }

  it('«hoy» es el día de la zona de la clase, no el del dispositivo', () => {
    expect(create('2026-12-29T02:00:00Z', 'America/Buenos_Aires').el.querySelector('.day')?.getAttribute('data-day')).toBe('2026-12-28');
    TestBed.resetTestingModule();
    expect(create('2026-12-29T02:00:00Z', 'Asia/Tokyo').el.querySelector('.day')?.getAttribute('data-day')).toBe('2026-12-29');
  });

  it('emite la hora local recién cuando hay día y hora, en cualquier orden', () => {
    const { emitted, click, el } = create('2026-12-28T12:00:00Z', 'America/New_York');
    click('[data-time="16:00"]'); expect(emitted.at(-1)).toBe('');
    click('[data-day="2026-12-30"]'); expect(emitted.at(-1)).toBe('2026-12-30T16:00');
    expect(el.querySelectorAll('[aria-pressed="true"]')).toHaveLength(2);
    click('[data-day="2027-01-02"]'); expect(emitted.at(-1)).toBe('2027-01-02T16:00');
  });

  it('no ofrece horas que ya pasaron hoy y descarta la elegida si dejó de ser posible', () => {
    const { emitted, click, el } = create('2026-12-28T18:30:00Z', 'America/New_York', '2026-12-30T09:00');
    click('[data-day="2026-12-28"]'); expect(emitted.at(-1)).toBe('');
    expect(el.querySelector<HTMLButtonElement>('[data-time="13:00"]')!.disabled).toBe(true);
    expect(el.querySelector<HTMLButtonElement>('[data-time="14:00"]')!.disabled).toBe(false);
  });

  it('abre en la semana de la fecha ya elegida y permite avanzar sin perderla', () => {
    const { emitted, click, el } = create('2026-12-28T12:00:00Z', 'UTC', '2027-01-13T10:00');
    expect(el.querySelector('.day.is-active')?.getAttribute('data-day')).toBe('2027-01-13');
    click('.head .btn-icon:last-child');
    expect(el.querySelector('.day.is-active')).toBeNull(); expect(emitted).toEqual([]);
  });

  it('una hora que no está en la lista (16:30 del calendario o escrita a mano) se agrega y es la única marcada', () => {
    const { el } = create('2026-12-28T12:00:00Z', 'UTC', '2026-12-30T10:20');
    expect([...el.querySelectorAll('.hours [aria-pressed="true"]')].map(b => b.getAttribute('data-time'))).toEqual(['10:20']);
  });
});
