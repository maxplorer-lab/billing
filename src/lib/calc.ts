/**
 * The calculation engine (spec §5). These formulas are INTERNAL: they power
 * the dashboard and the server-side summary, but must never appear — value or
 * label — on any client-facing export.
 *
 * Money crosses this module as integer minor units (cents). §5.4: the FT + BF
 * day-based amounts drawn from a site's Work Days pool are reconciled with
 * largest-remainder rounding so their shares sum EXACTLY to the billed day
 * total — no phantom cents. Overtime and Extra Support lines round
 * independently and are added on top, never part of the reconciliation.
 */
import type {
  AdditionalCostRow,
  BillingType,
  DispatchLineRow,
  EntryBfRow,
  ExtraSupportRow,
  MonthlyEntryRow,
  OtLineRow,
  OtType,
} from '../types';

export function round(n: number): number {
  return Math.round(n);
}

/** §5.1 Daily Equivalent (internal only). Dispatch is paid per day, so it is the rate. */
export function dailyEquivalent(
  billingType: BillingType,
  rateMinor: number,
  workDays: number,
): number {
  if (billingType !== 'monthly') return rateMinor;
  if (workDays <= 0) return 0;
  return round(rateMinor / workDays);
}

/**
 * Missed Coverage = days nobody was on site: Work Days − PH − FT Days Worked
 * − Σ(BF Days Worked), clamped at 0 (§3). FT leave is NOT subtracted — a
 * covered leave day is a BF day; an uncovered one is Missed Coverage.
 */
export function missedCoverageDefault(
  workDays: number,
  publicHolidays: number,
  ftDaysWorked: number,
  bfDaysTotal: number,
): number {
  return Math.max(0, workDays - publicHolidays - ftDaysWorked - bfDaysTotal);
}

/**
 * Largest-remainder reconciliation (§5.4): integer money shares whose sum is
 * EXACTLY `total`. Handles over-coverage too (deficit < 0) by subtracting
 * from the largest remainders. Index-stable tie-break keeps output
 * deterministic.
 */
export function reconcileShares(total: number, raw: number[]): number[] {
  const n = raw.length;
  if (n === 0) return [];
  const out = raw.map(() => 0);
  if (total === 0) return out;
  const sumRaw = raw.reduce((s, v) => s + v, 0);
  if (sumRaw <= 0) return out;
  const exact = raw.map((v) => (v / sumRaw) * total);
  const floors = exact.map((v) => Math.floor(v));
  let deficit = total - floors.reduce((s, v) => s + v, 0);
  const order = exact
    .map((v, i) => ({ i, rem: v - Math.floor(v) }))
    .sort((a, b) => b.rem - a.rem || a.i - b.i);
  const step = deficit > 0 ? 1 : -1;
  for (const { i } of order) {
    if (deficit === 0) break;
    out[i] = floors[i] + step;
    deficit -= step;
  }
  for (let i = 0; i < n; i++) if (out[i] === 0 && floors[i] !== 0) out[i] = floors[i];
  return out;
}

/**
 * §2.5 quantity factor, shared by both repeated-block lines: Extra Support bills
 * `days × rate × multiplier` and Additional Costs bills `unit × qty`, so one
 * line can carry a repeat (two technicians for five days = 5 days × rate × 2;
 * €40 per day for 4 days = 40 × 4 = 160). A blank or 0 factor means 1 — a line
 * is never billed as nothing because its box was left empty. KT session lines
 * have the same shape without a factor.
 */
export function supportMultiplier(m: number | undefined): number {
  return typeof m === 'number' && m > 0 ? m : 1;
}

/** A support-priced line: Extra Support (with multiplier) or KT session (without). */
type SupportLine = Pick<ExtraSupportRow, 'days' | 'rate_minor'> & { multiplier?: number };

/**
 * §5.2 Client billing. Daily projects bill exactly the days actually worked —
 * FT days + BF days + Extra Support days (a day where FT and a BF both worked
 * is recorded as Extra Support and counted once here); Work Days / Missed
 * Coverage play no part. Monthly projects bill
 * `(Work Days − Missed Coverage) × Daily Equivalent`. No penalty for high
 * Missed Coverage — the client pays for service completed.
 */
