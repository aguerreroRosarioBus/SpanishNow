import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18N_CATALOGS } from '../../core/i18n/i18n.service';
import { AgendaEntry, AgendaPage, AgendaService } from '../../core/services/agenda.service';
import { ChatService } from '../../core/services/chat.service';
import { AGENDA_MESSAGES } from './agenda.messages';
import { SCHEDULE_MESSAGES } from './schedule.messages';
import { blocksOf, difference, flagOf, gapsOf, gridOf, groupOf, instantOf, nextChange, studentClock } from './agenda.logic';
import { WeekAgendaComponent } from './week-agenda.component';
import { WorkHoursComponent } from './work-hours.component';

const AR = 'America/Argentina/Cordoba', NY = 'America/New_York';
const entry = (over: Partial<AgendaEntry> = {}): AgendaEntry => ({ id: 1, kind: 'class', title: 'Emma', studentZone: NY, anchorZone: NY, localStart: '2027-01-04T17:00', minutes: 30, weekly: true, endsOn: null,
  date: '2027-01-04', startsAt: '2027-01-04T22:00:00.000Z', endsAt: '2027-01-04T22:30:00.000Z', shifted: false, ...over });
const page = (over: Partial<AgendaPage> = {}): AgendaPage => ({ serverNow: '2027-01-04T12:00:00.000Z', timeZone: AR, suggestedHours: null,
  hours: { weeklyHours: { 1: [['16:00', '21:00']], 2: [['16:00', '18:00']] }, daysOff: [], offerMinutes: 30, sessionBufferMinutes: 0, minLeadTimeHours: 24 },
  students: [{ id: 7, name: 'Noah Demo', conversationId: 70, timeZone: 'America/Los_Angeles', notedTimeZone: null, accountTimeZone: 'America/Los_Angeles', hasPackage: true }],
  sessions: [{ id: 5, status: 'confirmed', kind: 'individual', minutes: 50, startsAt: '2027-01-05T19:00:00.000Z', endsAt: '2027-01-05T19:50:00.000Z', studentIds: [7], attendancePending: false, waiting: false }],
  moves: [], entries: [entry()], ...over });

describe('W39: cálculo de la agenda', () => {
  it('la diferencia con EE. UU. y su próximo cambio salen de las reglas de cada zona', () => {
    expect(difference(NY, AR, '2027-01-05T18:00:00Z')).toBe(-120);
    expect(difference(NY, AR, '2027-03-15T18:00:00Z')).toBe(-60);
    expect(difference('Europe/London', AR, '2027-01-05T18:00:00Z')).toBe(180);
    expect(nextChange(NY, AR, '2027-01-08')).toBe('2027-03-14');
    expect(nextChange('America/Phoenix', AR, '2027-01-08')).toBeNull();
    expect([AR, NY, 'America/Phoenix', 'Europe/London', 'Europe/Warsaw'].map(flagOf)).toEqual(['ar', 'us', 'us', 'uk', null]);
    expect(['America/Toronto', 'Europe/Prague', 'Australia/Sydney', AR].map(groupOf)).toEqual([NY, 'Europe/Paris', 'Australia/Sydney', AR]);
    expect(studentClock('2027-01-05T17:00:00Z', NY)).toBe('12:00 pm');
  });
  it('una hora que el reloj salta no se ofrece', () => {
    expect(instantOf('2027-03-14', 150, NY)).toBeNull();
    expect(instantOf('2027-03-14', 180, NY)).toBe('2027-03-14T07:00:00.000Z');
  });
  it('los lugares libres respetan clases, pausa, lo ocupado, los días libres y la anticipación', () => {
    const p = page(), hours = p.hours.weeklyHours, blocks = blocksOf(p, hours), starts = (rules = p.hours, from = 0) => gapsOf('2027-01-04', blocks, hours, rules, AR, from).map(g => g.start / 60);
    expect(starts()).toEqual([16, 16.5, 17, 17.5, 18, 18.5, 19.5, 20, 20.5]);
    expect(starts({ ...p.hours, sessionBufferMinutes: 10 })).toEqual([16, 16.5, 17, 17.5, 18, 20, 20.5]);
    expect(starts({ ...p.hours, offerMinutes: 50 })).toEqual([16, 16.5, 17, 17.5, 18, 19.5, 20]);
    expect(starts({ ...p.hours, daysOff: ['2027-01-04'] })).toEqual([]);
    expect(starts(p.hours, Date.parse('2027-01-04T23:00:00Z'))).toEqual([20, 20.5]);
  });
  it('avisa lo que queda fuera de horario o superpuesto y no ocupa lugar con lo cancelado o vencido', () => {
    const base = page().sessions[0], p = page({ sessions: [base, { ...base, id: 6, status: 'cancelled' }, { ...base, id: 8, status: 'proposed', waiting: false }],
      entries: [entry(), entry({ id: 2, title: 'Mia', startsAt: '2027-01-05T19:30:00.000Z', endsAt: '2027-01-05T20:00:00.000Z' }), entry({ id: 3, title: 'Jack', startsAt: '2027-01-04T18:00:00.000Z', endsAt: '2027-01-04T18:30:00.000Z' })] });
    expect(blocksOf(p, p.hours.weeklyHours).map(b => [b.key.split('|')[0], b.problem, b.lane])).toEqual([['e3', 'outside', 0], ['e1', null, 0], ['s5', 'overlap', 0], ['e2', 'overlap', 1]]);
  });
  it('pliega las horas en las que no da clases', () => {
    const grid = gridOf(['2027-01-04'], [], { 1: [['09:30', '10:30'], ['16:00', '18:00']] }, []);
    expect(grid.folded).toEqual([{ from: 660, to: 960 }]);
    expect([grid.at(570), grid.at(960) > grid.at(660), grid.at(1080)]).toEqual([1, true, grid.size]);
  });
});

