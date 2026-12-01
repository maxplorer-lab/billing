import { describe, expect, it } from 'vitest';
import {
  bfBillable,
  clientBillingTotal,
  computeWorkerShares,
  dailyEquivalent,
  defaultHalfDayRate,
  ftBillable,
  ftDaysDefault,
  missedCoverageDefault,
  otAmount,
  otAmountIsAuto,
  otDefaultRateMinor,
  reconcileShares,
} from './calc';
import type { DispatchLineRow, ExtraSupportRow, MonthlyEntryRow, OtLineRow } from '../types';

function entry(over: Partial<MonthlyEntryRow> = {}): MonthlyEntryRow {
  return {
    id: 'e1',
    project_id: 'p1',
    month: '2026-09',
    work_days: 20,
    public_holidays: 0,
    missed_coverage: 0,
    ft_days_worked: 20,
    ft_leave: 0,
    ft_name: 'Ana',
    ft_half_day_rate_minor: 0,
    show_missed_coverage: 0,
    billing_type: 'monthly',
    rate_minor: 200_000,
    extra_costs_minor: 0,
    notes: '',
    current_version: 1,
    created_at: '',
    updated_at: '',
    ...over,
  };
}

describe('dailyEquivalent (internal only)', () => {
  it('divides the monthly rate by work days', () => {
    expect(dailyEquivalent('monthly', 200_000, 20)).toBe(10_000);
  });

  it('rounds to the nearest minor unit', () => {
    expect(dailyEquivalent('monthly', 100_000, 22)).toBe(4545); // 4545.45…
  });

  it('passes the explicit daily rate through for daily projects', () => {
    expect(dailyEquivalent('daily', 8_000, 20)).toBe(8_000);
  });

  it('is 0 when work days are 0 on a monthly project', () => {
    expect(dailyEquivalent('monthly', 200_000, 0)).toBe(0);
  });
});

describe('missedCoverageDefault', () => {
  it('counts only days nobody covered: WD − PH − FT days worked − Σ(BF days)', () => {
    // 20 WD, 2 PH, FT worked 13, BFs covered 5 → 20 − 2 − 13 − 5 = 0 (all covered)
    expect(missedCoverageDefault(20, 2, 13, 5)).toBe(0);
    // FT worked 10, BFs covered 5 → 20 − 0 − 10 − 5 = 5 days with nobody on site
    expect(missedCoverageDefault(20, 0, 10, 5)).toBe(5);
  });

  it('clamps at 0 when BFs covered more than the FT gap', () => {
    expect(missedCoverageDefault(20, 0, 0, 25)).toBe(0);
  });
});

describe('reconcileShares (largest remainder, §5.4)', () => {
  it('sums to exactly the total', () => {
    const shares = reconcileShares(200_000, [90_909.09, 9_090.909, 9_090.909, 90_909.09]);
    expect(shares.reduce((s, v) => s + v, 0)).toBe(200_000);
  });

  it('distributes the deficit to the largest remainders', () => {
    // 3 equal thirds of 100: floors are 33 each, 1 cent goes to the first.
    expect(reconcileShares(100, [1, 1, 1])).toEqual([34, 33, 33]);
  });

  it('handles an over-covered pool by subtracting from largest remainders', () => {
    const shares = reconcileShares(90, [50, 50]);
    expect(shares.reduce((s, v) => s + v, 0)).toBe(90);
  });

  it('returns zeros when the total is 0 or raws are empty', () => {
    expect(reconcileShares(0, [1, 2])).toEqual([0, 0]);
    expect(reconcileShares(100, [])).toEqual([]);
  });
});

describe('proportional rounding (client billing)', () => {
  it('bills a partial month proportionally with no phantom cents', () => {
    const e = entry({ work_days: 22, rate_minor: 200_000, missed_coverage: 9 });
    // 13 of 22 days: 13 × 200000 / 22 = 118181.81… → exactly 118182
    expect(clientBillingTotal(e, [], [])).toBe(118_182);
  });
});