export function clientBillingTotal(
  entry: Pick<MonthlyEntryRow, 'billing_type' | 'rate_minor' | 'work_days' | 'ft_days_worked' | 'missed_coverage'>,
  extraSupport: SupportLine[],
  otLines: Pick<OtLineRow, 'amount_minor'>[],
  bfs: Pick<EntryBfRow, 'days_worked'>[] = [],
  dispatchLines: Pick<DispatchLineRow, 'days'>[] = [],
  ktLines: SupportLine[] = [],
  /** Additional Costs: unit price × qty (never per day) — §2.5. */
  additionalCosts: (Pick<AdditionalCostRow, 'unit_minor'> & { qty?: number })[] = [],
): number {
  const costs = additionalCosts.reduce((s, l) => s + l.unit_minor * supportMultiplier(l.qty), 0);
  const support = extraSupport.reduce((s, l) => s + l.days * l.rate_minor * supportMultiplier(l.multiplier), 0);
  // KT session lines bill exactly like Extra Support: days × the line's rate.
  const kt = ktLines.reduce((s, l) => s + l.days * l.rate_minor, 0);
  const ot = otLines.reduce((s, l) => s + l.amount_minor, 0);
  if (entry.billing_type === 'dispatch') {
    // §5.2 dispatch: every dispatched day is billed at the site's daily rate.
    // With no full-time contract there is no FT/BF day pool, and Extra Support
    // days (if used) fold in at the same daily rate — exactly like Daily.
    const dispatchDays = dispatchLines.reduce((s, l) => s + l.days, 0);
    // §2.5: the multiplier also scales the day count a Daily/Dispatch site
    // bills, so a ×2 line costs two days' worth at the site's daily rate.
    const supportDays = extraSupport.reduce((s, l) => s + l.days * supportMultiplier(l.multiplier), 0);
    const ktDays = ktLines.reduce((s, l) => s + l.days, 0);
    return (dispatchDays + supportDays + ktDays) * entry.rate_minor + costs + ot;
  }
  if (entry.billing_type === 'daily') {
    const bfDays = bfs.reduce((s, b) => s + b.days_worked, 0);
    const worked =
      entry.ft_days_worked +
      bfDays +
      extraSupport.reduce((s, l) => s + l.days * supportMultiplier(l.multiplier), 0) +
      ktLines.reduce((s, l) => s + l.days, 0);
    return worked * entry.rate_minor + costs + ot;
  }
  const billedDays = Math.max(0, entry.work_days - Math.max(0, entry.missed_coverage));
  const base = entry.work_days <= 0 ? 0 : Math.round((billedDays * entry.rate_minor) / entry.work_days);
  return base + support + kt + costs + ot;
}

/** Whole-day and half-day split of a Days value. */
function splitHalf(days: number): { whole: number; half: number } {
  const whole = Math.floor(days);
  return { whole, half: days - whole };
}

/** 0 when there is no half-day portion, 1 when there is (days end in .5). */
function halfUnit(half: number): number {
  return Math.round(half * 2);
}

/** Default Half Day Rate for a line: half of its applicable full rate. */
export function defaultHalfDayRate(fullRatePerDay: number): number {
  return Math.round(fullRatePerDay / 2);
}

/**
 * §2.4 OT: the rate a line bills at when the user leaves the OT rate box empty
 * — the site's daily equivalent for a Daily line, an eighth of it (one hour)
 * for an Hourly line. The default amount itself is computed from the unrounded
 * equivalent (`otAmount(..., rateMinor = 0)`), so no cent is lost to
 * intermediate rounding; exports show this rate via `otApplicableRate`.
 */
export function otDefaultRateMinor(otType: OtType, dailyEquivalentMinor: number): number {
  return otType === 'hourly' ? Math.round(dailyEquivalentMinor / 8) : dailyEquivalentMinor;
}

/**
 * The per-unit rate an OT line is actually billed at: its own rate, or the site
 * default when the box was left empty. Exports print this next to Type and Qty,
 * so `Daily · 400.00 · 1 · ×2 · 800.00` can always be checked by the client.
 */
export function otApplicableRate(otType: OtType, rateMinor: number, dailyEquivalentMinor: number): number {
  return rateMinor > 0 ? rateMinor : otDefaultRateMinor(otType, dailyEquivalentMinor);
}

/**
 * §2.4 OT amount = rate × quantity × multiplier, with one exception: an Hourly
 * line of more than 4 h bills **one full day** regardless of the exact hours
 * (8 hourly rates).
 *
 * `rateMinor = 0` means "no override" — the site default is then applied
 * exactly (dailyEq, or dailyEq ÷ 8 per hour) rather than via the rounded
 * placeholder rate, so the auto-amount matches the spec to the cent.
 */
export function otAmount(
  otType: OtType,
  quantity: number,
  multiplier: number,
  rateMinor: number,
  dailyEquivalentMinor: number,
): number {
  const mult = multiplier > 0 ? multiplier : 1;
  if (rateMinor <= 0) {
    if (otType === 'daily') return Math.round(quantity * dailyEquivalentMinor * mult);
    if (quantity > 4) return Math.round(dailyEquivalentMinor * mult);
    return Math.round((quantity * dailyEquivalentMinor * mult) / 8);
  }
  if (otType === 'hourly' && quantity > 4) return Math.round(rateMinor * 8 * mult);
  return Math.round(quantity * rateMinor * mult);
}

/**
 * Is a STORED OT amount just what the default formula produces — i.e. nobody
 * typed it?
 *
 * The dashboard asks this when a saved month is opened. A line whose amount
 * equals the formula stays **auto**, so editing its Hours / rate / multiplier
 * re-defaults the figure (0.5 h on a saved line drops to half the hourly
 * rate). A figure that differs from the formula was typed on purpose and is
 * never overwritten by a later input change. A blank amount (0) is always
 * auto — it has nothing to pin.
 */
