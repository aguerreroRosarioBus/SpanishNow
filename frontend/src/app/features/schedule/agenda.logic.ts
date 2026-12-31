import { inTimeZone, resolveLocalIntent, TimeError } from '../../core/time/class-time';
import { AgendaHours, AgendaPage, WeeklyHours } from '../../core/services/agenda.service';

export type Flag = 'ar' | 'us' | 'uk' | null;
/** Zonas que se ofrecen primero: las que usan casi todos los alumnos. El resto se busca. */
export const COMMON_ZONES = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London'];
const NAMED: Record<string, string> = {
  'America/New_York': 'east', 'America/Detroit': 'east', 'America/Chicago': 'central', 'America/Denver': 'mountain', 'America/Boise': 'mountain',
  'America/Phoenix': 'arizona', 'America/Los_Angeles': 'pacific', 'America/Anchorage': 'alaska', 'Pacific/Honolulu': 'hawaii', 'Europe/London': 'uk', 'Europe/Paris': 'europe'
};
const SAME = new Map<string, string>();
/** Zonas que cambian la hora igual se muestran como una sola: Toronto es «Este»; Praga, Roma o Berlín son «Europa». */
export function groupOf(zone: string): string {
  if (NAMED[zone] || zone.startsWith('America/Argentina/')) return zone;
  let found = SAME.get(zone);
  if (!found) {
    const year = new Date().getUTCFullYear(), days = [0, 1].flatMap(y => [[0, 15], [2, 20], [6, 15], [9, 28], [10, 3], [10, 20]].map(([m, d]) => Date.UTC(year + y, m, d, 12)));
    found = Object.keys(NAMED).find(named => days.every(at => offsetMinutes(named, at) === offsetMinutes(zone, at))) ?? zone;
    SAME.set(zone, found);
  }
  return found;
}
/** Clave de traducción del nombre corto, o null si se muestra la ciudad. */
export const zoneKey = (zone: string): string | null => NAMED[zone] ? `agenda.zone.${NAMED[zone]}` : null;
export const zoneCity = (zone: string): string => zone.split('/').pop()!.replaceAll('_', ' ');
export function flagOf(zone: string): Flag {
  if (zone.startsWith('America/Argentina/') || ['America/Buenos_Aires', 'America/Cordoba'].includes(zone)) return 'ar';
  if (zone === 'Europe/London') return 'uk';
  return NAMED[zone] || /^America\/(Indiana|Kentucky|North_Dakota)\//.test(zone) ? 'us' : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const clock = (minutes: number): string => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
export const minutesOf = (value: string): number => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
}
/** 1 = lunes … 7 = domingo. */
export const weekday = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
export const mondayOf = (date: string): string => addDays(date, 1 - weekday(date));
/** Fecha y minutos del día de un instante, vistos en una zona. */
export function wallOf(instant: string | number, zone: string): { date: string; minutes: number } {
  const local = inTimeZone(new Date(instant).toISOString(), zone).localStart;
  return { date: local.slice(0, 10), minutes: minutesOf(local.slice(11, 16)) };
}
/** Hora de pared → instante con las reglas compartidas. Si el reloj la salta o la repite, no se ofrece (null). */
export function instantOf(date: string, minutes: number, zone: string): string | null {
  const intent = { localStart: `${date}T${clock(minutes)}`, timeZone: zone, offset: '+00:00', minutes: 1 };
  try { return resolveLocalIntent(intent).startsAt; } catch (error) {
    const offset = (error as TimeError).params?.['expectedOffset'];
    try { return typeof offset === 'string' ? resolveLocalIntent({ ...intent, offset }).startsAt : null; } catch { return null; }
  }
}
export function offsetMinutes(zone: string, instant: string | number): number {
  const value = inTimeZone(new Date(instant).toISOString(), zone).offset;
  return (value[0] === '-' ? -1 : 1) * minutesOf(value.slice(1));
}
/** Cuánto adelanta (+) o atrasa (−) `zone` respecto de la docente en ese momento, en minutos. */
export const difference = (zone: string, teacherZone: string, instant: string | number): number => offsetMinutes(zone, instant) - offsetMinutes(teacherZone, instant);
/** «5:00 pm», como se la dicen los alumnos. */
export function studentClock(instant: string | number, zone: string): string {
  const { minutes } = wallOf(instant, zone), h = Math.floor(minutes / 60);
  return `${h % 12 || 12}:${pad(minutes % 60)} ${h < 12 ? 'am' : 'pm'}`;
}
/** Primer día, después de `date`, en que cambia la diferencia con esa zona. */
export function nextChange(zone: string, teacherZone: string, date: string, limit = 370): string | null {
  const noon = (d: string) => Date.parse(`${d}T18:00:00Z`);
  let before = difference(zone, teacherZone, noon(date));
  for (let i = 1; i <= limit; i++) { const day = addDays(date, i), now = difference(zone, teacherZone, noon(day)); if (now !== before) return day; before = now; }
  return null;
}
/** Horario de verano: el desplazamiento es mayor que el menor del año. */
export function isSummer(zone: string, instant: number): boolean {
  const year = new Date(instant).getUTCFullYear();
  return offsetMinutes(zone, instant) > Math.min(offsetMinutes(zone, Date.UTC(year, 0, 1)), offsetMinutes(zone, Date.UTC(year, 6, 1)));
}

export interface Block {
  key: string; type: 'session' | 'move' | 'class' | 'busy'; id: number; title: string; zone: string | null; studentIds: number[];
  date: string; start: number; end: number; startsAt: string; endsAt: string; status: 'confirmed' | 'waiting' | 'done' | 'busy';
  attendancePending: boolean; problem: 'overlap' | 'outside' | 'dayOff' | 'google' | null; lane: number; lanes: number;
}
export const rangesOf = (hours: WeeklyHours | null, daysOff: string[], date: string): [number, number][] =>
  !hours || daysOff.includes(date) ? [] : (hours[weekday(date)] || []).map(([a, b]) => [minutesOf(a), minutesOf(b)]);