describe('daily billing', () => {
  it('bills exactly the worked days, not the calendar month', () => {
    const e = entry({ billing_type: 'daily', rate_minor: 10_000, work_days: 22, ft_days_worked: 13 });
    expect(clientBillingTotal(e, [], [], [])).toBe(130_000); // 13 × €100
  });

  it('adds BF and support days on daily contracts', () => {
    const e = entry({ billing_type: 'daily', rate_minor: 10_000, work_days: 22, ft_days_worked: 13 });
    const bfs = [{ days_worked: 4, half_day_rate_minor: 0 }];
    const support = [{ days: 2, rate_minor: 10_000 }];
    expect(clientBillingTotal(e, support, [], bfs)).toBe(190_000); // 19 worked days
  });

  it('bills 6.5 days as 6 full days + one Half Day Rate', () => {
    const e = entry({ billing_type: 'daily', rate_minor: 10_000, ft_days_worked: 6.5 });
    const { ft } = computeWorkerShares(e, []);
    expect(ft).toBe(6 * 10_000 + 5_000); // default half-day rate = half of €100
  });
});

describe('half-day rates (§3)', () => {
  it('defaults the Half Day Rate to half the applicable full rate', () => {
    expect(defaultHalfDayRate(10_000)).toBe(5_000);
  });

  it('uses the FT override when set', () => {
    const e = entry({ billing_type: 'daily', rate_minor: 10_000, ft_days_worked: 1.5, ft_half_day_rate_minor: 7_000 });
    const { ft } = computeWorkerShares(e, []);
    expect(ft).toBe(10_000 + 7_000);
  });

  it('uses the BF override when set', () => {
    const e = entry({ billing_type: 'daily', rate_minor: 10_000, ft_days_worked: 0 });
    const { bfs } = computeWorkerShares(e, [{ days_worked: 2.5, half_day_rate_minor: 6_000 }]);
    expect(bfs[0]).toBe(2 * 10_000 + 6_000);
  });

  it('defaults a BF half day to half the daily equivalent, never half the monthly rate', () => {
    // €220,000 / 22 days = €10,000 a day. 20 FT + 1.5 BF leaves 0.5 missed, so
    // the pool is exactly 21.5 days and the shares need no rescaling.
    const e = entry({ work_days: 22, rate_minor: 220_000, ft_days_worked: 20, missed_coverage: 0.5 });
    const shares = computeWorkerShares(e, [{ days_worked: 1.5, half_day_rate_minor: 0 }]);
    expect(shares.bfs[0]).toBe(10_000 + 5_000);
    expect(shares.ft).toBe(200_000);
    expect(shares.ft + shares.bfs[0]).toBe(shares.poolTotal);
  });
});

describe('worker shares (reconciled, §5.3 + §5.4)', () => {
  it('sums FT + BF shares to exactly the monthly rate — no drift', () => {
    const e = entry({ work_days: 22, rate_minor: 200_000, ft_days_worked: 20 });
    const shares = computeWorkerShares(e, [
      { days_worked: 1, half_day_rate_minor: 0 },
      { days_worked: 1, half_day_rate_minor: 0 },
    ]);
    expect(shares.ft + shares.bfs[0] + shares.bfs[1]).toBe(200_000);
  });

  it('sums to the billed pool, not the full rate, when Missed Coverage > 0', () => {
    const e = entry({ work_days: 20, rate_minor: 200_000, ft_days_worked: 8, missed_coverage: 2 });
    const shares = computeWorkerShares(e, [{ days_worked: 10, half_day_rate_minor: 0 }]);
    expect(shares.poolTotal).toBe(18 * 10_000);
    expect(shares.ft + shares.bfs[0]).toBe(18 * 10_000);
  });

  it('pays PH to the FT on top of worked days', () => {
    expect(ftBillable(entry({ ft_days_worked: 17, public_holidays: 3 }))).toBe(20 * 10_000);
  });

  it('never pays PH to BFs', () => {
    // 12 FT days + 3 PH + 5 BF days = exactly the 20-day pool: no scaling,
    // so the split is direct — FT gets PH on top, BF gets days only.
    const e = entry({ ft_days_worked: 12, public_holidays: 3 });
    const shares = computeWorkerShares(e, [{ days_worked: 5, half_day_rate_minor: 0 }]);
    expect(shares.ft).toBe(150_000); // 12 days + 3 PH, all at €100
    expect(shares.bfs[0]).toBe(50_000); // 5 days — PH never applies to BFs
    expect(shares.ft + shares.bfs[0]).toBe(shares.poolTotal);
  });
});

