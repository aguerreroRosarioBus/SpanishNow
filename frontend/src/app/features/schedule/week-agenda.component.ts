import { Component, DestroyRef, DOCUMENT, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { AgendaEntry, AgendaPage, AgendaService, EntryDraft, EntryScope } from '../../core/services/agenda.service';
import { ChatService } from '../../core/services/chat.service';
import { ToastService } from '../../core/services/toast.service';
import { DateFieldComponent } from '../../shared/components/date-field/date-field.component';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { LoadErrorComponent } from '../../shared/components/load-error/load-error.component';
import { Block, COMMON_ZONES, addDays, blocksOf, clock, difference, flagOf, gapsOf, gridOf, groupOf, instantOf, isSummer, minutesOf, mondayOf, nextChange, rangesOf, studentClock, wallOf, zoneCity, zoneKey } from './agenda.logic';
import { FlagComponent } from './flag.component';
import { WorkHoursComponent } from './work-hours.component';
import { ZonePickComponent } from './zone-pick.component';

type Panel = { type: 'home' } | { type: 'gap'; startsAt: string } | { type: 'block'; key: string } | { type: 'entry' } | { type: 'offer' };
interface EntryForm { kind: 'class' | 'busy'; title: string; zone: string | null; localStart: string; minutes: number; weekly: boolean; keeps: 'student' | 'teacher'; editing: AgendaEntry | null }
const ROW = 44, HOUR = 3600e3, NEW_YORK = 'America/New_York', LONDON = 'Europe/London';

/** «Mi semana» y «Mi horario». Solo la ve la docente; proponer, aceptar y cobrar siguen en las pantallas de siempre. */
@Component({
  selector: 'app-week-agenda', standalone: true,
  imports: [FormsModule, TranslatePipe, DateFieldComponent, IconComponent, LoadErrorComponent, FlagComponent, WorkHoursComponent, ZonePickComponent],
  templateUrl: './week-agenda.component.html', styleUrl: './week-agenda.component.scss'
})
export class WeekAgendaComponent {
  private api = inject(AgendaService); private chat = inject(ChatService); private toast = inject(ToastService); readonly i18n = inject(I18nService);
  view = input<'week' | 'hours'>('week'); zone = input.required<string>(); canWrite = input(true);
  /** Cambia cuando otra pantalla modificó una clase y hay que volver a leer. */
  version = input(0);
  propose = output<string>(); openSession = output<number>(); showHours = output<void>(); showWeek = output<void>();

  now = signal(Date.now()); monday = signal(''); page = signal<AgendaPage | null>(null); failed = signal(false); loading = signal(false); busy = signal(false);
  panel = signal<Panel>({ type: 'home' }); shownZone = signal(NEW_YORK); asking = signal<'save' | 'remove' | null>(null);
  form = signal<EntryForm | null>(null); offerTo = signal(''); picks = signal<string[]>([]);
  private panelBox = viewChild<ElementRef<HTMLElement>>('panelBox');
  private request?: Subscription; private messageId = crypto.randomUUID();
  readonly lengths = [30, 45, 50, 60, 90, 120]; readonly row = ROW;

  teacherZone = computed(() => this.page()?.timeZone ?? this.zone());
  today = computed(() => wallOf(this.now(), this.teacherZone()));
  isCurrent = computed(() => this.monday() === mondayOf(this.today().date));
  /** Mientras no lo confirme, se usa el horario que sale de sus clases. */
  hours = computed(() => this.page()?.hours.weeklyHours ?? this.page()?.suggestedHours ?? null);
  blocks = computed(() => { const page = this.page(); return page ? blocksOf(page, this.hours()) : []; });
  dates = computed(() => Array.from({ length: 7 }, (_, i) => addDays(this.monday(), i)).filter((date, i) => i < 5 || rangesOf(this.hours(), [], date).length || this.blocks().some(b => b.date === date)));
  weekBlocks = computed(() => this.blocks().filter(b => this.dates().includes(b.date)));
  grid = computed(() => gridOf(this.dates(), this.weekBlocks(), this.hours(), this.page()?.hours.daysOff ?? []));
  offering = computed(() => this.panel().type === 'offer');
  columns = computed(() => {
    const page = this.page(); if (!page) return [];
    const from = this.now() + (this.offering() ? page.hours.minLeadTimeHours * HOUR : 0);
    return this.dates().map(date => ({ date, today: date === this.today().date, label: this.format(date, { weekday: 'short', day: 'numeric' }).replace(/[.,]/g, ''),
      blocks: this.weekBlocks().filter(b => b.date === date), gaps: gapsOf(date, this.blocks(), this.hours(), page.hours, this.teacherZone(), from),
      open: page.hours.daysOff.includes(date) ? [] : rangesOf(this.hours(), page.hours.daysOff, date) }));
  });
  freeCount = computed(() => this.columns().reduce((n, c) => n + c.gaps.length, 0));
  classCount = computed(() => this.weekBlocks().filter(b => b.type === 'session' || b.type === 'class').length);
  private noon = computed(() => Date.parse(`${addDays(this.monday(), 1)}T18:00:00Z`));
  zones = computed(() => {
    const used = [...(this.page()?.students.map(s => s.timeZone) ?? []), ...(this.page()?.entries.map(e => e.studentZone) ?? [])].filter((z): z is string => !!z && z !== this.teacherZone());
    return [...new Set([...COMMON_ZONES, ...used.map(groupOf)])].map(z => ({ zone: z, name: this.zoneName(z), flag: flagOf(z), text: this.differenceText(difference(z, this.teacherZone(), this.noon())), sample: this.sampleTime(z) }));
  });
  usSummer = computed(() => isSummer(NEW_YORK, this.noon()));
  usChange = computed(() => nextChange(NEW_YORK, this.teacherZone(), addDays(this.monday(), 6)));
  /** Qué clases se corrieron esta semana respecto de la anterior, y para quién. */
  clockChange = computed(() => {
    const page = this.page(); if (!page) return null;
    const own = this.teacherZone(), delta = (zone: string, at: number) => difference(zone, own, at) - difference(zone, own, at - 7 * 24 * HOUR);
    const entries = page.entries.filter(e => e.weekly && e.kind === 'class' && e.studentZone && this.dates().includes(wallOf(e.startsAt, own).date) && delta(e.studentZone, Date.parse(e.startsAt)));
    const changed = (zone: string) => delta(zone, this.noon()) !== 0;
    if (!entries.length && !changed(NEW_YORK) && !changed(LONDON)) return null;
    const names = (keeps: boolean) => [...new Set(entries.filter(e => (e.anchorZone === e.studentZone) === keeps).map(e => e.title))].join(', ');
    return { title: changed(NEW_YORK) ? 'agenda.changedUs' : changed(LONDON) ? 'agenda.changedUk' : 'agenda.changedOther', youMove: names(true), theyMove: names(false) };
  });
  problems = computed(() => this.weekBlocks().filter(b => b.problem));
  next = computed(() => this.blocks().find(b => ['session', 'class'].includes(b.type) && b.status === 'confirmed' && Date.parse(b.endsAt) > this.now()) ?? null);
  private nextKept = signal<Block | null>(null);
  nextUp = computed(() => this.isCurrent() ? this.next() : this.nextKept());
  attendance = computed(() => this.blocks().filter(b => b.attendancePending).slice(0, 5));
  unanswered = computed(() => this.blocks().filter(b => b.status === 'waiting' && Date.parse(b.startsAt) > this.now()).slice(0, 5));
  withoutZone = computed(() => { const ids = new Set(this.weekBlocks().flatMap(b => b.studentIds)); return this.page()?.students.filter(s => !s.timeZone && ids.has(s.id)) ?? []; });

  selected = computed(() => { const p = this.panel(); return p.type === 'block' ? this.blocks().find(b => b.key === p.key) ?? null : null; });
  selectedEntry = computed(() => { const b = this.selected(); return b && ['class', 'busy'].includes(b.type) ? this.page()?.entries.find(e => `e${e.id}|${e.date}` === b.key) ?? null : null; });
  selectedStudents = computed(() => this.page()?.students.filter(s => this.selected()?.studentIds.includes(s.id)) ?? []);
  gap = computed(() => { const p = this.panel(); return p.type === 'gap' ? p.startsAt : null; });

  /** A quién se le ofrecen lugares: alumnos de la plataforma y los que anotó por fuera. */
  people = computed(() => {
    const page = this.page(); if (!page) return [];
    const outside = new Map(page.entries.filter(e => e.kind === 'class').map(e => [e.title, e.studentZone]));
    return [...page.students.map(s => ({ key: `s${s.id}`, name: s.name, zone: s.timeZone, conversationId: s.conversationId, studentId: s.id as number | null })),
      ...[...outside].map(([name, zone]) => ({ key: `e${name}`, name, zone, conversationId: null, studentId: null }))];
  });
  target = computed(() => this.people().find(p => p.key === this.offerTo()) ?? null);
  message = computed(() => {
    const target = this.target(), zone = target?.zone; if (!target || !zone || !this.picks().length) return '';
    const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric' });
    const place = { 'America/New_York': 'Eastern', 'America/Chicago': 'Central', 'America/Denver': 'Mountain', 'America/Los_Angeles': 'Pacific', 'Europe/London': 'UK' }[zone] ?? zoneCity(zone);
    return `Hi ${target.name.split(' ')[0]}! These times are open for you (${place} time):\n${[...this.picks()].sort().map(at => `- ${day.format(new Date(at))}, ${studentClock(at, zone)}`).join('\n')}\nWhich one works best for you?`;
  });

  formStart = computed(() => { const f = this.form(); return f && /T\d{2}:\d{2}$/.test(f.localStart) ? instantOf(f.localStart.slice(0, 10), minutesOf(f.localStart.slice(11)), this.teacherZone()) : null; });
  formReady = computed(() => { const f = this.form(); return !!f && !!f.title.trim() && !!this.formStart() && (f.kind === 'busy' || !!f.zone); });
  /** TZ-15: antes de guardar una clase semanal se ve cómo queda después del próximo cambio de hora. */
  formPreview = computed(() => {
    const f = this.form(), at = this.formStart(); if (!f || f.kind === 'busy' || !f.zone || !at) return null;
    const own = this.teacherZone(), wall = wallOf(at, own), theirs = wallOf(at, f.zone);
    const out = { mine: clock(wall.minutes), theirs: this.studentTime(at, f.zone), change: null as { date: string; mine: string; theirs: string } | null };
    if (f.weekly) for (let week = 1; week <= 53; week++) {
      const later = f.keeps === 'teacher' ? instantOf(addDays(wall.date, week * 7), wall.minutes, own) : instantOf(addDays(theirs.date, week * 7), theirs.minutes, f.zone);
      if (later && difference(f.zone, own, later) !== difference(f.zone, own, at)) { const w = wallOf(later, own); out.change = { date: this.format(w.date, { day: 'numeric', month: 'long' }), mine: clock(w.minutes), theirs: this.studentTime(later, f.zone) }; break; }
    }
    return out;
  });

  constructor() {
    effect(() => { const zone = this.zone(); this.version(); untracked(() => { if (!this.monday()) this.monday.set(mondayOf(wallOf(this.now(), zone).date)); this.load(!!this.page()); }); });
    effect(() => { if (this.isCurrent()) { const next = this.next(); untracked(() => this.nextKept.set(next)); } });
    const document = inject(DOCUMENT);
    const timer = setInterval(() => { this.now.set(Date.now()); if (document.visibilityState === 'visible' && !this.busy()) this.load(true); }, 30_000);
    inject(DestroyRef).onDestroy(() => { clearInterval(timer); this.request?.unsubscribe(); });
  }
  load(quiet = false): void {
    this.request?.unsubscribe(); if (!quiet) { this.loading.set(true); this.failed.set(false); }
    const edge = (date: string) => instantOf(date, 0, this.teacherZone()) ?? `${date}T00:00:00.000Z`;
    // Una semana antes (asistencias sin marcar) y una después (la próxima clase del viernes a la noche).
    this.request = this.api.week(edge(addDays(this.monday(), -7)), edge(addDays(this.monday(), 14))).subscribe({
      next: page => { this.page.set(page); this.now.set(Date.now()); this.loading.set(false); this.failed.set(false); },
      error: () => { this.loading.set(false); if (!quiet || !this.page()) this.failed.set(true); }
    });
  }
  go(monday: string): void { this.monday.set(monday); if (!this.offering()) this.home(); this.load(true); }
  move(weeks: number): void { this.go(addDays(this.monday(), weeks * 7)); }
  goToday(): void { this.go(mondayOf(this.today().date)); }
  seeChange(date: string): void { this.go(mondayOf(addDays(date, 1))); }
  home(): void { this.panel.set({ type: 'home' }); this.form.set(null); this.asking.set(null); }

  format(date: string, options: Intl.DateTimeFormatOptions): string { return new Intl.DateTimeFormat(this.i18n.intlLocale(), { ...options, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)).replace(/^(\p{L}+), (?=\d)/u, '$1 '); }
  title = computed(() => { const dates = this.dates(), f = new Intl.DateTimeFormat(this.i18n.intlLocale(), { day: 'numeric', month: 'long', timeZone: 'UTC' }); return dates.length ? f.formatRange(new Date(`${dates[0]}T00:00:00Z`), new Date(`${dates.at(-1)}T00:00:00Z`)) : ''; });
  dayTime(instant: string): string { const w = wallOf(instant, this.teacherZone()); return `${this.format(w.date, { weekday: 'long', day: 'numeric', month: 'long' })}, ${clock(w.minutes)}`; }
  mine(instant: string): string { return clock(wallOf(instant, this.teacherZone()).minutes); }
  zoneName(zone: string): string { const key = zoneKey(groupOf(zone)); return key ? this.i18n.t(key) : zoneCity(zone); }
  /** Hora del alumno; si para él es otro día, se aclara cuál (TZ-08). */
  studentTime(instant: string, zone: string): string {
    const theirs = wallOf(instant, zone), own = wallOf(instant, this.teacherZone());
    return studentClock(instant, zone) + (theirs.date === own.date ? '' : ` (${this.format(theirs.date, { weekday: 'short' }).replace('.', '')})`);
  }
  blockTime(b: Block): string { return b.zone ? `${this.studentTime(b.startsAt, b.zone)} ${b.zone === LONDON ? 'UK' : this.zoneName(b.zone)}` : b.type === 'busy' ? '' : b.studentIds.length > 1 ? clock(b.start) : this.i18n.t('agenda.noZone'); }
  blockLabel(b: Block): string { return [b.title, this.dayTime(b.startsAt), this.blockTime(b), b.problem ? this.i18n.t(`agenda.problem.${b.problem}`) : ''].filter(Boolean).join('. '); }
  hourLabel(minutes: number): string { const at = instantOf(addDays(this.monday(), 1), minutes, this.teacherZone()); return at ? studentClock(at, this.shownZone()) : ''; }
  readonly clock = clock; readonly flagOf = flagOf;
  private differenceText(minutes: number): string {
    if (!minutes) return this.i18n.t('agenda.same');
    return this.i18n.t(minutes < 0 ? 'agenda.behind' : 'agenda.ahead', { hours: this.i18n.formatNumber(Math.abs(minutes) / 60, { maximumFractionDigits: 2 }) });
  }
  private sampleTime(zone: string): string { const at = instantOf(addDays(this.monday(), 1), 960, this.teacherZone()); return at ? this.i18n.t('agenda.sample', { time: this.studentTime(at, zone).replace(':00 ', ' ') }) : ''; }
  minutesTo(b: Block): number { return Math.ceil((Date.parse(b.startsAt) - this.now()) / 60000); }

  select(b: Block): void { this.asking.set(null); this.form.set(null); this.panel.set({ type: 'block', key: b.key }); if (b.zone) this.shownZone.set(groupOf(b.zone)); this.reveal(); }
  tapGap(startsAt: string): void {
    if (this.offering()) { if (this.target()?.zone) this.picks.update(p => p.includes(startsAt) ? p.filter(x => x !== startsAt) : [...p, startsAt]); return; }
    this.form.set(null); this.panel.set({ type: 'gap', startsAt }); this.reveal();
  }
  /** En pantallas angostas el panel queda debajo del calendario: se lleva a la vista. */
  private reveal(): void { setTimeout(() => { const panel = this.panelBox()?.nativeElement; if (panel && typeof matchMedia === 'function' && matchMedia('(max-width: 1100px)').matches) panel.scrollIntoView({ block: 'nearest' }); }); }
  /** En el bloque entra el nombre y la inicial; el nombre completo está en el panel. */
  short(title: string): string { return title.split(', ').map(n => { const [first, ...rest] = n.split(' '); return rest.length ? `${first} ${rest.at(-1)![0]}.` : first; }).join(', '); }
  startOffer(): void { this.picks.set([]); this.offerTo.set(''); this.form.set(null); this.panel.set({ type: 'offer' }); this.reveal(); }
  chooseTarget(key: string): void { this.offerTo.set(key); this.picks.set([]); const zone = this.target()?.zone; if (zone) this.shownZone.set(groupOf(zone)); }
  copy(): void {
    const done = () => this.toast.success(this.i18n.t('agenda.copied')), fail = () => this.toast.error(this.i18n.t('agenda.copyFailed'));
    if (navigator.clipboard) navigator.clipboard.writeText(this.message()).then(done, fail); else fail();
  }
  send(): void {
    const target = this.target(); if (!target?.conversationId || this.busy() || !this.message()) return;
    this.busy.set(true);
    this.chat.send(target.conversationId, this.messageId, this.message()).subscribe({
      next: () => { this.busy.set(false); this.messageId = crypto.randomUUID(); this.toast.success(this.i18n.t('agenda.sent', { name: target.name })); this.home(); },
      error: error => { this.busy.set(false); if (error.status >= 400 && error.status < 500) this.messageId = crypto.randomUUID(); this.toast.error(this.i18n.errorMessage(error)); }
    });
  }
  saveZone(change: { studentId: number; timeZone: string }): void { this.run(this.api.saveZone(change.studentId, change.timeZone), 'agenda.saved'); }

  newEntry(kind: 'class' | 'busy', startsAt?: string): void {
    const at = startsAt ? wallOf(startsAt, this.teacherZone()) : null, zone = this.shownZone();
    this.asking.set(null);
    this.form.set({ kind, title: kind === 'busy' ? this.i18n.t('agenda.busy') : '', zone: kind === 'class' ? zone : null, localStart: at ? `${at.date}T${clock(at.minutes)}` : '', minutes: this.page()?.hours.offerMinutes ?? 30, weekly: kind === 'class', keeps: 'student', editing: null });
    this.panel.set({ type: 'entry' }); this.reveal();
  }
  editEntry(e: AgendaEntry): void {
    const at = wallOf(e.startsAt, this.teacherZone());
    this.asking.set(null);
    this.form.set({ kind: e.kind, title: e.title, zone: e.studentZone, localStart: `${at.date}T${clock(at.minutes)}`, minutes: e.minutes, weekly: e.weekly, keeps: e.kind === 'class' && e.anchorZone !== e.studentZone ? 'teacher' : 'student', editing: e });
    this.panel.set({ type: 'entry' });
  }
  patch(value: Partial<EntryForm>): void { this.form.update(f => f && { ...f, ...value }); }
  saveEntry(scope?: EntryScope): void {
    const f = this.form(); if (!f || !this.formReady() || this.busy()) return;
    if (f.editing?.weekly && !scope) { this.asking.set('save'); return; }
    const entry: EntryDraft = { kind: f.kind, title: f.title.trim(), localStart: f.localStart, minutes: f.minutes, weekly: f.weekly && scope !== 'one', ...(f.kind === 'class' ? { studentZone: f.zone!, keeps: f.keeps } : {}) };
    this.run(f.editing ? this.api.changeEntry(f.editing.id, entry, f.editing.date, scope ?? 'one') : this.api.addEntry(entry), 'agenda.saved', () => this.home());
  }
  removeEntry(e: AgendaEntry, scope?: EntryScope): void {
    if (e.weekly && !scope) { this.asking.set('remove'); return; }
    this.run(this.api.removeEntry(e.id, e.date, scope ?? 'one'), 'agenda.removed', () => this.home());
  }
  dismissGoogle(b: Block): void { this.run(this.api.dismissGoogle(b.id), 'agenda.dismissed', () => this.home()); }
  private run(source: import('rxjs').Observable<unknown>, message: string, done?: () => void): void {
    this.busy.set(true);
    source.subscribe({ next: () => { this.busy.set(false); this.toast.success(this.i18n.t(message)); done?.(); this.load(true); }, error: error => { this.busy.set(false); this.toast.error(this.i18n.errorMessage(error)); } });
  }
}
