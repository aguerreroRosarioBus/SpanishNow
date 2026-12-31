import { Component, computed, inject, input, output, signal } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { IconComponent } from '../../shared/components/icon/icon.component';

const DAYS_PER_PAGE = 7;
const PAGES = 8;
const HOURS = Array.from({ length: 14 }, (_, i) => `${String(i + 8).padStart(2, '0')}:00`);

/** Suma días a una fecha civil (AAAA-MM-DD) sin pasar por la zona del dispositivo. */
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Elegir día y hora tocando, en lugar de escribir la fecha. Solo compone la misma hora local
 * (`AAAA-MM-DDTHH:mm`) que el campo de fecha: las reglas de zona y de cambio de hora siguen en `class-time`.
 */
@Component({
  selector: 'app-day-time-picker', standalone: true, imports: [TranslatePipe, IconComponent],
  template: `
    <div class="head">
      <h3 id="pickDay">{{ 'schedule.ui.day' | t }}</h3>
      <span class="range">{{ rangeLabel() }}</span>
      <button type="button" class="btn-icon" (click)="move(-1)" [disabled]="page() === 0" [attr.aria-label]="'schedule.ui.previousDays' | t"><app-icon name="chevron-left" [size]="18" /></button>
      <button type="button" class="btn-icon" (click)="move(1)" [disabled]="page() === lastPage" [attr.aria-label]="'schedule.ui.nextDays' | t"><app-icon name="chevron-right" [size]="18" /></button>
    </div>
    <div class="days" role="group" aria-labelledby="pickDay">
      @for (d of days(); track d.date) {
        <button type="button" class="pick day" [class.is-active]="d.date === day()" [attr.aria-pressed]="d.date === day()" [attr.aria-label]="d.full" [attr.data-day]="d.date" (click)="pickDay(d.date)">
          <span class="day__name">{{ d.name }}</span><span class="day__number">{{ d.number }}</span>
        </button>
      }
    </div>
    <h3 id="pickTime">{{ 'schedule.ui.time' | t }}</h3>
    <div class="hours" role="group" aria-labelledby="pickTime">
      @for (h of hours(); track h.value) {
        <button type="button" class="pick" [class.is-active]="h.value === time()" [attr.aria-pressed]="h.value === time()" [disabled]="h.past" [attr.data-time]="h.value" (click)="pickTime(h.value)">{{ h.value }}</button>
      }
    </div>`,
  styles: [`
    :host { display: block; }
    h3 { margin: 0; font: 700 1rem/1.3 var(--font-body); }
    .head { display: flex; align-items: center; gap: 4px; margin-bottom: 8px; }
    .range { margin-left: auto; margin-right: 8px; color: var(--color-text-light); font-size: .9375rem; }
    .days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; margin-bottom: 24px; }
    .hours { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; margin-top: 10px; }
    .pick { min-height: 48px; padding: 0; border: 1.5px solid var(--color-field-border); border-radius: 10px; background: #fff; color: var(--color-ink); font: 700 1rem/1.2 var(--font-body); font-variant-numeric: tabular-nums; cursor: pointer; }
    .pick:hover:not(:disabled) { border-color: var(--color-ink); }
    .pick:focus-visible { outline: 3px solid var(--color-ink); outline-offset: 2px; }
    .pick.is-active { background: var(--color-ink); border-color: var(--color-ink); color: #fff; }
    .pick:disabled { background: var(--color-disabled); border-color: transparent; color: var(--color-disabled-text); cursor: default; }
    .day { display: grid; align-content: center; justify-items: center; gap: 2px; min-height: 72px; }
    .day__name { font-size: .9375rem; font-weight: 600; }
    .day__number { font: 600 1.375rem/1.1 var(--font-heading); }
    @media (max-width: 600px) { .days, .hours { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  `]
})
export class DayTimePickerComponent {
  private i18n = inject(I18nService);
  /** Hora local elegida, `AAAA-MM-DDTHH:mm` o vacía. */
  value = input('');
  timeZone = input('UTC');
  valueChange = output<string>();
  readonly lastPage = PAGES - 1;

  private pickedDay = signal('');
  private pickedTime = signal('');
  private movedTo = signal<number | null>(null);
  day = computed(() => this.value().slice(0, 10) || this.pickedDay());
  time = computed(() => this.value().slice(11, 16) || this.pickedTime());

  /** «Ahora» en la zona de la clase: el día de hoy puede ser otro que el del dispositivo. */
  private now = computed(() => {
    const zone = this.timeZone() || 'UTC';
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const get = (type: string) => parts.find(p => p.type === type)!.value;
    return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
  });
  page = computed(() => {
    const moved = this.movedTo();
    if (moved !== null) return moved;
    const day = this.day();
    if (!day) return 0;
    const distance = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${this.now().date}T00:00:00Z`)) / 86_400_000);
    return Math.min(this.lastPage, Math.max(0, Math.floor(distance / DAYS_PER_PAGE)));
  });
  days = computed(() => {
    const locale = this.i18n.intlLocale(), first = addDays(this.now().date, this.page() * DAYS_PER_PAGE);
    const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
    const name = format({ weekday: 'short' }), number = format({ day: 'numeric' }), full = format({ weekday: 'long', day: 'numeric', month: 'long' });
    return Array.from({ length: DAYS_PER_PAGE }, (_, i) => {
      const date = addDays(first, i), at = new Date(`${date}T00:00:00Z`);
      return { date, name: name.format(at).replace('.', ''), number: number.format(at), full: full.format(at) };
    });
  });
  rangeLabel = computed(() => {
    const days = this.days(), format = new Intl.DateTimeFormat(this.i18n.intlLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const from = format.format(new Date(`${days[0].date}T00:00:00Z`)), to = format.format(new Date(`${days[6].date}T00:00:00Z`));
    return from === to ? from : `${from} – ${to}`;
  });
  hours = computed(() => [...new Set([...HOURS, ...(this.time() ? [this.time()] : [])])].sort().map(value => ({ value, past: this.day() === this.now().date && value <= this.now().time })));

  move(step: number): void { this.movedTo.set(Math.min(this.lastPage, Math.max(0, this.page() + step))); }
  pickDay(date: string): void {
    this.movedTo.set(this.page());
    this.pickedDay.set(date);
    const past = date === this.now().date && !!this.time() && this.time() <= this.now().time;
    if (past) this.pickedTime.set('');
    this.emit(date, past ? '' : this.time());
  }
  pickTime(time: string): void { this.pickedTime.set(time); this.emit(this.day(), time); }
  /** Falta el día o la hora: la propuesta queda sin fecha en lugar de conservar la anterior. */
  private emit(day: string, time: string): void { this.valueChange.emit(day && time ? `${day}T${time}` : ''); }
}
