import { describe, expect, it } from 'vitest';
import { contentLockedFrom, formatAvailableDate, isStillLocked } from './release-date';

describe('release-date', () => {
  it('formatea la fecha en español y en inglés', () => {
    expect(formatAvailableDate('2026-10-21T15:00:00.000Z', 'es')).toBe('21 de octubre de 2026');
    expect(formatAvailableDate('2026-10-21T15:00:00.000Z', 'en-US')).toBe('October 21, 2026');
  });

  it('una fecha pura YYYY-MM-DD no se corre de día por la zona horaria', () => {
    expect(formatAvailableDate('2027-03-01', 'es')).toBe('1 de marzo de 2027');
    expect(formatAvailableDate('2027-03-01', 'es', 'short')).toBe('1 mar 2027');
  });

  it('fecha vacía o inválida da texto vacío', () => {
    expect(formatAvailableDate(null)).toBe('');
    expect(formatAvailableDate('basura')).toBe('');
  });

  it('isStillLocked compara con el momento dado', () => {
    const now = Date.parse('2026-10-21T12:00:00Z');
    expect(isStillLocked('2026-10-22T00:00:00Z', now)).toBe(true);
    expect(isStillLocked('2026-10-21T00:00:00Z', now)).toBe(false);
    expect(isStillLocked(null, now)).toBe(false);
  });

  it('reconoce el 403 content_locked y nada más', () => {
    expect(contentLockedFrom({ status: 403, error: { code: 'content_locked', availableAt: '2026-10-21T00:00:00Z' } })).toEqual({ availableAt: '2026-10-21T00:00:00Z' });
    expect(contentLockedFrom({ status: 403, error: { code: 'content_locked' } })).toEqual({ availableAt: null });
    expect(contentLockedFrom({ status: 403, error: { code: 'other' } })).toBeNull();
    expect(contentLockedFrom({ status: 404, error: { code: 'content_locked' } })).toBeNull();
    expect(contentLockedFrom(null)).toBeNull();
  });
});

describe('fecha corta de apertura en la gestión', () => {
  it('en español de Argentina no lleva «de»: «30 dic 2026»', () => {
    expect(formatAvailableDate('2026-12-30', 'es-AR', 'short')).toBe('30 dic 2026');
  });
});