describe('W39: pantallas de la agenda', () => {
  let api: Record<'week' | 'saveHours' | 'saveZone' | 'addEntry' | 'changeEntry' | 'removeEntry' | 'dismissGoogle', ReturnType<typeof vi.fn>>, chat: { send: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    localStorage.clear(); localStorage.setItem('spanishnow.locale', 'es');
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2027-01-04T12:00:00Z') });
    api = { week: vi.fn(() => of(page())), saveHours: vi.fn(() => of(page().hours)), saveZone: vi.fn(() => of({})), addEntry: vi.fn(() => of({ id: 9 })), changeEntry: vi.fn(() => of({ id: 9 })), removeEntry: vi.fn(() => of({ removed: true })), dismissGoogle: vi.fn(() => of({ dismissed: true })) };
    chat = { send: vi.fn(() => of({})) };
    TestBed.configureTestingModule({ providers: [{ provide: AgendaService, useValue: api }, { provide: ChatService, useValue: chat },
      { provide: I18N_CATALOGS, multi: true, useValue: AGENDA_MESSAGES }, { provide: I18N_CATALOGS, multi: true, useValue: SCHEDULE_MESSAGES }] });
  });
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); localStorage.clear(); });
  const open = () => { const f = TestBed.createComponent(WeekAgendaComponent); f.componentRef.setInput('zone', AR); f.detectChanges(); f.detectChanges(); return f; };
  const el = (f: { nativeElement: HTMLElement }, q: string) => f.nativeElement.querySelector<HTMLElement>(q)!;

  it('cada clase muestra la hora del alumno, con banderas y la diferencia de la semana', () => {
    const f = open();
    expect(el(f, '[data-key="e1|2027-01-04"]').textContent).toContain('5:00 pm Este');
    expect(el(f, '[data-key="s5"]').textContent).toContain('11:00 am Pacífico');
    expect(el(f, `[data-zone="${NY}"]`).textContent).toContain('2 h menos');
    expect([...f.nativeElement.querySelectorAll('.axis-head svg')].map((s: Element) => s.getAttribute('aria-label'))).toEqual(['Argentina', 'Estados Unidos']);
    expect(f.nativeElement.textContent).toContain('domingo 14 de marzo');
    expect(el(f, '[data-testid="clock-change"]')).toBeNull();
    f.destroy();
  });
  it('en la semana del cambio de hora dice qué clases se corrieron para ella', () => {
    api.week.mockReturnValue(of(page({ entries: [entry({ date: '2027-03-15', startsAt: '2027-03-15T21:00:00.000Z', endsAt: '2027-03-15T21:30:00.000Z' })] })));
    const f = open(); f.componentInstance.seeChange('2027-03-14'); f.detectChanges();
    expect(f.componentInstance.monday()).toBe('2027-03-15');
    expect(el(f, '[data-testid="clock-change"]').textContent).toContain('el alumno conserva la suya: Emma');
    f.destroy();
  });
  it('ofrece lugares en la hora del alumno, con 24 horas de anticipación, y los manda por el chat una sola vez', () => {
    const f = open(), c = f.componentInstance;
    c.startOffer(); c.chooseTarget('s7'); f.detectChanges();
    expect(f.nativeElement.querySelectorAll('[data-date="2027-01-04"] .gap')).toHaveLength(0);
    const gaps = f.nativeElement.querySelectorAll('[data-date="2027-01-05"] .gap') as NodeListOf<HTMLElement>;
    expect([...gaps].map(g => g.textContent!.trim())).toEqual(['12:00 pm', '12:30 pm']);
    gaps[0].click(); f.detectChanges();
    expect(c.message()).toContain('Hi Noah! These times are open for you (Pacific time):\n- Tuesday, January 5, 12:00 pm');
    c.send(); expect(chat.send).toHaveBeenCalledExactlyOnceWith(70, expect.any(String), expect.stringContaining('12:00 pm'));
    f.destroy();
  });
  it('anota una clase por fuera semanal y antes de guardar muestra cómo queda tras el cambio de hora', () => {
    const f = open(), c = f.componentInstance;
    c.newEntry('class', '2027-01-04T22:30:00.000Z'); c.patch({ title: ' Oscar ', zone: NY }); f.detectChanges();
    expect(el(f, '[data-testid="entry-preview"]').textContent).toContain('19:30 para ti, 5:30 pm para el alumno.');
    expect(el(f, '[data-testid="entry-preview"]').textContent).toContain('Desde el 15 de marzo: 18:30 para ti, 5:30 pm para el alumno.');
    c.patch({ keeps: 'teacher' }); f.detectChanges();
    expect(el(f, '[data-testid="entry-preview"]').textContent).toContain('19:30 para ti, 6:30 pm para el alumno.');
    el(f, '[data-testid="save-entry"]').click();
    expect(api.addEntry).toHaveBeenCalledWith({ kind: 'class', title: 'Oscar', localStart: '2027-01-04T19:30', minutes: 30, weekly: true, studentZone: NY, keeps: 'teacher' });
    f.destroy();
  });
  it('cambiar o quitar una semanal pregunta si es solo esa o también las siguientes', () => {
    const f = open(), c = f.componentInstance;
    c.select(c.blocks().find(b => b.key === 'e1|2027-01-04')!); f.detectChanges();
    c.removeEntry(c.selectedEntry()!); expect(api.removeEntry).not.toHaveBeenCalled(); expect(c.asking()).toBe('remove');
    c.removeEntry(c.selectedEntry()!, 'following'); expect(api.removeEntry).toHaveBeenCalledWith(1, '2027-01-04', 'following');
    c.editEntry(entry()); c.saveEntry(); expect(api.changeEntry).not.toHaveBeenCalled();
    c.saveEntry('one'); expect(api.changeEntry).toHaveBeenCalledWith(1, expect.objectContaining({ weekly: false, localStart: '2027-01-04T19:00' }), '2027-01-04', 'one');
    f.destroy();
  });
  it('un lugar libre abre la propuesta y una clase de la plataforma abre su ficha', () => {
    const f = open(), propose = vi.fn(), session = vi.fn();
    f.componentInstance.propose.subscribe(propose); f.componentInstance.openSession.subscribe(session);
    (f.nativeElement.querySelector('[data-date="2027-01-04"] .gap') as HTMLElement).click(); f.detectChanges();
    el(f, '[data-testid="gap-propose"]').click(); expect(propose).toHaveBeenCalledWith('2027-01-04T19:00:00.000Z');
    el(f, '[data-key="s5"]').click(); f.detectChanges(); el(f, '[data-testid="open-session"]').click(); expect(session).toHaveBeenCalledWith(5);
    f.destroy();
  });
  it('avisa de una clase sobre algo ocupado en Google y deja descartarlo', () => {
    const p = page(); api.week.mockReturnValue(of({ ...p, sessions: [{ ...p.sessions[0], startsAt: '2027-01-05T19:00:00.000Z', endsAt: '2027-01-05T19:50:00.000Z', googleBusy: true }] }));
    const f = open();
    expect(el(f, '[data-testid="problems"]').textContent).toContain('Noah Demo');
    el(f, '[data-key="s5"]').click(); f.detectChanges();
    expect(el(f, '[data-testid="agenda-panel"]').textContent).toContain('Tu Google Calendar marca algo a esta hora. La clase está confirmada.');
    api.week.mockReturnValue(of(p)); el(f, '[data-testid="dismiss-google"]').click(); f.detectChanges();
    expect(api.dismissGoogle).toHaveBeenCalledExactlyOnceWith(5); expect(el(f, '[data-testid="problems"]')).toBeNull();
    f.destroy();
  });
  it('la primera vez propone el horario según sus clases y lo guarda sin pausa', () => {
    const first = page({ suggestedHours: { 1: [['16:00', '21:00']] } }); first.hours = { ...first.hours, weeklyHours: null, sessionBufferMinutes: 10 };
    const f = TestBed.createComponent(WorkHoursComponent); f.componentRef.setInput('page', first); f.detectChanges();
    const c = f.componentInstance;
    expect(el(f, '[data-testid="hours-suggested"]')).toBeTruthy(); expect(c.dirty()).toBe(true);
    c.set(1, 0, 1, '15:00'); expect(c.valid()).toBe(false); c.save(); expect(api.saveHours).not.toHaveBeenCalled();
    c.set(1, 0, 1, '20:00'); c.toggle(3); c.copyMonday(); c.addDay('2027-01-20'); c.save();
    expect(api.saveHours).toHaveBeenCalledWith({ weeklyHours: { 1: [['16:00', '20:00']], 3: [['16:00', '20:00']] }, daysOff: ['2027-01-20'], sessionBufferMinutes: 0, offerMinutes: 30 });
    f.destroy();
  });
  it('catálogo con las mismas claves en ambos idiomas', () => { expect(Object.keys(AGENDA_MESSAGES.en)).toEqual(Object.keys(AGENDA_MESSAGES.es)); });
});
