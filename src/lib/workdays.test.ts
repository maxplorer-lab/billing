import { describe, expect, it } from 'vitest';
import { countWorkDays, isMonthKey, shiftMonth } from './workdays';
import { currentMonthUtc, editableWindowStart, isEditableMonth, isFrozenMonth } from './window';

describe('countWorkDays (Mon–Fri of the month)', () => {
  it('counts September 2026 (starts Tuesday, 30 days)', () => {
    expect(countWorkDays('2026-09')).toBe(22);
  });

  it('counts February 2026 (28 days, starts Sunday)', () => {
    expect(countWorkDays('2026-02')).toBe(20);
  });

  it('counts leap February 2024 (29 days, starts Thursday)', () => {
    expect(countWorkDays('2024-02')).toBe(21);
  });
});

describe('shiftMonth', () => {
  it('crosses year boundaries both ways', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2025-12', 1)).toBe('2026-01');
    expect(shiftMonth('2026-09', -2)).toBe('2026-07');
  });
});

describe('isMonthKey', () => {
  it('accepts YYYY-MM and rejects the rest', () => {
    expect(isMonthKey('2026-09')).toBe(true);
    expect(isMonthKey('2026-13')).toBe(false);
    expect(isMonthKey('2026-9')).toBe(false);
    expect(isMonthKey('september')).toBe(false);
  });
});

describe('the 3-month editable window (UTC)', () => {
  const now = new Date('2026-09-15T12:00:00Z');

  it('current month comes from UTC', () => {
    expect(currentMonthUtc(now)).toBe('2026-09');
  });

  it('window start is current − 2', () => {
    expect(editableWindowStart(now)).toBe('2026-07');
  });

  it('current + previous two months are editable, older months frozen', () => {
    expect(isEditableMonth('2026-09', now)).toBe(true);
    expect(isEditableMonth('2026-08', now)).toBe(true);
    expect(isEditableMonth('2026-07', now)).toBe(true);
    expect(isFrozenMonth('2026-06', now)).toBe(true);
    expect(isFrozenMonth('2025-12', now)).toBe(true);
    expect(isFrozenMonth('2026-09', now)).toBe(false);
  });
});
