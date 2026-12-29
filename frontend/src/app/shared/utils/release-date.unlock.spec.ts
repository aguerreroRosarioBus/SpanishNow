import { describe, expect, it } from 'vitest';
import { contentLockedFrom, formatUnlockDate } from './release-date';

describe('fecha de apertura', () => {
  it('muestra la fecha elegida en cualquier zona, y un instante en la zona del alumno', () => {
    const locked = contentLockedFrom({ status: 403, error: { code: 'content_locked', availableAt: '2026-12-30T03:00:00.000Z', availableOn: '2026-12-30' } })!;
    expect(formatUnlockDate(locked.availableAt!, 'es', 'America/Los_Angeles')).toBe('30 de diciembre de 2026');
    expect(formatUnlockDate(locked.availableAt!, 'es', 'Asia/Tokyo')).toBe('30 de diciembre de 2026');
    expect(formatUnlockDate('2026-12-30T03:00:00.000Z', 'es', 'America/Los_Angeles')).toBe('29 de diciembre de 2026');
  });
});
