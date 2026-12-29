/** Contenido por fechas (drip): textos de «Disponible el …». Funciones puras. */

/** Fecha larga en el idioma pedido (p. ej. «21 de octubre de 2026»). '' si la fecha no es válida. */
export function formatAvailableDate(iso: string | null | undefined, locale = 'es', month: 'long' | 'short' = 'long'): string {
  if (!iso) return '';
  // Fecha pura «YYYY-MM-DD» (releaseAt): se formatea en UTC para no correrla un día en zonas con offset negativo
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  // En corto, «30 dic 2026» y no «30 de dic de 2026» (así escribe las fechas cortas el español de Argentina en algunos navegadores).
  const shown = month === 'short' && locale.startsWith('es') ? 'es' : locale;
  return new Intl.DateTimeFormat(shown, { day: 'numeric', month, year: 'numeric', ...(dateOnly ? { timeZone: 'UTC' } : {}) }).format(date);
}

/**
 * Fecha de apertura tal como se le muestra al alumno: la que eligió la docente ('YYYY-MM-DD') no cambia con la zona de quien
 * la lee; un instante (días desde la inscripción) se muestra en su zona.
 */
export function formatUnlockDate(value: string, locale: string, timeZone: string): string {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: dateOnly ? 'UTC' : timeZone }).format(date);
}

/** true si la unidad sigue bloqueada para el momento `now`. */
export function isStillLocked(availableAt: string | null | undefined, now = Date.now()): boolean {
  if (!availableAt) return false;
  const time = new Date(availableAt).getTime();
  return Number.isFinite(time) && time > now;
}

/** Error 403 de contenido bloqueado (`code: 'content_locked'`). */
export function contentLockedFrom(error: unknown): { availableAt: string | null } | null {
  const e = error as { status?: number; error?: { code?: string; availableAt?: string | null; availableOn?: string | null } } | null;
  // `availableOn` es la fecha elegida: es la que se muestra cuando viene.
  if (e?.status === 403 && e.error?.code === 'content_locked') return { availableAt: e.error.availableOn ?? e.error.availableAt ?? null };
  return null;
}
