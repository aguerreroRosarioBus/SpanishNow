import { currencyDigits } from './money-input';

/** Formatea un importe en la unidad mínima de su moneda (4900 'usd' → $49.00; 150000 'pyg' → PYG 150,000). */
export function formatPrice(cents: number | undefined | null, currency: string | undefined | null, locale = 'en-US'): string {
  let amount = (cents ?? 0) / 100;
  try {
    amount = (cents ?? 0) / 10 ** currencyDigits(currency || 'usd');
    return new Intl.NumberFormat(locale, { style: 'currency', currency: (currency || 'usd').toUpperCase() }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${(currency || '').toUpperCase()}`.trim();
  }
}