export function otAmountIsAuto(
  storedAmountMinor: number,
  otType: OtType,
  quantity: number,
  multiplier: number,
  rateMinor: number,
  dailyEquivalentMinor: number,
): boolean {
  if (storedAmountMinor <= 0) return true;
  return storedAmountMinor === otAmount(otType, quantity, multiplier, rateMinor, dailyEquivalentMinor);
}

export interface WorkerShares {
  ft: number;
  bfs: number[];
  /** The reconciled day-pool total the shares sum to (internal). */
  poolTotal: number;
}

/**
 * §5.3 + §5.4 Worker billables for one site/month, computed together so the
 * shares reconcile exactly. FT: whole days at the Daily Equivalent + half-day
 * portion at its Half Day Rate + PH (always paid to FT). BFs: same without
 * PH. On daily sites the full day price is the explicit Daily Rate. OT and
 * Extra Support are NOT included — callers add them independently (§5.4).
 */
export function computeWorkerShares(
  entry: Pick<
    MonthlyEntryRow,
    'billing_type' | 'rate_minor' | 'work_days' | 'ft_days_worked' | 'public_holidays' | 'missed_coverage' | 'ft_half_day_rate_minor'
  >,
  bfs: (Pick<EntryBfRow, 'days_worked' | 'half_day_rate_minor'>)[],
): WorkerShares {
  const rate = entry.rate_minor;
  const ft = splitHalf(entry.ft_days_worked);

  // Dispatch has no full-time / backfill day pool — every dispatched day bills
  // at the daily rate through clientBillingTotal, so worker shares are empty.
  if (entry.billing_type === 'dispatch') {
    return { ft: 0, bfs: bfs.map(() => 0), poolTotal: 0 };
  }

  const ftHalfRate =
    entry.ft_half_day_rate_minor > 0 ? entry.ft_half_day_rate_minor : defaultHalfDayRate(entry.billing_type === 'daily' ? rate : rate / Math.max(1, entry.work_days));

  let ftRaw: number;
  const bfRaws: number[] = [];
  if (entry.billing_type === 'daily') {
    // Full day price = the explicit Daily Rate; the trailing .5 costs the
    // Half Day Rate (default: half the daily rate).
    ftRaw = ft.whole * rate + halfUnit(ft.half) * ftHalfRate;
    for (const bf of bfs) {
      const { whole, half } = splitHalf(bf.days_worked);
      const hr = bf.half_day_rate_minor > 0 ? bf.half_day_rate_minor : defaultHalfDayRate(rate);
      bfRaws.push(whole * rate + halfUnit(half) * hr);
    }
    // Daily sites bill per worked day; shares are already exact multiples.
    return { ft: ftRaw, bfs: bfRaws, poolTotal: ftRaw + bfRaws.reduce((s, v) => s + v, 0) };
  }

  const wd = entry.work_days;
  if (wd <= 0) return { ft: 0, bfs: bfs.map(() => 0), poolTotal: 0 };
  const dayPrice = rate / wd;
  ftRaw =
    ft.whole * dayPrice +
    halfUnit(ft.half) * ftHalfRate +
    entry.public_holidays * dayPrice;
  for (const bf of bfs) {
    const { whole, half } = splitHalf(bf.days_worked);
    // Half of the DAILY EQUIVALENT — never half of the monthly rate.
    const hr = bf.half_day_rate_minor > 0 ? bf.half_day_rate_minor : defaultHalfDayRate(dayPrice);
    bfRaws.push(whole * dayPrice + halfUnit(half) * hr);
  }
  // The day-pool total the client is billed for this site's day work:
  // (WD − MC) × DE — FT + BFs reconcile against exactly this (§5.4).
  const billedDays = Math.max(0, wd - Math.max(0, entry.missed_coverage));
  const poolTotal = Math.round((billedDays * rate) / wd);
  const shares = reconcileShares(poolTotal, [ftRaw, ...bfRaws]);
  return { ft: shares[0], bfs: shares.slice(1), poolTotal };
}

/** FT billable only (no reconciliation context) — dashboards and tests. */
export function ftBillable(
  entry: Pick<
    MonthlyEntryRow,
    'billing_type' | 'rate_minor' | 'work_days' | 'ft_days_worked' | 'public_holidays' | 'missed_coverage' | 'ft_half_day_rate_minor'
  >,
  bfs: (Pick<EntryBfRow, 'days_worked' | 'half_day_rate_minor'>)[] = [],
): number {
  return computeWorkerShares(entry, bfs).ft;
}

/** BF billable only (no reconciliation context) — dashboards and tests. */
export function bfBillable(
  entry: Pick<MonthlyEntryRow, 'billing_type' | 'rate_minor' | 'work_days' | 'ft_days_worked' | 'public_holidays' | 'missed_coverage' | 'ft_half_day_rate_minor'>,
  bf: Pick<EntryBfRow, 'days_worked' | 'half_day_rate_minor'>,
): number {
  return computeWorkerShares(entry, [bf]).bfs[0];
}

/** Days Worked − PH − Leave, clamped ≥ 0 — sanity default for FT Days Worked. */
export function ftDaysDefault(
  workDays: number,
  publicHolidays: number,
  ftLeave: number,
): number {
  return Math.max(0, workDays - publicHolidays - ftLeave);
}
