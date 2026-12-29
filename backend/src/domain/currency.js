// Importes de cursos: siempre en la unidad mínima de su moneda (centavos en USD; guaraníes enteros en PYG).

// Monedas en las que una docente puede poner precio o descuento. Lo que informa Hotmart puede llegar en cualquier otra.
const COURSE_CURRENCIES = ['usd', 'eur', 'gbp', 'ars'];

function currencyDigits(currency) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: String(currency).toUpperCase() }).resolvedOptions().maximumFractionDigits;
  } catch {
    return 2;
  }
}

/** 1999 usd -> "19.99"; 150000 pyg -> "150000". Aritmética entera: nunca pierde centavos. */
function decimalString(minor, currency = 'usd') {
  const digits = currencyDigits(currency);
  const sign = minor < 0 ? '-' : '';
  const text = String(Math.abs(Math.trunc(minor))).padStart(digits + 1, '0');
  return digits ? `${sign}${text.slice(0, -digits)}.${text.slice(-digits)}` : `${sign}${text}`;
}

const toNumber = (minor, currency) => minor / 10 ** currencyDigits(currency);

module.exports = { COURSE_CURRENCIES, currencyDigits, decimalString, toNumber };