describe('clientBillingTotal', () => {
  it('bills (Work Days − Missed Coverage) × DailyEq plus extras', () => {
    const support: Pick<ExtraSupportRow, 'days' | 'rate_minor'>[] = [{ days: 2, rate_minor: 10_000 }];
    const ot: Pick<OtLineRow, 'amount_minor'>[] = [{ amount_minor: 5_000 }, { amount_minor: 2_500 }];
    expect(clientBillingTotal(entry({ missed_coverage: 3 }), support, ot, [], [], [], [{ unit_minor: 1_500 }])).toBe(
      (20 - 3) * 10_000 + 20_000 + 7_500 + 1_500,
    );
  });

  it('sums Additional Costs lines as unit price × qty (never per day)', () => {
    const costs = [{ unit_minor: 1_500 }, { unit_minor: 2_500 }];
    expect(clientBillingTotal(entry(), [], [], [], [], [], costs)).toBe(20 * 10_000 + 4_000);
  });

  it('bills a cost line unit price × qty, and once when qty is blank', () => {
    // €40 per day for 4 days = 160; a blank qty bills a single unit.
    const costs = [
      { unit_minor: 4_000, qty: 4 },
      { unit_minor: 2_500, qty: 0 },
    ];
    expect(clientBillingTotal(entry(), [], [], [], [], [], costs)).toBe(20 * 10_000 + 16_000 + 2_500);
  });

  it('scales Extra Support lines by their multiplier (default 1)', () => {
    const support: Pick<ExtraSupportRow, 'days' | 'rate_minor' | 'multiplier'>[] = [
      { days: 15, rate_minor: 5_000, multiplier: 1 },
      { days: 2, rate_minor: 10_000, multiplier: 2 },
    ];
    expect(clientBillingTotal(entry(), support, [])).toBe(20 * 10_000 + 15 * 5_000 + 2 * 10_000 * 2);
  });

  it('clamps negative Missed Coverage at 0 (no below-full-month billing)', () => {
    expect(clientBillingTotal(entry({ missed_coverage: -5 }), [], [])).toBe(20 * 10_000);
  });

  it('has no penalty besides paying only for completed days', () => {
    expect(clientBillingTotal(entry({ missed_coverage: 20 }), [], [])).toBe(0);
  });
});

describe('dispatch billing (no FT/BF day pool)', () => {
  const line = (days: number): Pick<DispatchLineRow, 'days'> => ({ days });
  const dEntry = entry({ billing_type: 'dispatch', ft_name: '', ft_days_worked: 0, public_holidays: 0 });

  it('bills every dispatched day at the daily rate, plus extras and OT', () => {
    const ot: Pick<OtLineRow, 'amount_minor'>[] = [{ amount_minor: 5_000 }];
    // 12 dispatched days × €80 + €30 extra costs + €50 OT
    expect(
      clientBillingTotal(entry({ billing_type: 'dispatch', rate_minor: 8_000 }), [], ot, [], [line(7), line(5)], [], [
        { unit_minor: 3_000 },
      ]),
    ).toBe(12 * 8_000 + 3_000 + 5_000);
  });

  it('bills nothing when a dispatch month has no days', () => {
    expect(clientBillingTotal(dEntry, [], [], [], [])).toBe(0);
  });

  it('dailyEquivalent passes the rate through for dispatch (paid per day)', () => {
    expect(dailyEquivalent('dispatch', 8_000, 22)).toBe(8_000);
  });

  it('produces no FT/BF worker shares on a dispatch entry', () => {
    const shares = computeWorkerShares(dEntry, []);
    expect(shares).toEqual({ ft: 0, bfs: [], poolTotal: 0 });
  });
});

