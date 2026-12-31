import { I18nService } from '../../core/i18n/i18n.service';

/** «4 clases de 50 minutos»: se arma con los datos del paquete, no con el nombre interno que le puso el docente. */
export const packageTitle = (i18n: I18nService, p: { sessionsCount: number; minutesPerSession: number }) =>
  i18n.t('packages.shop.title', { count: p.sessionsCount, minutes: p.minutesPerSession });

/** Precio para leer de un vistazo: «USD 100» en vez de «USD 100,00». Con centavos se muestran siempre. */
export const shortMoney = (i18n: I18nService, amount: number, currency: string) =>
  i18n.formatMoney(amount, currency).replace(/[.,]00$/, '');

/** «USD 25» por clase, solo si el total se reparte exacto. */
export const perClass = (i18n: I18nService, p: { sessionsCount: number }, amount: number, currency: string) =>
  p.sessionsCount > 1 && amount % p.sessionsCount === 0 ? shortMoney(i18n, amount / p.sessionsCount, currency) : '';

export const firstName = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0];
