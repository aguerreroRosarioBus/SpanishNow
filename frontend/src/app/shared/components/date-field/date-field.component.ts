import { Component, DestroyRef, ElementRef, booleanAttribute, computed, effect, forwardRef, inject, input, signal, viewChild } from '@angular/core';
import { ControlValueAccessor, NG_VALIDATORS, NG_VALUE_ACCESSOR, ValidationErrors, Validator } from '@angular/forms';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { IconComponent } from '../icon/icon.component';
import { addDays, addMonths, formatDate, isDate, monthGrid, parseDate, parseTime } from './date-field.logic';

/**
 * Campo de fecha con calendario propio, en lugar del de cada navegador. Guarda lo mismo que el campo nativo
 * (`AAAA-MM-DD`, o `AAAA-MM-DDTHH:mm` con `time`): las reglas de zona horaria siguen en quien lo usa.
 */
@Component({
  selector: 'app-date-field', standalone: true, imports: [TranslatePipe, IconComponent],
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => DateFieldComponent), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => DateFieldComponent), multi: true }
  ],
  template: `
    <div class="row-fields">
      <div class="date">
        <input #field type="text" class="form-control" inputmode="numeric" autocomplete="off" maxlength="10" [id]="inputId()"
          [value]="text()" [placeholder]="'refine.date.placeholder' | t" [disabled]="disabled()" [class.is-invalid]="wrongDate()"
          [attr.aria-invalid]="wrongDate() || null" [attr.aria-describedby]="wrongDate() || wrongTime() ? inputId() + '-error' : null"
          (input)="typeDate($any($event.target).value)" (blur)="leaveDate()" (keydown.alt.arrowdown)="$event.preventDefault(); show()" />
        <button #toggle type="button" class="open" [disabled]="disabled()" [attr.aria-label]="'refine.date.open' | t" [attr.aria-expanded]="open()" aria-haspopup="dialog" (click)="open() ? hide() : show()"><app-icon name="calendar" [size]="20" /></button>
      </div>
      @if (time()) {
        <input type="text" class="form-control time" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="hh:mm" [value]="timeText()" [disabled]="disabled()"
          [class.is-invalid]="wrongTime()" [attr.aria-invalid]="wrongTime() || null" [attr.aria-label]="'refine.date.time' | t" (input)="typeTime($any($event.target).value)" (blur)="leaveTime()" />
      }
    </div>
    @if (wrongDate() || wrongTime()) { <p class="error" role="alert" [id]="inputId() + '-error'">{{ (wrongDate() ? 'refine.date.invalid' : 'refine.date.invalidTime') | t }}</p> }
    @if (open()) {
      <div #panel class="panel" role="dialog" [attr.aria-label]="'refine.date.open' | t" [style.left.px]="place().left" [style.top.px]="place().top" [style.visibility]="placed() ? null : 'hidden'">
        <div class="head">
          <button type="button" class="btn-icon" [attr.aria-label]="'refine.date.previous' | t" (click)="turn(-1)"><app-icon name="chevron-left" [size]="20" /></button>
          <strong aria-live="polite">{{ monthLabel() }}</strong>
          <button type="button" class="btn-icon" [attr.aria-label]="'refine.date.next' | t" (click)="turn(1)"><app-icon name="chevron-right" [size]="20" /></button>
        </div>
        <div class="grid" role="group" [attr.aria-label]="monthLabel()" (keydown)="move($event)">
          @for (name of weekdays(); track $index) { <span class="weekday" aria-hidden="true">{{ name }}</span> }
          @for (day of days(); track day.date) {
            <button type="button" class="day" [class.is-other]="day.other" [class.is-today]="day.date === today" [class.is-active]="day.date === date()" [disabled]="day.blocked"
              [attr.data-date]="day.date" [attr.aria-label]="day.label" [attr.aria-pressed]="day.date === date()" [attr.aria-current]="day.date === today ? 'date' : null" [attr.tabindex]="day.date === focused() ? 0 : -1" (click)="pick(day.date)">{{ day.number }}</button>
          }
        </div>
        <div class="foot">
          <button type="button" class="btn btn-ghost btn-sm" [disabled]="blocked(today)" (click)="pick(today)">{{ 'refine.date.today' | t }}</button>
          @if (!required() && date()) { <button type="button" class="btn btn-ghost btn-sm" (click)="clear()">{{ 'refine.date.clear' | t }}</button> }
        </div>
      </div>
    }`,
  styles: [`
    :host { display: block; min-width: 0; font-weight: 500; line-height: 1.5; }
    .row-fields { display: flex; gap: 8px; }
    .date { position: relative; flex: 1 1 auto; min-width: 0; }
    .date .form-control { width: 100%; padding-right: 58px; font-variant-numeric: tabular-nums; }
    .time { flex: 0 0 92px; width: 92px; text-align: center; font-variant-numeric: tabular-nums; }
    .open { position: absolute; inset: 1.5px 1.5px 1.5px auto; display: grid; place-items: center; width: 44px; padding: 0; border: 0; border-radius: 0 10px 10px 0; background: var(--color-highlight); color: var(--color-ink); cursor: pointer; }
    .open:focus-visible { outline: 0; box-shadow: var(--focus-halo); }
    .open:disabled { background: transparent; opacity: .5; cursor: default; }
    :host(.is-invalid) .date .form-control { border: 2px solid var(--color-danger); background: #fdecea; }
    .error { margin: 6px 0 0; color: #a3271f; font-size: .9375rem; font-weight: 650; }
    .panel { position: fixed; z-index: 1300; width: 336px; max-width: calc(100vw - 16px); padding: 14px; border: 1px solid var(--color-card-border); border-radius: 16px; background: #fff; color: var(--color-ink); box-shadow: 0 16px 40px rgba(51, 33, 26, .2); }
    .head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
    .head strong { font: 600 1.0625rem/1.3 var(--font-heading); }
    .head strong::first-letter { text-transform: uppercase; }
    .grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
    .weekday { padding: 6px 0; color: var(--color-text-light); font-size: .875rem; font-weight: 700; text-align: center; }
    .day { height: 42px; padding: 0; border: 0; border-radius: 10px; background: transparent; color: var(--color-ink); font: 650 1rem/1 var(--font-body); font-variant-numeric: tabular-nums; cursor: pointer; }
    .day:hover:not(:disabled) { background: var(--color-highlight); }
    .day:focus-visible { outline: 2px solid var(--color-ink); outline-offset: -2px; }
    .day.is-other { color: var(--color-text-light); font-weight: 500; }
    .day.is-today { box-shadow: inset 0 0 0 1.5px var(--color-field-border); }
    .day.is-active { background: var(--color-ink); color: #fff; }
    .day:disabled { color: #b9a99c; cursor: default; }
    @media (max-width: 480px) { .date .form-control { padding-left: 12px; padding-right: 44px; } .open { width: 36px; } }
    .foot { display: flex; justify-content: space-between; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--color-divider); }
  `]
})
export class DateFieldComponent implements ControlValueAccessor, Validator {
  private i18n = inject(I18nService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Id del campo de texto, para su etiqueta. */
  inputId = input.required<string>();
  time = input(false, { transform: booleanAttribute });
  required = input(false, { transform: booleanAttribute });
  min = input('');
  max = input('');

  private field = viewChild<ElementRef<HTMLInputElement>>('field');
  private toggle = viewChild<ElementRef<HTMLButtonElement>>('toggle');
  private panel = viewChild<ElementRef<HTMLElement>>('panel');

  date = signal('');
  private hour = signal('');
  /** Lo que se está escribiendo; null cuando se muestra el valor guardado. */
  private typedDate = signal<string | null>(null);
  private typedTime = signal<string | null>(null);
  wrongDate = signal(false);
  wrongTime = signal(false);
  disabled = signal(false);
  open = signal(false);
  focused = signal('');
  place = signal({ left: 0, top: 0 });
  placed = signal(false);
  private emitted = '';
  private changed: (value: string) => void = () => {};
  private touched: () => void = () => {};
  private revalidate: () => void = () => {};

  private monthFirst = computed(() => this.i18n.locale() !== 'es');
  text = computed(() => this.typedDate() ?? formatDate(this.date(), this.monthFirst()));
  timeText = computed(() => this.typedTime() ?? this.hour());
  today = this.localToday();
  monthLabel = computed(() => this.format(this.focused(), { month: 'long', year: 'numeric' }));
  private grid = computed(() => monthGrid(this.focused() || this.today, this.monthFirst() ? 0 : 1));
  weekdays = computed(() => this.grid().slice(0, 7).map(day => this.format(day, { weekday: 'short' }).replace('.', '').slice(0, 2)));
  days = computed(() => this.grid().map(date => ({
    date, number: Number(date.slice(8)), other: date.slice(0, 7) !== this.focused().slice(0, 7), blocked: this.blocked(date),
    label: this.format(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  })));

  constructor() {
    effect(() => { if (this.panel()) this.locate(); });
    inject(DestroyRef).onDestroy(() => this.listen(false));
  }

  writeValue(value: string | null): void {
    const [date = '', hour = ''] = (value ?? '').split('T');
    this.date.set(isDate(date) ? date : '');
    this.hour.set(hour.slice(0, 5));
    this.emitted = value ?? '';
    this.typedDate.set(null); this.typedTime.set(null); this.wrongDate.set(false); this.wrongTime.set(false);
  }
  registerOnChange(fn: (value: string) => void): void { this.changed = fn; }
  registerOnTouched(fn: () => void): void { this.touched = fn; }
  registerOnValidatorChange(fn: () => void): void { this.revalidate = fn; }
  /** Algo escrito que no es una fecha u hora real no se guarda como «sin fecha»: el formulario queda inválido. */
  validate(): ValidationErrors | null {
    const wrong = (!!this.typedDate()?.trim() && !this.date()) || (this.time() && !!this.typedTime()?.trim() && !this.hour());
    return wrong ? { date: true } : null;
  }
  setDisabledState(disabled: boolean): void { this.disabled.set(disabled); if (disabled) this.hide(false); }

  blocked(date: string): boolean { return (!!this.min() && date < this.min()) || (!!this.max() && date > this.max()); }

  typeDate(text: string): void {
    this.typedDate.set(text); this.wrongDate.set(false);
    // El año a medio escribir (20) no es todavía una fecha: con dos cifras se decide al salir del campo.
    const complete = /\d{4}$/.test(text.trim());
    this.date.set(complete ? parseDate(text, this.monthFirst()) : '');
    this.emit();
  }
  leaveDate(): void {
    const text = this.typedDate();
    if (text !== null) {
      const date = parseDate(text, this.monthFirst());
      this.date.set(date);
      this.wrongDate.set(!date && !!text.trim());
      if (date || !text.trim()) this.typedDate.set(null);
      this.emit();
    }
    this.touched();
  }
  typeTime(text: string): void {
    this.typedTime.set(text); this.wrongTime.set(false);
    this.hour.set(/^\d{1,2}[:.h]\d{2}$/.test(text.trim()) ? parseTime(text) : '');
    this.emit();
  }
  leaveTime(): void {
    const text = this.typedTime();
    if (text !== null) {
      const hour = parseTime(text);
      this.hour.set(hour);
      this.wrongTime.set(!hour && !!text.trim());
      if (hour || !text.trim()) this.typedTime.set(null);
      this.emit();
    }
    this.touched();
  }

  show(): void {
    if (this.disabled()) return;
    this.today = this.localToday();
    this.focused.set(this.date() || this.today);
    this.placed.set(false); this.open.set(true); this.listen(true);
  }
  hide(refocus = true): void {
    if (!this.open()) return;
    this.open.set(false); this.listen(false);
    if (refocus) this.toggle()?.nativeElement.focus();
  }
  turn(months: number): void { this.focused.set(addMonths(this.focused(), months)); }
  pick(date: string): void {
    this.date.set(date); this.typedDate.set(null); this.wrongDate.set(false);
    this.emit(); this.touched(); this.hide();
  }
  clear(): void {
    this.date.set(''); this.typedDate.set(null); this.wrongDate.set(false);
    this.emit(); this.hide();
  }
  move(event: KeyboardEvent): void {
    const day = this.focused();
    const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() - (this.monthFirst() ? 0 : 1) + 7) % 7;
    const to: Record<string, () => string> = {
      ArrowLeft: () => addDays(day, -1), ArrowRight: () => addDays(day, 1), ArrowUp: () => addDays(day, -7), ArrowDown: () => addDays(day, 7),
      Home: () => addDays(day, -weekday), End: () => addDays(day, 6 - weekday), PageUp: () => addMonths(day, -1), PageDown: () => addMonths(day, 1)
    };
    if (!to[event.key]) return;
    event.preventDefault();
    this.focused.set(to[event.key]());
    setTimeout(() => this.focusDay());
  }

  private emit(): void {
    const value = this.time() ? (this.date() && this.hour() ? `${this.date()}T${this.hour()}` : '') : this.date();
    if (value !== this.emitted) { this.emitted = value; this.changed(value); }
    else this.revalidate();
  }
  private format(date: string, options: Intl.DateTimeFormatOptions): string {
    return isDate(date) ? new Intl.DateTimeFormat(this.i18n.intlLocale(), { ...options, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)) : '';
  }
  private localToday(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  private focusDay(): void { this.panel()?.nativeElement.querySelector<HTMLElement>(`[data-date="${this.focused()}"]`)?.focus(); }

  /** Debajo del campo; si no entra, encima. Es fijo para que no lo corte el borde de un cuadro de diálogo. */
  private locate = (): void => {
    const field = this.field()?.nativeElement.getBoundingClientRect(), panel = this.panel()?.nativeElement;
    if (!field || !panel) return;
    const { offsetWidth: width, offsetHeight: height } = panel;
    const below = field.bottom + 6, fits = below + height <= window.innerHeight - 8;
    const first = !this.placed();
    this.place.set({ left: Math.max(8, Math.min(field.left, window.innerWidth - width - 8)), top: Math.max(8, fits ? below : field.top - height - 6) });
    if (first) { this.placed.set(true); setTimeout(() => this.focusDay()); }
  };
  private outside = (event: Event): void => { if (!this.host.nativeElement.contains(event.target as Node)) this.hide(false); };
  /** Antes que el cuadro de diálogo que lo contenga: Escape cierra primero el calendario. */
  private escape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault(); event.stopImmediatePropagation(); this.hide();
  };
  private listen(on: boolean): void {
    const change = on ? 'addEventListener' : 'removeEventListener';
    window[change]('keydown', this.escape as EventListener, true);
    window[change]('pointerdown', this.outside, true);
    window[change]('resize', this.locate);
    window[change]('scroll', this.locate, true);
  }
}