describe('otAmount (§2.4 OT rate)', () => {
  const dailyEq = 247_619; // deliberately not divisible by 8

  it('defaults a Daily line to days × daily equivalent × multiplier', () => {
    expect(otAmount('daily', 2, 1.5, 0, dailyEq)).toBe(Math.round(2 * dailyEq * 1.5));
  });

  it('defaults an Hourly line to hours × (daily equivalent ÷ 8) × multiplier', () => {
    expect(otAmount('hourly', 4, 1.5, 0, dailyEq)).toBe(Math.round((4 * dailyEq * 1.5) / 8));
  });

  it('keeps the zero-rate default exact — no cent lost to the rounded placeholder', () => {
    const placeholder = otDefaultRateMinor('hourly', dailyEq);
    expect(otAmount('hourly', 9, 1, 0, dailyEq)).toBe(dailyEq); // exact daily equivalent
    expect(otAmount('hourly', 9, 1, placeholder, dailyEq)).not.toBe(dailyEq); // the shown rate rounds
  });

  it('bills an Hourly line over 4 h as one full day regardless of the exact hours', () => {
    const five = otAmount('hourly', 5, 1.5, 0, dailyEq);
    const twelve = otAmount('hourly', 12, 1.5, 0, dailyEq);
    expect(five).toBe(Math.round(dailyEq * 1.5));
    expect(twelve).toBe(five);
  });

  it('lets an explicit OT rate override the default per unit', () => {
    expect(otAmount('daily', 3, 1, 30_000, dailyEq)).toBe(90_000);
    expect(otAmount('hourly', 2, 2, 5_000, dailyEq)).toBe(20_000);
    // An override on an Hourly line over 4 h still means "one full day" —
    // eight hourly rates, not the raw quantity.
    expect(otAmount('hourly', 6, 1, 5_000, dailyEq)).toBe(40_000);
  });

  it('treats a missing/zero multiplier as 1', () => {
    expect(otAmount('daily', 2, 0, 10_000, dailyEq)).toBe(20_000);
  });

  it('offers the daily equivalent as the placeholder for Daily and an eighth for Hourly', () => {
    expect(otDefaultRateMinor('daily', dailyEq)).toBe(dailyEq);
    expect(otDefaultRateMinor('hourly', dailyEq)).toBe(Math.round(dailyEq / 8));
  });

  it('prices half an hour at half the hourly default', () => {
    const halfHour = otAmount('hourly', 0.5, 1, 0, dailyEq);
    expect(halfHour).toBe(Math.round((dailyEq / 8) / 2));
    // With an explicit rate the quarter/half falls out of the same product.
    expect(otAmount('hourly', 0.5, 1.5, 29_546, dailyEq)).toBe(Math.round(0.5 * 29_546 * 1.5));
  });

  it('keeps a stored figure that IS the default auto, and pins anything else', () => {
    // Reopening a saved month: a stored amount equal to the formula stays live,
    // so editing Hours re-defaults it (0.5 h → half the hourly rate).
    const stored = otAmount('hourly', 2, 1.5, 0, dailyEq);
    expect(otAmountIsAuto(stored, 'hourly', 2, 1.5, 0, dailyEq)).toBe(true);
    // A figure the user typed is never treated as auto.
    expect(otAmountIsAuto(stored + 1, 'hourly', 2, 1.5, 0, dailyEq)).toBe(false);
    expect(otAmountIsAuto(50_000, 'daily', 1, 1, 0, dailyEq)).toBe(false);
    // Blank is auto — there is nothing to pin.
    expect(otAmountIsAuto(0, 'hourly', 2, 1.5, 0, dailyEq)).toBe(true);
  });
});

describe('ftDaysDefault', () => {
  it('is Work Days − PH − Leave, clamped at 0', () => {
    expect(ftDaysDefault(20, 2, 3)).toBe(15);
    expect(ftDaysDefault(20, 0, 25)).toBe(0);
  });
});