const DONE = ['completed', 'student_no_show', 'teacher_no_show'];
/** Todo lo que ocupa lugar, ubicado en la hora de la docente. Lo cancelado, rechazado o vencido no ocupa. */
export function blocksOf(page: AgendaPage, hours: WeeklyHours | null): Block[] {
  const person = (id: number) => page.students.find(s => s.id === id), now = Date.parse(page.serverNow);
  const place = (item: { startsAt: string; endsAt: string }) => {
    const start = wallOf(item.startsAt, page.timeZone);
    return { date: start.date, start: start.minutes, end: Math.min(1440, start.minutes + (Date.parse(item.endsAt) - Date.parse(item.startsAt)) / 60000), startsAt: item.startsAt, endsAt: item.endsAt };
  };
  const people = (ids: number[]) => ({ studentIds: ids, title: ids.map(id => person(id)?.name ?? '').filter(Boolean).join(', '), zone: ids.length === 1 ? person(ids[0])?.timeZone ?? null : null });
  const base = { attendancePending: false, problem: null, lane: 0, lanes: 1 };
  const list: Block[] = [
    ...page.sessions.filter(s => s.status === 'confirmed' || DONE.includes(s.status) || (['proposed', 'forming'].includes(s.status) && s.waiting)).map(s => ({ ...base, key: `s${s.id}`, type: 'session' as const, id: s.id, ...people(s.studentIds), ...place(s),
      status: DONE.includes(s.status) ? 'done' as const : s.status === 'confirmed' ? 'confirmed' as const : 'waiting' as const, attendancePending: s.attendancePending })),
    ...page.moves.map(m => ({ ...base, key: `m${m.sessionId}`, type: 'move' as const, id: m.sessionId, ...people(m.studentIds), ...place(m), status: 'waiting' as const })),
    ...page.entries.map(e => ({ ...base, key: `e${e.id}|${e.date}`, type: e.kind, id: e.id, title: e.title, zone: e.studentZone, studentIds: [], ...place(e), status: e.kind === 'busy' ? 'busy' as const : 'confirmed' as const }))
  ].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.key.localeCompare(b.key));
  const overlap = (a: Block, b: Block) => a !== b && a.date === b.date && a.start < b.end && b.start < a.end;
  for (const block of list) {
    const clashes = list.filter(o => overlap(block, o));
    if (clashes.length) { block.lanes = 2; block.lane = clashes.some(o => list.indexOf(o) < list.indexOf(block) && o.lane === 0) ? 1 : 0; }
    // Solo se avisa de lo que todavía se puede resolver.
    if (block.type === 'busy' || Date.parse(block.endsAt) <= now || block.status === 'done') continue;
    if (clashes.length) block.problem = 'overlap';
    else if (hours) block.problem = page.hours.daysOff.includes(block.date) ? 'dayOff' : rangesOf(hours, page.hours.daysOff, block.date).some(([a, b]) => block.start >= a && block.end <= b) ? null : 'outside';
    if (!block.problem && block.type === 'session' && page.sessions.find(s => s.id === block.id)?.googleBusy) block.problem = 'google';
  }
  return list;
}
/** Lugares libres de un día, cada media hora, donde entra una clase con su pausa. */
export function gapsOf(date: string, blocks: Block[], hours: WeeklyHours | null, rules: AgendaHours, zone: string, notBefore: number): { date: string; start: number; startsAt: string }[] {
  const taken = blocks.filter(b => b.date === date), out: { date: string; start: number; startsAt: string }[] = [];
  for (const [from, to] of rangesOf(hours, rules.daysOff, date)) for (let m = from; m + rules.offerMinutes <= to; m += 30) {
    if (taken.some(b => { const pause = b.type === 'busy' ? 0 : rules.sessionBufferMinutes; return m < b.end + pause && b.start < m + rules.offerMinutes + pause; })) continue;
    const startsAt = instantOf(date, m, zone);
    if (startsAt && Date.parse(startsAt) >= notBefore) out.push({ date, start: m, startsAt });
  }
  return out;
}
/** Filas del calendario: horas con algo adentro a tamaño normal y las demás plegadas. `at` da la posición en medias horas. */
export function gridOf(dates: string[], blocks: Block[], hours: WeeklyHours | null, daysOff: string[]) {
  const spans = [...dates.flatMap(d => rangesOf(hours, daysOff, d)), ...blocks.map(b => [b.start, b.end])];
  if (!hours || !spans.length) spans.push([9 * 60, 18 * 60]);
  const low = Math.floor(Math.min(...spans.map(s => s[0])) / 60) * 60, high = Math.ceil(Math.max(...spans.map(s => s[1])) / 60) * 60;
  const position: Record<number, number> = {}, open: number[] = [], folded: { from: number; to: number }[] = [];
  let size = 0;
  for (let m = low; m < high; m += 60) {
    position[m] = size;
    if (spans.some(([a, b]) => a < m + 60 && b > m)) { open.push(m); size += 2; continue; }
    const last = folded.at(-1);
    if (last?.to === m) last.to = m + 60; else { folded.push({ from: m, to: m + 60 }); size += .7; }
  }
  position[high] = size;
  const at = (m: number) => { const base = Math.min(high, Math.floor(m / 60) * 60), inside = (m - base) / 30; return (position[base] ?? 0) + (open.includes(base) ? inside : 0); };
  return { low, high, size, open, folded, at };
}
