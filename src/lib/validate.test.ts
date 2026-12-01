import { describe, expect, it } from 'vitest';
import { ValidationError, normalizeEntryPayload, toHalf, toInt, toNum } from './validate';

describe('numeric coercion', () => {
  it('toInt keeps non-negative integers and clamps the rest to 0', () => {
    expect(toInt(5)).toBe(5);
    expect(toInt('12')).toBe(12);
    expect(toInt(-3)).toBe(0);
    expect(toInt('abc')).toBe(0);
    expect(toInt(2.6)).toBe(3);
  });

  it('toNum keeps two decimals, clamps negatives', () => {
    expect(toNum(1.5)).toBe(1.5);
    expect(toNum('2.25')).toBe(2.25);
    expect(toNum(-1)).toBe(0);
  });

  it('toHalf accepts 0.5 steps and clamps to the nearest half', () => {
    expect(toHalf('6.5')).toBe(6.5);
    expect(toHalf(13)).toBe(13);
    expect(toHalf(2.3)).toBe(2.5); // snapped to the nearest 0.5 step
    expect(toHalf(-1)).toBe(0);
  });
});

describe('normalizeEntryPayload — the empty-BF-name blocking rule', () => {
  it('accepts a fully named payload', () => {
    const p = normalizeEntryPayload({
      work_days: 20,
      bfs: [{ name: ' Rado ', days_worked: 4 }],
      extra_support: [{ worker_name: 'Ana', days: 2, rate_minor: 9000 }],
      kt_lines: [{ worker_name: ' Rado ', days: 1.5, rate_minor: 8000 }],
      ot_lines: [{ worker_name: 'Ana', ot_type: 'hourly', quantity: 5, multiplier: 1.5, amount_minor: 7000 }],
    });
    expect(p.bfs[0]).toEqual({ name: 'Rado', days_worked: 4, half_day_rate_minor: 0 });
    expect(p.ot_lines[0].ot_type).toBe('hourly');
    // KT session normalises exactly like Extra Support, in its own array.
    expect(p.kt_lines[0]).toEqual({ worker_name: 'Rado', days: 1.5, rate_minor: 8000, half_day_rate_minor: 0 });
    expect(p.extra_support).toHaveLength(1);
    // §2.5: an omitted multiplier means a plain line, never ×0.
    expect(p.extra_support[0].multiplier).toBe(1);
  });

  it('keeps an explicit Extra Support multiplier and defaults a blank one to 1', () => {
    const p = normalizeEntryPayload({
      extra_support: [
        { worker_name: 'Transport', days: 15, rate_minor: 5000, multiplier: 2 },
        { worker_name: 'Other', days: 1, rate_minor: 5000, multiplier: '' },
      ],
    });
    expect(p.extra_support.map((l) => l.multiplier)).toEqual([2, 1]);
  });

  it('throws when any BF line has an empty name', () => {
    expect(() =>
      normalizeEntryPayload({ bfs: [{ name: 'Rado', days_worked: 4 }, { name: '  ', days_worked: 2 }] }),
    ).toThrow(ValidationError);
  });

  it('clamps Missed Coverage at 0 (decision 6)', () => {
    expect(normalizeEntryPayload({ missed_coverage: -4 }).missed_coverage).toBe(0);
  });

  it('keeps half days on FT Days Worked, FT Leave and Missed Coverage', () => {
    const p = normalizeEntryPayload({ ft_days_worked: 20.5, ft_leave: 0.5, missed_coverage: 0.5, bfs: [] });
    expect([p.ft_days_worked, p.ft_leave, p.missed_coverage]).toEqual([20.5, 0.5, 0.5]);
  });

  it('normalises unknown ot_type to daily', () => {
    expect(normalizeEntryPayload({ ot_lines: [{ ot_type: 'weekly', quantity: 1 }] }).ot_lines[0].ot_type).toBe('daily');
  });
});
