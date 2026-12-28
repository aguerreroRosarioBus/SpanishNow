/** Fechas civiles (AAAA-MM-DD): nunca pasan por la zona horaria del dispositivo. */
export const isDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
};

export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** Mismo día de otro mes; si no existe (31 de febrero), el último de ese mes. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Seis semanas que cubren el mes de `date`, con el primer día de la semana pedido (0 = domingo). */
export function monthGrid(date: string, weekStart: number): string[] {
  const first = `${date.slice(0, 7)}-01`;
  const shift = (new Date(`${first}T00:00:00Z`).getUTCDay() - weekStart + 7) % 7;
  return Array.from({ length: 42 }, (_, i) => addDays(first, i - shift));
}

/** En español se escribe día/mes; en inglés, mes/día. */
export function formatDate(value: string, monthFirst: boolean): string {
  if (!isDate(value)) return '';
  const [y, m, d] = value.split('-');
  return monthFirst ? `${m}/${d}/${y}` : `${d}/${m}/${y}`;
}

/** Acepta 5/1/2027, 05-01-27 o 05012027. Devuelve '' si no es una fecha real. */
export function parseDate(text: string, monthFirst: boolean): string {
  const clean = text.trim();
  const parts = /^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{4}|\d{2})$/.exec(clean) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(clean);
  if (!parts) return '';
  const [day, month] = monthFirst ? [parts[2], parts[1]] : [parts[1], parts[2]];
  const year = parts[3].length === 2 ? `20${parts[3]}` : parts[3];
  const value = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return isDate(value) ? value : '';
}

/** Hora de 24 horas: acepta 9, 930, 9:30, 21.15 o 9:30 pm. Devuelve '' si no es una hora real. */
export function parseTime(text: string): string {
  const parts = /^(\d{1,2})[:.h]?(\d{2})?\s*(am|pm|a\.?\s?m\.?|p\.?\s?m\.?)?$/i.exec(text.trim());
  if (!parts) return '';
  let hour = Number(parts[1]);
  const minute = Number(parts[2] ?? 0);
  if (parts[3]) {
    if (hour < 1 || hour > 12) return '';
    hour = (hour % 12) + (/^p/i.test(parts[3]) ? 12 : 0);
  }
  return hour < 24 && minute < 60 ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` : '';
}
