import { describe, expect, it } from 'vitest';
import { formatPrice } from './money';

describe('formatPrice', () => {
  it('respeta los decimales de cada moneda', () => {
    expect(formatPrice(4900, 'usd')).toBe('$49.00');
    expect(formatPrice(150000, 'pyg')).toContain('150,000');
    expect(formatPrice(150000, 'pyg')).not.toContain('1,500.00');
    expect(formatPrice(2500000, 'ars', 'es-AR')).toContain('25.000,00');
  });
});
