import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { AgendaPage, AgendaService, WeeklyHours } from '../../core/services/agenda.service';
import { ToastService } from '../../core/services/toast.service';
import { DateFieldComponent } from '../../shared/components/date-field/date-field.component';
import { clock } from './agenda.logic';
import { ZonePickComponent } from './zone-pick.component';

const TIMES = Array.from({ length: 48 }, (_, i) => clock(i * 30));
/** «Mi horario»: cuándo da clases, la pausa, los días libres y la zona que le dijo cada alumno. */
@Component({
  selector: 'app-work-hours', standalone: true, imports: [FormsModule, TranslatePipe, DateFieldComponent, ZonePickComponent],
  template: `
    <div class="layout">
      <section class="card-box" aria-labelledby="hoursTitle">
        <h2 id="hoursTitle">{{ 'agenda.hoursTitle' | t }}</h2>
        <p class="hint">{{ 'agenda.hoursHint' | t }}</p>
        @if (!page().hours.weeklyHours && page().suggestedHours) { <p class="notice" data-testid="hours-suggested">{{ 'agenda.setup' | t }}</p> }
        @for (d of days; track d) {
          <div class="day" [attr.data-day]="d">
            <label class="form-check form-switch"><input class="form-check-input" type="checkbox" role="switch" [checked]="!!hours()[d]?.length" (change)="toggle(d)" />{{ dayName(d) }}</label>
            <div class="shifts">
              @for (r of hours()[d] || []; track $index; let i = $index) {
                <div class="shift">
                  <select class="form-select" [attr.aria-label]="'agenda.startOf' | t: { day: dayName(d) }" (change)="set(d, i, 0, $any($event.target).value)">@for (t of times; track t) { <option [value]="t" [selected]="t === r[0]">{{ t }}</option> }</select>
                  <span>{{ 'agenda.until' | t }}</span>
                  <select class="form-select" [attr.aria-label]="'agenda.endOf' | t: { day: dayName(d) }" (change)="set(d, i, 1, $any($event.target).value)">@for (t of times; track t) { <option [value]="t" [selected]="t === r[1]">{{ t }}</option> }</select>
                  @if (hours()[d].length > 1) { <button type="button" class="btn btn-ghost btn-sm" (click)="drop(d, i)">{{ 'agenda.removeShift' | t }}</button> }
                </div>
              } @empty { <p class="none">{{ 'agenda.noClasses' | t }}</p> }
              @if (problem(d); as key) { <p class="text-danger" role="alert">{{ key | t }}</p> }
            </div>
            @if (hours()[d]?.length) { <button type="button" class="btn btn-secondary btn-sm" (click)="add(d)">{{ 'agenda.addShift' | t }}</button> }
          </div>
        }
        @if (hours()[1]?.length) { <button type="button" class="btn btn-secondary copy" (click)="copyMonday()">{{ 'agenda.copyMonday' | t }}</button> }
      </section>
      <div class="column">
        <section class="card-box">
          <h2 id="pauseTitle">{{ 'agenda.pause' | t }}</h2>
          <div class="chips" role="group" aria-labelledby="pauseTitle">@for (b of pauses(); track b) { <button type="button" class="filter-chip" [class.is-active]="pause() === b" [attr.aria-pressed]="pause() === b" (click)="pause.set(b)">{{ b ? ('agenda.minutes' | t: { minutes: b }) : ('agenda.noPause' | t) }}</button> }</div>
          @if (pause()) { <p class="hint">{{ 'agenda.pauseHint' | t }}</p> }
          <h2 id="lengthTitle" class="second">{{ 'agenda.offerLength' | t }}</h2>
          <div class="chips" role="group" aria-labelledby="lengthTitle">@for (m of [30, 50]; track m) { <button type="button" class="filter-chip" [class.is-active]="length() === m" [attr.aria-pressed]="length() === m" (click)="length.set(m)">{{ 'agenda.minutes' | t: { minutes: m } }}</button> }</div>
        </section>
        <section class="card-box">
          <h2>{{ 'agenda.daysOff' | t }}</h2>
          <label for="agendaDayOff">{{ 'agenda.dayOff' | t }}</label>
          <app-date-field inputId="agendaDayOff" name="dayOff" [ngModel]="''" (ngModelChange)="addDay($event)" />
          @if (off().length) { <ul class="off">@for (d of off(); track d) { <li>{{ dateName(d) }} <button type="button" class="btn btn-ghost btn-sm" [attr.aria-label]="'agenda.removeDay' | t: { day: dateName(d) }" (click)="off.set(without(d))">{{ 'agenda.remove' | t }}</button></li> }</ul> }
        </section>
      </div>
      <div class="save">
        @if (dirty()) { <span>{{ 'agenda.unsaved' | t }}</span> }
        <button type="button" class="btn btn-primary" [disabled]="busy() || !valid() || !dirty()" (click)="save()" data-testid="save-hours">{{ 'agenda.saveHours' | t }}</button>
      </div>
      <section class="card-box wide" aria-labelledby="zonesTitle">
        <h2 id="zonesTitle">{{ 'agenda.zonesTitle' | t }}</h2>
        <p class="hint">{{ 'agenda.zonesHint' | t }} {{ 'agenda.zoneMine' | t }}</p>
        <div class="people">
          @for (s of page().students; track s.id) {
            <div class="person"><label [for]="'zone-' + s.id">{{ s.name }}</label><app-zone-pick [inputId]="'zone-' + s.id" [value]="s.timeZone" (valueChange)="zone.emit({ studentId: s.id, timeZone: $event })" /></div>
          } @empty { <p class="none">{{ 'agenda.noStudents' | t }}</p> }
        </div>
      </section>
    </div>`,
  styles: [`
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 20px; align-items: start; }
    .card-box { padding: 20px 24px; background: #fff; border: 1px solid var(--color-card-border); border-radius: var(--radius-lg); }
    .column { display: grid; gap: 20px; } .wide, .save { grid-column: 1 / -1; }
    h2 { margin: 0 0 4px; font-size: 1.125rem; } .second { margin-top: 20px; }
    .hint, .none { margin: 0; color: var(--color-text-light); font-size: .9375rem; } .hint { margin-bottom: 12px; } .none { line-height: 48px; }
    .notice { margin: 0 0 12px; padding: 10px 14px; border-radius: 12px; background: var(--color-highlight); }
    .day { display: grid; grid-template-columns: 168px minmax(0, 1fr) auto; gap: 12px; padding: 12px 0; border-top: 1px solid var(--color-divider); }
    .day > label { display: flex; align-items: center; gap: 12px; min-height: 48px; margin: 0; font-weight: 700; } .day > .btn { margin-top: 4px; }
    .shifts { display: grid; gap: 8px; } .shifts p { margin-bottom: 0; }
    .shift { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; } .shift select { width: 112px; font-variant-numeric: tabular-nums; }
    .copy { margin-top: 12px; } .chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
    label { display: block; margin-bottom: 6px; font-weight: 600; }
    .off { list-style: none; margin: 12px 0 0; padding: 0; } .off li { display: flex; align-items: center; justify-content: space-between; border-top: 1px solid var(--color-divider); padding: 4px 0; }
    .save { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 16px; }
    .people { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px 20px; } .person { min-width: 0; }
    @media (max-width: 1000px) { .layout { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 620px) { .card-box { padding: 16px; } .day { grid-template-columns: minmax(0, 1fr); gap: 4px; } .day > .btn { justify-self: start; } .none { line-height: 1.5; } }
  `]
})
export class WorkHoursComponent {
  private api = inject(AgendaService); private toast = inject(ToastService); readonly i18n = inject(I18nService);
  page = input.required<AgendaPage>();
  saved = output<void>(); zone = output<{ studentId: number; timeZone: string }>();
  readonly days = [1, 2, 3, 4, 5, 6, 7]; readonly times = TIMES;
  hours = signal<WeeklyHours>({}); off = signal<string[]>([]); pause = signal(0); length = signal(30); busy = signal(false);
  private stored = signal(''); private seen = '';
  private snapshot = computed(() => JSON.stringify([Object.entries(this.hours()).filter(([, r]) => r.length), this.off(), this.pause(), this.length()]));
  dirty = computed(() => this.snapshot() !== this.stored());
  valid = computed(() => this.days.every(d => !this.problem(d)));
  pauses = computed(() => [...new Set([0, 5, 10, 15, this.page().hours.sessionBufferMinutes])].sort((a, b) => a - b));
  constructor() {
    effect(() => {
      const { hours, suggestedHours } = this.page(), key = JSON.stringify(hours);
      // Una recarga con los mismos datos no pisa lo que la docente está cambiando.
      untracked(() => { if (key === this.seen) return; this.seen = key;
        this.hours.set(structuredClone(hours.weeklyHours ?? suggestedHours ?? {})); this.off.set([...hours.daysOff]); this.length.set(hours.offerMinutes);
        this.pause.set(hours.weeklyHours ? hours.sessionBufferMinutes : 0);
        this.stored.set(hours.weeklyHours ? this.snapshot() : ''); });
    });
  }
  // El 4/1/2027 fue lunes: sirve de base para nombrar los días.
  dayName(d: number): string { const name = new Intl.DateTimeFormat(this.i18n.intlLocale(), { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2027, 0, 3 + d)); return name[0].toUpperCase() + name.slice(1); }
  dateName(date: string): string { return new Intl.DateTimeFormat(this.i18n.intlLocale(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)); }
  problem(d: number): string | null {
    const ranges = [...(this.hours()[d] || [])];
    if (ranges.some(r => r[1] <= r[0])) return 'agenda.badRange';
    ranges.sort((a, b) => a[0].localeCompare(b[0]));
    return ranges.some((r, i) => i && r[0] < ranges[i - 1][1]) ? 'agenda.badOverlap' : null;
  }
  private change(d: number, ranges: [string, string][]): void { this.hours.update(h => ({ ...h, [d]: ranges })); }
  toggle(d: number): void { this.change(d, this.hours()[d]?.length ? [] : structuredClone(this.days.map(x => this.hours()[x]).find(r => r?.length) ?? [['16:00', '21:00']])); }
  set(d: number, i: number, side: 0 | 1, value: string): void { this.change(d, this.hours()[d].map((r, j) => j === i ? (side ? [r[0], value] : [value, r[1]]) : r)); }
  drop(d: number, i: number): void { this.change(d, this.hours()[d].filter((_, j) => j !== i)); }
  add(d: number): void {
    const ranges = this.hours()[d], last = TIMES.indexOf(ranges.at(-1)![1]);
    this.change(d, last <= 42 ? [...ranges, [TIMES[last + 2], TIMES[Math.min(47, last + 4)]]] : [['09:30', '10:30'], ...ranges]);
  }
  copyMonday(): void { this.hours.update(h => Object.fromEntries(this.days.map(d => [d, h[d]?.length ? structuredClone(h[1]) : []]))); }
  addDay(date: string): void { if (/^\d{4}-\d{2}-\d{2}$/.test(date || '') && !this.off().includes(date)) this.off.set([...this.off(), date].sort()); }
  without(date: string): string[] { return this.off().filter(d => d !== date); }
  save(): void {
    if (this.busy() || !this.valid()) return;
    this.busy.set(true);
    const weeklyHours = Object.fromEntries(Object.entries(this.hours()).filter(([, r]) => r.length));
    this.api.saveHours({ weeklyHours, daysOff: this.off(), sessionBufferMinutes: this.pause(), offerMinutes: this.length() }).subscribe({
      next: () => { this.busy.set(false); this.stored.set(this.snapshot()); this.toast.success(this.i18n.t('agenda.hoursSaved')); this.saved.emit(); },
      error: error => { this.busy.set(false); this.toast.error(this.i18n.errorMessage(error)); }
    });
  }
}
